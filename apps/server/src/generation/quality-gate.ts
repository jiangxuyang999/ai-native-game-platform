import type { ArtRuntime } from './art-director.ts';
import type { WorkerEvent } from './repository.ts';

export type Summarize<T> = (value: T) => NonNullable<WorkerEvent['output']>;
export type QualityRuntime = ArtRuntime & {
  execute<T>(event: WorkerEvent, run: () => Promise<T>, summarize: Summarize<T>): Promise<T>;
  record(event: WorkerEvent): Promise<void>;
  signal?: AbortSignal;
};
type Check<T, I> = { spec: T; proof: NonNullable<WorkerEvent['output']> } | { issue: I };

// Used by the existing campaigns and the longer wave game. A family defines
// its own proof and allowlist of repairs; the workflow owns the retry bound.
export async function qualityGate<T, I>(initial: T, runtime: QualityRuntime, policy: {
  review(candidate: T, signal?: AbortSignal): Check<T, I>;
  repair?(candidate: T, issue: I): T | undefined | Promise<T | undefined>;
  canRepair(candidate: T, issue: I): boolean;
  issueSummary: Summarize<I>;
  candidateSummary: Summarize<T>;
  messages: { start: string; passed: string; failed: string; repair: string };
  failure(): Error;
}): Promise<T> {
  let candidate = initial;
  const review = async () => {
    await runtime.record({ stage:'validate', role:'reviewer', outcome:'started', summary:policy.messages.start });
    runtime.signal?.throwIfAborted();
    const start = performance.now(), result = policy.review(candidate, runtime.signal);
    await runtime.record({ stage:'validate', role:'reviewer', outcome:'issue' in result ? 'error' : 'ok',
      summary:'issue' in result ? policy.messages.failed : policy.messages.passed,
      output:'issue' in result ? policy.issueSummary(result.issue) : result.proof, elapsedMs:Math.max(0, Math.round(performance.now() - start)) });
    return result;
  };
  const first = await review();
  if ('spec' in first) return first.spec;
  const repair = policy.repair;
  if (!repair || !policy.canRepair(candidate, first.issue)) throw policy.failure();
  candidate = await runtime.execute({ stage:'repair', role:'builder', outcome:'started', summary:policy.messages.repair,
    input:policy.issueSummary(first.issue) }, async () => {
    const result = await repair(candidate, first.issue);
    if (!result) throw policy.failure();
    return result;
  }, policy.candidateSummary);
  const second = await review();
  if ('issue' in second) throw policy.failure();
  return second.spec;
}
