use crate::error::AppResult;
use crate::pty::PtyManager;
use std::collections::HashSet;

/// Broadcasts terminal input simultaneously across the explicitly selected active PTYs.
/// Deduplicates target PTY IDs and gracefully skips any disconnected or closed PTY
/// without failing active targets.
pub async fn broadcast_to_ptys(
    pty_manager: &PtyManager,
    target_pty_ids: &[String],
    payload: &[u8],
) -> AppResult<usize> {
    if payload.is_empty() || target_pty_ids.is_empty() {
        return Ok(0);
    }

    let mut seen = HashSet::with_capacity(target_pty_ids.len());
    let mut delivered = 0usize;

    for pty_id in target_pty_ids {
        if !seen.insert(pty_id) {
            continue;
        }
        if pty_manager.write_pty(pty_id, payload.to_vec()).await.is_ok() {
            delivered += 1;
        }
    }

    Ok(delivered)
}
