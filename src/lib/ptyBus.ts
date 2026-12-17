type PtyListener = (chunk: Uint8Array) => void;

const MAX_HISTORY_BYTES = 256 * 1024; // 256 KiB rolling replay buffer per active PTY

class PtyOutputBus {
  private listeners = new Map<string, Set<PtyListener>>();
  // Rolling history per active PTY so moving a live tab into a split pane preserves visible output
  private historyBuffers = new Map<string, { chunks: Uint8Array[]; totalBytes: number }>();

  subscribe(ptyId: string, cb: PtyListener): () => void {
    const set = getOrCreateSet(this.listeners, ptyId);
    set.add(cb);

    const hist = this.historyBuffers.get(ptyId);
    if (hist && hist.chunks.length > 0) {
      for (const chunk of hist.chunks) {
        cb(chunk);
      }
    }

    return () => {
      const curr = this.listeners.get(ptyId);
      if (curr) {
        curr.delete(cb);
        if (curr.size === 0) {
          this.listeners.delete(ptyId);
        }
      }
    };
  }

  publish(ptyId: string, chunk: Uint8Array): void {
    let hist = this.historyBuffers.get(ptyId);
    if (!hist) {
      hist = { chunks: [], totalBytes: 0 };
      this.historyBuffers.set(ptyId, hist);
    }
    hist.chunks.push(chunk);
    hist.totalBytes += chunk.byteLength;
    while (hist.totalBytes > MAX_HISTORY_BYTES && hist.chunks.length > 1) {
      const removed = hist.chunks.shift();
      if (removed) hist.totalBytes -= removed.byteLength;
    }

    const subs = this.listeners.get(ptyId);
    if (!subs) return;
    for (const cb of subs) {
      cb(chunk);
    }
  }

  clear(ptyId: string): void {
    this.historyBuffers.delete(ptyId);
    this.listeners.delete(ptyId);
  }
}

function getOrCreateSet(
  map: Map<string, Set<PtyListener>>,
  key: string
): Set<PtyListener> {
  let existing = map.get(key);
  if (!existing) {
    existing = new Set();
    map.set(key, existing);
  }
  return existing;
}

export const ptyBus = new PtyOutputBus();
