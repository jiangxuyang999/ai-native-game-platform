import { isId, parsePublication } from './create-api.ts';
import type { PublishReceipt } from './create-api.ts';

const maxEntries = 12;
export type JournalEntry = { jobId: string; publication?: PublishReceipt };
export type Journal = { selected: string | null; entries: JournalEntry[] };
const keyFor = (userId: string) => `starport.create.v1:${userId}`;

/** Per tab/account. Only receipts and IDs, never requests, prompts, images or credentials. */
export function readJournal(userId: string): Journal {
  const empty: Journal = { selected: null, entries: [] };
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(keyFor(userId)) ?? 'null');
    if (!value || typeof value !== 'object' || !('entries' in value) || !Array.isArray(value.entries)) return empty;
    const ids = new Set<string>();
    const entries: JournalEntry[] = [];
    for (const item of value.entries.slice(0, maxEntries)) {
      if (!item || typeof item !== 'object' || !isId(item.jobId) || ids.has(item.jobId)) continue;
      ids.add(item.jobId);
      entries.push({ jobId: item.jobId, publication: parsePublication(item.publication) });
    }
    const previous = 'selected' in value ? value.selected : undefined;
    const selected = previous === null ? null : isId(previous) && ids.has(previous) ? previous : entries[0]?.jobId ?? null;
    return { selected, entries };
  } catch { return empty; }
}

export function writeJournal(userId: string, journal: Journal): void {
  try { sessionStorage.setItem(keyFor(userId), JSON.stringify(journal)); }
  catch { /* Private browsing/storage quota must not break the active workspace. */ }
}

export function recordJob(journal: Journal, jobId: string): Journal {
  const known = journal.entries.find(entry => entry.jobId === jobId);
  return { selected: jobId, entries: [known ?? { jobId }, ...journal.entries.filter(entry => entry.jobId !== jobId)].slice(0, maxEntries) };
}
