import { useEffect, useRef, useState } from 'react';
import { createError, newSubmission, publishVersion, retryFailedSubmission, submitJob } from './create-api.ts';
import type { CreateError, JobTicket, Submission } from './create-api.ts';
import { readJournal, recordJob, writeJournal } from './journal.ts';
import type { Journal } from './journal.ts';
import { observeJob } from './job-feed.ts';
import type { Observation } from './job-feed.ts';

type WriteState = { kind: 'idle' | 'submitting' | 'publishing' } |
  { kind: 'submit-error' | 'unconfirmed' | 'conflict' | 'publish-error'; error: CreateError };

export function useCreateJobs(userId: string, onSessionExpired: () => void) {
  const [journal, setJournal] = useState(() => readJournal(userId));
  const journalRef = useRef(journal);
  const [ack, setAck] = useState<JobTicket>();
  const [observation, setObservation] = useState<Observation>();
  const [readAttempt, setReadAttempt] = useState(0);
  const [write, setWrite] = useState<WriteState>({ kind: 'idle' });
  const feed = useRef<ReturnType<typeof observeJob> | null>(null);
  const writeRequest = useRef<AbortController | null>(null);
  const snapshots = useRef(new Map<string, Submission>());
  const unresolved = useRef<Submission | null>(null);
  const selected = journal.selected;
  const current = observation?.jobId === selected ? observation : undefined;
  const detail = current?.detail;
  const ticket = detail ?? (!current?.error && ack?.jobId === selected ? ack : undefined);
  const publication = detail?.status === 'succeeded' ? journal.entries.find(entry => entry.jobId === selected)?.publication : undefined;
  const matchingPublication = publication && publication.versionId === detail?.versionId &&
    (!detail.gameId || detail.gameId === publication.gameId) ? publication : undefined;

  function replaceJournal(next: Journal) {
    journalRef.current = next;
    setJournal(next);
    writeJournal(userId, next);
  }

  useEffect(() => () => writeRequest.current?.abort(), []);
  useEffect(() => {
    if (selected === null) return;
    // The app keys this workspace by userId. A fresh selection (including history)
    // always authorizes and hydrates from a fresh snapshot, never another account's cache.
    const observer = observeJob(selected, state => {
      if (journalRef.current.selected !== selected) return;
      setObservation(state);
      if (state.phase === 'inaccessible') {
        setAck(undefined);
        if (state.error?.status === 401) onSessionExpired();
      }
    });
    feed.current = observer;
    return () => { observer.close(); if (feed.current === observer) feed.current = null; };
  }, [userId, selected, readAttempt, onSessionExpired]);

  function selectJob(jobId: string | null) {
    if (writeRequest.current || unresolved.current) return false;
    if (jobId !== null && !journalRef.current.entries.some(entry => entry.jobId === jobId)) return false;
    setWrite({ kind: 'idle' });
    if (journalRef.current.selected === jobId) return true;
    feed.current?.close();
    setObservation(undefined);
    setAck(undefined);
    replaceJournal({ ...journalRef.current, selected: jobId });
    setReadAttempt(attempt => attempt + 1);
    return true;
  }

  function refreshStatus() { feed.current?.retry(); }

  async function send(snapshot: Submission) {
    if (writeRequest.current) return;
    const op = new AbortController();
    writeRequest.current = op;
    setWrite({ kind: 'submitting' });
    try {
      const job = await submitJob(snapshot, op.signal);
      if (op.signal.aborted || writeRequest.current !== op) return;
      unresolved.current = null;
      snapshots.current.set(job.jobId, snapshot);
      const next = recordJob(journalRef.current, job.jobId);
      for (const id of snapshots.current.keys()) if (!next.entries.some(entry => entry.jobId === id)) snapshots.current.delete(id);
      feed.current?.close();
      setObservation(undefined);
      setAck(job);
      replaceJournal(next);
      setReadAttempt(attempt => attempt + 1);
      setWrite({ kind: 'idle' });
    } catch (cause) {
      if (op.signal.aborted || writeRequest.current !== op) return;
      const error = createError(cause);
      if (error.status === 409) {
        unresolved.current = null;
        setWrite({ kind: 'conflict', error });
      } else if (!error.status || error.status >= 500 || error.status === 408 || error.status === 429 || error.status < 400) {
        unresolved.current = snapshot;
        setWrite({ kind: 'unconfirmed', error });
      } else {
        unresolved.current = null;
        setWrite({ kind: 'submit-error', error });
        if (error.status === 401) onSessionExpired();
      }
    } finally {
      if (writeRequest.current === op) writeRequest.current = null;
    }
  }

  function start(prompt: string, assetId?: string, preferences?: import('@starport/contracts').GamePreferences) {
    if (writeRequest.current || unresolved.current || journalRef.current.selected !== null) return;
    try { void send(newSubmission(prompt, assetId, preferences)); }
    catch (cause) { setWrite({ kind: 'submit-error', error: createError(cause) }); }
  }
  function retryUnconfirmed() {
    if (unresolved.current) void send(unresolved.current);
  }
  function dismissSubmissionError() {
    if (writeRequest.current) return;
    unresolved.current = null;
    setWrite({ kind: 'idle' });
  }
  const canRetryFailed = detail?.status === 'failed' && snapshots.current.has(detail.jobId);
  function retryFailed() {
    if (writeRequest.current || unresolved.current || detail?.status !== 'failed' || detail.jobId !== journalRef.current.selected) return;
    const snapshot = snapshots.current.get(detail.jobId);
    if (!snapshot) return;
    try { void send(retryFailedSubmission(snapshot)); }
    catch (cause) { setWrite({ kind: 'submit-error', error: createError(cause) }); }
  }

  async function publish() {
    if (writeRequest.current || unresolved.current || detail?.status !== 'succeeded' || !detail.versionId ||
        detail.jobId !== journalRef.current.selected || matchingPublication) return;
    const { jobId, versionId, gameId } = detail;
    const op = new AbortController();
    writeRequest.current = op;
    setWrite({ kind: 'publishing' });
    try {
      const receipt = await publishVersion({ gameId, versionId }, op.signal);
      if (op.signal.aborted || writeRequest.current !== op || journalRef.current.selected !== jobId) return;
      const before = journalRef.current;
      replaceJournal({ ...before, entries: before.entries.map(entry => entry.jobId === jobId ? { jobId, publication: receipt } : entry) });
      setWrite({ kind: 'idle' });
    } catch (cause) {
      if (op.signal.aborted || writeRequest.current !== op || journalRef.current.selected !== jobId) return;
      const error = createError(cause);
      setWrite({ kind: 'publish-error', error });
      if (error.status === 401) onSessionExpired();
    } finally {
      if (writeRequest.current === op) writeRequest.current = null;
    }
  }

  return { journal, selected, ticket, detail, readError: current?.error, feedPhase: current?.phase, write, publication: matchingPublication,
    selectJob, refreshStatus, start, retryUnconfirmed, dismissSubmissionError, canRetryFailed, retryFailed, publish };
}
