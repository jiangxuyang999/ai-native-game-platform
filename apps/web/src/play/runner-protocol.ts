import { arena, runtimeLimits } from '../../../../packages/runtime/src/index.ts';
import type { GameSpec, GameStats } from '../../../../packages/runtime/src/index.ts';

export const runnerProtocol = 'starport.play/1';
export const publicId = /^[A-Za-z0-9_-]{1,80}$/u;
export const noncePattern = /^[0-9a-f]{32}$/u;
export const maxImageBytes = 8 * 1024 * 1024;

export function exact(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

export type Init = { kind: 'INIT'; protocol: typeof runnerProtocol; nonce: string; versionId: string;
  spec: GameSpec; playerPng: ArrayBuffer | null };
export type Report = { kind: 'READY' | 'STATE' | 'END'; protocol: typeof runnerProtocol; nonce: string; versionId: string;
  seq: number; stats: GameStats };
export type RunnerFailure = { kind: 'FAIL'; protocol: typeof runnerProtocol; nonce: string };

function inRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

export function validStats(value: unknown, spec: GameSpec): value is GameStats {
  if (!exact(value, ['x', 'y', 'hp', 'score', 'elapsedMs', 'result', 'reason'])) return false;
  if (!inRange(value.x, arena.playerRadius, arena.width - arena.playerRadius) ||
      !inRange(value.y, arena.playerRadius, arena.height - arena.playerRadius) ||
      !inRange(value.hp, 0, spec.player.hp) || !Number.isSafeInteger(value.hp) ||
      !inRange(value.score, 0, runtimeLimits.maxActive * spec.durationSec * 60 * runtimeLimits.maxEffect) ||
      !Number.isSafeInteger(value.score) || !inRange(value.elapsedMs, 0, spec.durationSec * 1000)) return false;
  switch (value.result) {
    case 'playing': return value.reason === null;
    case 'won': return (value.reason === 'score' && spec.win.when === 'scoreAtLeast' && value.score >= spec.win.value) ||
      (value.reason === 'survived' && spec.win.when === 'surviveUntilEnd' && value.elapsedMs === spec.durationSec * 1000);
    case 'lost': return (value.reason === 'hpZero' && value.hp === 0 && spec.lose.includes('hpZero')) ||
      (value.reason === 'timeout' && spec.lose.includes('timeout') && value.elapsedMs === spec.durationSec * 1000);
    case 'ended': return value.reason === 'timeLimit' && !spec.lose.includes('timeout') && value.elapsedMs === spec.durationSec * 1000;
    default: return false;
  }
}
