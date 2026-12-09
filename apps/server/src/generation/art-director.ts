import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import type { GameStyle } from '@starport/contracts';
import type { WorkerEvent } from './repository.ts';
import { GenerationError } from './model.ts';

export type ArtFamily = 'adventure'|'defense'|'mystery'|'rogue'|'arcade';
const directions = {
  adventure: { kitLabel:'海灯与航标', scoreCue:'两盏灯之间', coreLoop:'辨认航标 → 操船接近 → 探灯、拖带或迎敌 → 靠港', payoff:'修补物资与探灯芯在本航使用；重要航次另可选择船具或航路。', testPlay:'从第一处真实地标到末航归港，验证拖缆、闸门和潮核反击。' },
  defense: { kitLabel:'雷轨与继电器', scoreCue:'断桥脉冲', coreLoop:'预判入口 → 在轨道布塔 → 放行与调电 → 保住中继', payoff:'来波兑现建造资源；特定远征才选择配件或下一站路线。', testPlay:'用真实来波确认损伤、友信号和两轨供电；不是点完按钮就过站。' },
  mystery: { kitLabel:'死信与灯桌', scoreCue:'封泥未干', coreLoop:'查看原件 → 操作仪器 → 交叉核对 → 质疑或入卷', payoff:'核验给出可信的新事实，部分选择开放不同原件；不派发经验值。', testPlay:'尝试相反证词，验证真实驳回；通过证物而非按钮顺序解案。' },
  rogue: { kitLabel:'回收员与监察机', scoreCue:'回收场夜班', coreLoop:'走位迎敌 → 捡废料 → 波间配装 → 击破终波监察机', payoff:'废料购买装备；核心改攻击或拾取，而非固定数值结算。', testPlay:'两条真实构筑回放到首领；不用移动的玩法不能替代玩家生存。' },
  arcade: { kitLabel:'夜航星图', scoreCue:'碎星短跑', coreLoop:'读落点 → 移动或躲开 → 达成分数或坚持到局末', payoff:'短局的回报就是得分和胜负，不添加背包或下一关。', testPlay:'验证计时、碰撞与胜负条件，未开始不推进。' },
} as const;
export const designDirection = (family: ArtFamily) => directions[family];
type ArtBrief = { family: ArtFamily; style?: GameStyle; seed?: number; full: boolean; player: boolean };
export type ProductionKit = { summary: NonNullable<WorkerEvent['output']>; cover?: Uint8Array };
export type ArtRuntime = { record(e: WorkerEvent): Promise<void>; onArt?(kit: ProductionKit): void; signal?: AbortSignal };
const plates: Partial<Record<ArtFamily,URL>> = {
  adventure:new URL('./art/adventure.webp',import.meta.url), defense:new URL('./art/defense.webp',import.meta.url),
  mystery:new URL('./art/mystery.webp',import.meta.url), rogue:new URL('./art/rogue.webp',import.meta.url),
};

// This role does actual work before Builder: choose trusted visual/audio kits,
// crop/type-check the approved plate and manufacture bytes for *this* version.
// It never spends model tokens, fetches user URLs or invents live image calls.
export async function directArt(brief: ArtBrief, rt: ArtRuntime): Promise<ProductionKit> {
  const {family,style='aurora',player,full}=brief, direction=directions[family];
  await rt.record({stage:'plan',role:'artdirector',outcome:'started',summary:'按策划单配好画面、配乐和角色素材。',input:{family,style,playerSlot:player}});
  const stamp=performance.now(); let cover:Buffer|undefined;
  try {
    const plate=full?plates[family]:undefined;
    if (plate) {
      rt.signal?.throwIfAborted(); const bytes=await readFile(plate);
      const seed=(brief.seed??0)>>>0, top=24+seed%34, height=428;
      const image=sharp(bytes,{failOn:'warning',limitInputPixels:1_000_000});
      const meta=await image.metadata(); if(meta.format!=='webp'||meta.width!==764||meta.height!==508)throw new Error('KIT_FORMAT');
      cover=await image.extract({left:0,top,width:764,height}).resize(760,428).modulate({saturation:style==='moss'?0.88:style==='ember'?1.08:0.96,brightness:1.03}).png({palette:true,colours:256,effort:6,dither:0.75}).toBuffer();
      if(cover.length>350*1024)throw new Error('KIT_BUDGET');
    }
    const kit:ProductionKit={...(cover?{cover}:{}),summary:{kitLabel:direction.kitLabel,scoreCue:direction.scoreCue,
      assetSource:'平台审核素材库',coverArt:cover?'原创标题插画':'根据本局规则绘制',playerSlot:player?'已绑定上传角色':'默认角色',...(cover?{coverBytes:cover.length}:{})}};
    rt.signal?.throwIfAborted();
    await rt.record({stage:'plan',role:'artdirector',outcome:'ok',summary:`已备好「${direction.kitLabel}」与原创配乐「${direction.scoreCue}」。`,output:kit.summary,elapsedMs:Math.round(performance.now()-stamp)});
    rt.onArt?.(kit);return kit;
  } catch(error) {
    rt.signal?.throwIfAborted(); if(error instanceof GenerationError) throw error;
    await rt.record({stage:'plan',role:'artdirector',outcome:'error',summary:'这套画面素材未能备齐，停止构建。',output:{code:'ART_KIT_UNAVAILABLE'},elapsedMs:Math.round(performance.now()-stamp)});
    throw new GenerationError('ART_KIT_UNAVAILABLE');
  }
}
