use crate::error::{AppError, AppResult};
use crate::models::ServerMetrics;
use crate::ssh::SshManager;
use chrono::Utc;
use parking_lot::Mutex;
use russh::ChannelMsg;
use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};

#[derive(Clone, Debug)]
struct PreviousSample {
    pub captured_at: Instant,
    pub cpu_total: u64,
    pub cpu_idle: u64,
    pub net_rx_bytes: u64,
    pub net_tx_bytes: u64,
}

#[derive(Clone)]
pub struct MonitorManager {
    samples: Arc<Mutex<HashMap<String, PreviousSample>>>,
}

const LINUX_PROBE_CMD: &str = "sh -c '\
echo \"===CPU===\"; head -n 1 /proc/stat 2>/dev/null; \
echo \"===MEM===\"; cat /proc/meminfo 2>/dev/null; \
echo \"===UPTIME===\"; cat /proc/uptime 2>/dev/null; \
echo \"===LOAD===\"; cat /proc/loadavg 2>/dev/null; \
echo \"===NET===\"; cat /proc/net/dev 2>/dev/null; \
echo \"===DISK===\"; df -Pk / 2>/dev/null | tail -n 1; \
echo \"===HOST===\"; uname -n -s -r 2>/dev/null\
'";

impl MonitorManager {
    pub fn new() -> Self {
        Self {
            samples: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub fn remove_connection(&self, connection_id: &str) {
        self.samples.lock().remove(connection_id);
    }

    pub async fn poll_metrics(
        &self,
        ssh_manager: &SshManager,
        connection_id: &str,
    ) -> AppResult<ServerMetrics> {
        let mut channel = ssh_manager.open_channel(connection_id).await?;
        channel
            .exec(true, LINUX_PROBE_CMD)
            .await
            .map_err(|e| AppError::Ssh(format!("Monitoring probe failed: {e}")))?;

        let mut output = Vec::with_capacity(4096);
        let collect_res = tokio::time::timeout(Duration::from_secs(6), async {
            while let Some(msg) = channel.wait().await {
                match msg {
                    ChannelMsg::Data { data } => output.extend_from_slice(&data),
                    ChannelMsg::Eof | ChannelMsg::Close => break,
                    _ => {}
                }
            }
        })
        .await;

        let _ = channel.close().await;
        if collect_res.is_err() {
            return Err(AppError::Ssh("Monitoring command timed out".to_string()));
        }

        let raw = String::from_utf8_lossy(&output);
        Ok(self.parse_linux_probe(connection_id, &raw))
    }

    fn parse_linux_probe(&self, connection_id: &str, raw: &str) -> ServerMetrics {
        let mut section = "";
        let mut cpu_nums: Vec<u64> = Vec::new();
        let mut mem_total_kb: Option<u64> = None;
        let mut mem_avail_kb: Option<u64> = None;
        let mut mem_free_kb: Option<u64> = None;
        let mut buffers_kb: u64 = 0;
        let mut cached_kb: u64 = 0;
        let mut uptime_secs: Option<u64> = None;
        let mut load_avg: Option<[f64; 3]> = None;
        let mut net_rx_total: u64 = 0;
        let mut net_tx_total: u64 = 0;
        let mut has_net = false;
        let mut disk_used_bytes: Option<u64> = None;
        let mut disk_total_bytes: Option<u64> = None;
        let mut hostname: Option<String> = None;
        let mut os_info: Option<String> = None;

        for line in raw.lines() {
            let trimmed = line.trim();
            if trimmed.starts_with("===") && trimmed.ends_with("===") {
                section = trimmed;
                continue;
            }
            if trimmed.is_empty() {
                continue;
            }

            match section {
                "===CPU===" => {
                    if trimmed.starts_with("cpu ") {
                        cpu_nums = trimmed
                            .split_whitespace()
                            .skip(1)
                            .filter_map(|v| v.parse::<u64>().ok())
                            .collect();
                    }
                }
                "===MEM===" => {
                    if let Some((k, rest)) = trimmed.split_once(':') {
                        let val = rest
                            .split_whitespace()
                            .next()
                            .and_then(|v| v.parse::<u64>().ok());
                        match k {
                            "MemTotal" => mem_total_kb = val,
                            "MemAvailable" => mem_avail_kb = val,
                            "MemFree" => mem_free_kb = val,
                            "Buffers" => buffers_kb = val.unwrap_or(0),
                            "Cached" => cached_kb = val.unwrap_or(0),
                            _ => {}
                        }
                    }
                }
                "===UPTIME===" => {
                    if let Some(first) = trimmed.split_whitespace().next() {
                        if let Ok(secs_f) = first.parse::<f64>() {
                            uptime_secs = Some(secs_f as u64);
                        }
                    }
                }
                "===LOAD===" => {
                    let parts: Vec<f64> = trimmed
                        .split_whitespace()
                        .take(3)
                        .filter_map(|p| p.parse::<f64>().ok())
                        .collect();
                    if parts.len() == 3 {
                        load_avg = Some([parts[0], parts[1], parts[2]]);
                    }
                }
                "===NET===" => {
                    if let Some((iface, stats)) = trimmed.split_once(':') {
                        let iface_name = iface.trim();
                        if iface_name != "lo" {
                            let cols: Vec<u64> = stats
                                .split_whitespace()
                                .filter_map(|c| c.parse::<u64>().ok())
                                .collect();
                            if cols.len() >= 9 {
                                net_rx_total = net_rx_total.saturating_add(cols[0]);
                                net_tx_total = net_tx_total.saturating_add(cols[8]);
                                has_net = true;
                            }
                        }
                    }
                }
                "===DISK===" => {
                    let cols: Vec<&str> = trimmed.split_whitespace().collect();
                    // POSIX df -Pk: Filesystem 1024-blocks Used Available Capacity Mounted-on
                    if cols.len() >= 4 {
                        if let (Ok(total_k), Ok(used_k)) =
                            (cols[1].parse::<u64>(), cols[2].parse::<u64>())
                        {
                            disk_total_bytes = Some(total_k.saturating_mul(1024));
                            disk_used_bytes = Some(used_k.saturating_mul(1024));
                        }
                    }
                }
                "===HOST===" => {
                    let parts: Vec<&str> = trimmed.split_whitespace().collect();
                    if !parts.is_empty() {
                        hostname = Some(parts[0].to_string());
                    }
                    if parts.len() >= 2 {
                        os_info = Some(parts[1..].join(" "));
                    }
                }
                _ => {}
            }
        }

        let now_inst = Instant::now();
        let mut cpu_percent: Option<f64> = None;
        let mut net_rx_rate: Option<f64> = None;
        let mut net_tx_rate: Option<f64> = None;

        if cpu_nums.len() >= 4 {
            let total: u64 = cpu_nums.iter().sum();
            let idle = cpu_nums[3].saturating_add(*cpu_nums.get(4).unwrap_or(&0));

            let mut guard = self.samples.lock();
            if let Some(prev) = guard.get(connection_id) {
                let dt = now_inst.duration_since(prev.captured_at).as_secs_f64();
                let d_total = total.saturating_sub(prev.cpu_total);
                let d_idle = idle.saturating_sub(prev.cpu_idle);
                if d_total > 0 {
                    let busy = d_total.saturating_sub(d_idle) as f64;
                    cpu_percent = Some(((busy / d_total as f64) * 100.0).clamp(0.0, 100.0));
                }
                if has_net && dt > 0.05 {
                    net_rx_rate = Some(net_rx_total.saturating_sub(prev.net_rx_bytes) as f64 / dt);
                    net_tx_rate = Some(net_tx_total.saturating_sub(prev.net_tx_bytes) as f64 / dt);
                }
            } else if has_net {
                net_rx_rate = Some(0.0);
                net_tx_rate = Some(0.0);
            }

            guard.insert(
                connection_id.to_string(),
                PreviousSample {
                    captured_at: now_inst,
                    cpu_total: total,
                    cpu_idle: idle,
                    net_rx_bytes: net_rx_total,
                    net_tx_bytes: net_tx_total,
                },
            );
        }

        let (ram_used_bytes, ram_total_bytes) = match mem_total_kb {
            Some(total_kb) => {
                let avail_kb = mem_avail_kb.unwrap_or_else(|| {
                    mem_free_kb
                        .unwrap_or(0)
                        .saturating_add(buffers_kb)
                        .saturating_add(cached_kb)
                });
                let used_kb = total_kb.saturating_sub(avail_kb);
                (Some(used_kb * 1024), Some(total_kb * 1024))
            }
            None => (None, None),
        };

        ServerMetrics {
            connection_id: connection_id.to_string(),
            timestamp_ms: Utc::now().timestamp_millis(),
            cpu_percent,
            ram_used_bytes,
            ram_total_bytes,
            disk_used_bytes,
            disk_total_bytes,
            net_rx_bytes_per_sec: net_rx_rate,
            net_tx_bytes_per_sec: net_tx_rate,
            uptime_secs,
            load_avg,
            hostname,
            os_info,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_linux_monitoring_probe() {
        let mgr = MonitorManager::new();
        let sample1 = "\
===CPU===
cpu  1000 50 300 8650 0 0 0 0 0 0
===MEM===
MemTotal:       16384000 kB
MemFree:         2048000 kB
MemAvailable:   10240000 kB
===UPTIME===
86412.45 170000.10
===LOAD===
0.42 0.35 0.28 1/312 1920
===NET===
Inter-|   Receive                                                |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
    lo:   50000     100    0    0    0     0          0         0    50000     100    0    0    0     0       0          0
  eth0: 1000000    2000    0    0    0     0          0         0   500000    1500    0    0    0     0       0          0
===DISK===
/dev/sda1 104857600 41943040 62914560 40% /
===HOST===
prod-node-01 Linux 6.8.0-generic
";
        let m1 = mgr.parse_linux_probe("conn-1", sample1);
        assert_eq!(m1.ram_total_bytes, Some(16384000 * 1024));
        assert_eq!(m1.ram_used_bytes, Some((16384000 - 10240000) * 1024));
        assert_eq!(m1.uptime_secs, Some(86412));
        assert_eq!(m1.load_avg, Some([0.42, 0.35, 0.28]));
        assert_eq!(m1.disk_total_bytes, Some(104857600 * 1024));
        assert_eq!(m1.hostname.as_deref(), Some("prod-node-01"));

        std::thread::sleep(Duration::from_millis(60));
        let sample2 = sample1
            .replace("cpu  1000 50 300 8650", "cpu  1250 50 350 9350")
            .replace("eth0: 1000000", "eth0: 1120000");
        let m2 = mgr.parse_linux_probe("conn-1", &sample2);
        // Delta total = 11000 - 10000 = 1000; delta idle = 9350 - 8650 = 700 -> busy = 300 -> 30.0%
        let cpu = m2.cpu_percent.expect("cpu delta");
        assert!((cpu - 30.0).abs() < 0.01);
        assert!(m2.net_rx_bytes_per_sec.expect("rx rate") > 0.0);
    }
}
