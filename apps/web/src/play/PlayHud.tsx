import { isCampaign } from '../../../../packages/runtime/src/campaign/spec.ts';
import { isRogue } from '../../../../packages/runtime/src/rogue/spec.ts';
import { isStage } from '../../../../packages/runtime/src/stage/spec.ts';
import type { PlaySpec } from '../../../../packages/runtime/src/stage/spec.ts';
import type { PlayStats } from './runner-protocol.ts';

type Meters = [label: string, value: string | number][];
function meters(spec: PlaySpec, s: PlayStats): Meters {
  if (isCampaign(spec) && 'campaign' in s) {
    const unit = { adventure: '航程', defense: '站点', mystery: '案卷' }[spec.family];
    return [[unit, `${s.chapter} / ${spec.chapters.length}`], ['已完成', s.score]];
  }
  if (isRogue(spec) && 'rogue' in s) return [['波次', `${s.rogue.wave} / ${spec.waves.length}`], ['击破', s.score], ['拾荒', s.rogue.picked]];
  if (isStage(spec) && 'chapter' in s) {
    if ('mystery' in s) return [['现场', { clock: '校钟房', stamp: '物证台', archive: '调阅室' }[s.mystery.place]], ['物证', `${s.score} / 3`]];
    if ('defense' in s) return [['防区', `${s.chapter} / ${spec.rooms.length}`], ['双轨护壳', s.defense.shields.join(' / ')], ['拦截', s.score]];
    return [['区域', `${s.chapter} / ${spec.rooms.length}`], ['体力', s.hp], ['击退', s.score]];
  }
  if (!isStage(spec) && !isRogue(spec) && !isCampaign(spec)) return [
    ['积分', spec.win.when === 'scoreAtLeast' ? `${s.score} / ${spec.win.value}` : s.score],
    ['生命', `${s.hp} / ${spec.player.hp}`], ['倒计时', `${Math.max(0, Math.ceil(spec.durationSec - s.elapsedMs / 1000))} 秒`],
  ];
  return [];
}

export function PlayHud({ spec, stats }: { spec: PlaySpec; stats: PlayStats }) {
  return <dl className="play-hud" aria-label="本局战况"
    data-testid="play-state" data-x={stats.x} data-y={stats.y} data-hp={stats.hp}
        data-rogue-phase={'rogue' in stats?stats.rogue.phase:undefined} data-rogue-wave={'rogue' in stats?stats.rogue.wave:undefined} data-rogue-picks={'rogue' in stats?stats.rogue.picked:undefined}
        data-campaign-phase={'campaign' in stats ? stats.campaign.phase:undefined} data-ending={'campaign' in stats ? stats.campaign.ending:undefined}
        data-chapter={'chapter' in stats ? stats.chapter : undefined} data-event={'event' in stats ? stats.event : undefined} data-score={stats.score}
        data-mystery-place={'mystery' in stats?stats.mystery.place:undefined} data-mystery-dial={'mystery' in stats?stats.mystery.dial:undefined}
        data-mystery-row={'mystery' in stats?stats.mystery.row:undefined} data-mystery-drawer={'mystery' in stats?stats.mystery.drawerOpen:undefined}
        data-mystery-claim={'mystery' in stats?stats.mystery.lastClaim:undefined} data-defense-phase={'defense' in stats?stats.defense.phase:undefined} data-defense-wave={'defense' in stats?stats.defense.wave:undefined}
        data-defense-shields={'defense' in stats?stats.defense.shields.join('/'):undefined} data-defense-leaks={'defense' in stats?stats.defense.leaks.join('/'):undefined}
        data-defense-credits={'defense' in stats?stats.defense.credits:undefined} data-defense-towers={'defense' in stats?stats.defense.towers:undefined}
        data-defense-relay={'defense' in stats?stats.defense.relay:undefined} data-defense-event-lane={'defense' in stats?stats.defense.eventLane:undefined} data-elapsed-ms={stats.elapsedMs} data-result={stats.result} data-reason={stats.reason ?? ''}>
    {meters(spec, stats).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
  </dl>;
}
