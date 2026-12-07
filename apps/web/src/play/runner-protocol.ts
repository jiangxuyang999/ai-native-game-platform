import { arena, runtimeLimits } from '../../../../packages/runtime/src/index.ts';
import { adventureLife, stageEvents } from '../../../../packages/runtime/src/stage/adventure.ts';
import type { StageStats } from '../../../../packages/runtime/src/stage/adventure.ts';
import { defenseEvents, maxDefenseCredits } from '../../../../packages/runtime/src/stage/defense.ts';
import type { DefenseStats } from '../../../../packages/runtime/src/stage/defense.ts';
import { isDefense, isStage, stageSize } from '../../../../packages/runtime/src/stage/spec.ts';
import type { DefenseSpec, PlaySpec } from '../../../../packages/runtime/src/stage/spec.ts';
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

export type PlayStats = GameStats | StageStats | DefenseStats;
function defenseReport(value: unknown,spec:DefenseSpec):value is DefenseStats {
  if(!exact(value,['x','y','hp','score','elapsedMs','result','reason','chapter','event','defense']) ||
     !inRange(value.chapter,1,spec.rooms.length)||!Number.isSafeInteger(value.chapter)||
     !inRange(value.elapsedMs,0,stageSize.maxSeconds*1000+34)||!Number.isSafeInteger(value.elapsedMs)||
     !inRange(value.score,0, spec.rooms.reduce((n,r)=>n+r.waves.reduce((m,w)=>m+w.north+w.south,0),0))||!Number.isSafeInteger(value.score)||
     !defenseEvents.some(event=>event===value.event)) return false;
  const d=value.defense,r=spec.rooms[value.chapter-1]!;
  if(!exact(d,['wave','phase','shields','leaks','credits','relay','towers','eventLane'])||
     (d.relay!==0&&d.relay!==1)||(d.eventLane!==null&&d.eventLane!==0&&d.eventLane!==1)||
     !inRange(d.wave,1,r.waves.length)||!Number.isSafeInteger(d.wave)||
     !inRange(d.credits,0,maxDefenseCredits)||!Number.isSafeInteger(d.credits)||
     !inRange(d.towers,0,r.bays[0].length+r.bays[1].length)||!Number.isSafeInteger(d.towers)||
     (d.phase!=='setup'&&d.phase!=='wave'&&d.phase!=='cleared')||
     (d.phase==='cleared'&&d.wave!==r.waves.length)) return false;
  const lane=value.y===r.laneRows[0]?0:value.y===r.laneRows[1]?1:null;
  if(lane===null||!r.bays[lane].some(x=>x===value.x)||!Array.isArray(d.shields)||d.shields.length!==2||!Array.isArray(d.leaks)||d.leaks.length!==2)return false;
  const leaks=d.leaks as unknown[],shields=d.shields as unknown[];
  for(const lane of [0,1] as const){const lost=leaks[lane];if(!inRange(lost,0,72)||!Number.isSafeInteger(lost)||shields[lane]!==Math.max(0,r.protect[lane]-lost))return false;}
  const min=Math.min(shields[0] as number,shields[1] as number);
  if(value.hp!==min)return false;
  return value.result==='playing' ? min>0&&value.reason===null : value.result==='won' ? min>0&&value.reason==='objective'&&
    value.event==='complete'&&value.chapter===spec.rooms.length&&d.phase==='cleared' : value.result==='lost'&&
    (value.reason==='hpZero'?min===0&&value.event==='breach':value.reason==='timeout'&&value.event==='timeout');
}
export function validStats(value: unknown, spec: PlaySpec): value is PlayStats {
  if (isStage(spec)) {
    if (isDefense(spec)) return defenseReport(value,spec);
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
