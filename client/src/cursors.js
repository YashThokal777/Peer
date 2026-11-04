// Live cursors arrive up to ~25×/s per viewer. Keeping them out of React state
// on the post page means only the small per-page cursor layers re-render,
// not the document, the pins and every comment thread.
import { useSyncExternalStore } from 'react';

let cursors = {};
const subs = new Set();
const emit = () => subs.forEach((fn) => fn());
const subscribe = (fn) => { subs.add(fn); return () => subs.delete(fn); };

export const cursorStore = {
  set(m) { cursors = { ...cursors, [m.userId]: { ...m, t: Date.now() } }; emit(); },
  remove(userId) { if (!cursors[userId]) return; const { [userId]: _, ...rest } = cursors; cursors = rest; emit(); },
  prune(maxAgeMs = 5000) {
    const now = Date.now();
    if (!Object.values(cursors).some((c) => now - c.t > maxAgeMs)) return;
    cursors = Object.fromEntries(Object.entries(cursors).filter(([, c]) => now - c.t <= maxAgeMs));
    emit();
  },
  clear() { if (Object.keys(cursors).length) { cursors = {}; emit(); } },
};

export function useCursors() {
  return useSyncExternalStore(subscribe, () => cursors);
}
