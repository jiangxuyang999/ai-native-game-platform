import type { PlayArtifact, PlayErrorCode } from './load-artifact.ts';

type Scope = 'play' | 'preview';
export type PlayTrace = {
  title: () => void;
  launch: () => void;
  ready: (artifact: Pick<PlayArtifact, 'gameId' | 'versionId'>) => void;
  failed: (code: PlayErrorCode) => void;
  canceled: () => void;
};
const id = /^[A-Za-z0-9_-]{1,80}$/u;
let sequence = 0;

// Browser-local, no requests, session identifiers, raw URLs or user inputs.
export function beginPlayTrace(scope: Scope): PlayTrace {
  const loadAttemptId = globalThis.crypto?.randomUUID?.() ?? `local-${++sequence}`;
  const start = performance.now();
  let terminal = false;
  let waitingSince: number | undefined, idleMs = 0;
  function emit(event: 'play.requested' | 'play.ready' | 'play.failed' | 'play.canceled', details: Record<string, string> = {}) {
    if (terminal) return;
    terminal = event !== 'play.requested';
    const elapsedMs = event === 'play.requested' ? 0 : Math.max(0, Math.round((waitingSince ?? performance.now()) - start - idleMs));
    console.info(`[starport.play] ${JSON.stringify({ event, loadAttemptId, scope, elapsedMs, ...details })}`);
  }
  emit('play.requested');
  return {
    title: () => { if (!terminal) waitingSince = performance.now(); },
    launch: () => { if (waitingSince !== undefined) { idleMs += performance.now() - waitingSince; waitingSince = undefined; } },
    ready: ({ gameId, versionId }) => emit('play.ready', id.test(gameId) && id.test(versionId) ? { gameId, versionId } : {}),
    failed: code => emit('play.failed', { code }),
    canceled: () => emit('play.canceled'),
  };
}
