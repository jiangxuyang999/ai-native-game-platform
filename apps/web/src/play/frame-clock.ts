// An iframe owns one short-game clock. Suspending cancels outstanding frames,
// keeps their callbacks and excludes wall time on resume (no catch-up damage).
type Entry = { callback: FrameRequestCallback; raf?: number };
const pending = new Map<number, Entry>();
let counter = 0, idle = 0, heldAt: number | null = null;
export const gameNow = (wall = performance.now()) => (heldAt ?? wall) - idle;
function arm(id: number, entry: Entry) {
  entry.raf = requestAnimationFrame(wall => {
    pending.delete(id); entry.callback(gameNow(wall));
  });
}
export function gameFrame(callback: FrameRequestCallback) {
  const id = ++counter, entry: Entry = { callback }; pending.set(id, entry);
  if (heldAt === null) arm(id, entry);
  return id;
}
export function cancelGameFrame(id: number) {
  const entry = pending.get(id);
  if (entry?.raf !== undefined) cancelAnimationFrame(entry.raf);
  pending.delete(id);
}
export function holdGameClock(hold: boolean) {
  if (hold === (heldAt !== null)) return;
  if (hold) {
    heldAt = performance.now();
    for (const entry of pending.values()) { if (entry.raf !== undefined) cancelAnimationFrame(entry.raf); delete entry.raf; }
  } else {
    idle += performance.now() - heldAt!; heldAt = null;
    for (const [id, entry] of pending) arm(id, entry);
  }
}
