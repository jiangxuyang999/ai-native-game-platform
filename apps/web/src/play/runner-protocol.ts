import { arena, runtimeLimits } from '../../../../packages/runtime/src/index.ts';
import { adventureLife, stageEvents } from '../../../../packages/runtime/src/stage/adventure.ts';
import type { StageStats } from '../../../../packages/runtime/src/stage/adventure.ts';
import { isStage, stageSize } from '../../../../packages/runtime/src/stage/spec.ts';
import type { PlaySpec } from '../../../../packages/runtime/src/stage/spec.ts';
import type { GameStats } from '../../../../packages/runtime/src/index.ts';

export const runnerProtocol = 'starport.play/1';
export const publicId = /^[A-Za-z0-9_-]{1,80}$/u;
export const noncePattern = /^[0-9a-f]{32}$/u;
export const maxImageBytes = 8 * 1024 * 1024;

export function exact(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

export type Init = { kind: 'INIT'; protocol: typeof runnerProtocol; nonce: string; versionId: string;
  spec: PlaySpec; playerPng: ArrayBuffer | null };
export type Report = { kind: 'READY' | 'STATE' | 'END'; protocol: typeof runnerProtocol; nonce: string; versionId: string;
  seq: number; stats: PlayStats };
export type RunnerFailure = { kind: 'FAIL'; protocol: typeof runnerProtocol; nonce: string };

function inRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

export type PlayStats = GameStats | StageStats;
export function validStats(value: unknown, spec: PlaySpec): value is PlayStats {
  if (isStage(spec)) {
    if (!exact(value, ['x','y','hp','score','elapsedMs','result','reason','chapter','event'])) return false;
    if (!inRange(value.x,0,stageSize.cols) || !inRange(value.y,0,stageSize.rows) ||
        !inRange(value.hp,0,adventureLife(spec)) || !Number.isSafeInteger(value.hp) ||
        !inRange(value.score,0,60) || !Number.isSafeInteger(value.score) ||
        !inRange(value.elapsedMs,0,stageSize.maxSeconds*1000+34) ||
        !inRange(value.chapter,1,spec.rooms.length) || !Number.isSafeInteger(value.chapter) ||
        !stageEvents.some(e=>e===value.event)) return false;
    return value.result==='playing'?value.reason===null&&value.hp>0 :
      value.result==='won'?value.reason==='objective'&&value.chapter===spec.rooms.length&&value.hp>0 :
      value.result==='lost'&&(value.reason==='hpZero'?value.hp===0:value.reason==='timeout');
  }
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
