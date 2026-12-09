import type { GameGenre, SubmitJobInput } from '@starport/contracts';

export type CreateSeed = { key:string; input:SubmitJobInput; genre:Exclude<GameGenre,'puzzle'> };
const original:CreateSeed={key:'create-demo-star-ring-v1',genre:'arcade',input:{
  prompt:'「星环快递」：用方向键驾驶飞船，25 秒内收集 7 颗星，撞到碎片扣 1 点生命。',assets:[],
}};
// The only seed-specific content is the same short prompt an ordinary account can submit.
// No attachments, flags, recipe keys or bypasses are sent to the planner.
export const chapterShowcase:readonly CreateSeed[]=[
  {key:'create-demo-breakwater-v1',genre:'adventure',input:{assets:[],prompt:'「雾海潮门」：停电的海港，近处的栈桥断了。\n穿过潮门护送修灯员到灯塔；不用击败怪物，天亮前到。'}},
  {key:'create-demo-switchyard-v1',genre:'defense',input:{assets:[],prompt:'「废电轨」：遗迹深处的输电站。\n在双轨布塔，优先保护下轨的能源箱；守四波，能换轨支援。'}},
  {key:'create-demo-night-mail-v1',genre:'mystery',input:{assets:[],prompt:'「末班夜邮」：雨后的海港，最后一班船离栈。\n翻找信袋物证，机戳 02:17，开船 02:16，分拣钟慢两分。'}},
];
export const campaignShowcase:readonly CreateSeed[]=[
  {key:'create-campaign-fog-lamps-v1',genre:'adventure',input:{assets:[],prompt:'「雾海八夜」：在星港雾海制作完整战役，俯视探索 RPG，先救援浮屋的小艇，潮尺调四格。'}},
  {key:'create-campaign-borrow-thunder-v1',genre:'defense',input:{assets:[],prompt:'「借道的雷」：在废弃电轨做完整塔防，优先保护下轨，让呼号安全出站。'}},
  {key:'create-campaign-dead-letter-v1',genre:'mystery',input:{assets:[],prompt:'「查无此街」：做一部潮港死信科完整推理游戏，机戳 02:17，夜船 02:16 离栈，分拣钟快四分钟。'}},
];
export const rogueShowcase:CreateSeed={key:'create-campaign-salvage-v1',genre:'rogue',input:{assets:[],
  prompt:'「余烬回收班」：做一个月背肉鸽，开局连射，十二波，允许维修。'}};
export const fullShowcase:readonly CreateSeed[]=[...campaignShowcase,rogueShowcase];
export const createSeeds = (mode: 'featured' | 'legacy' | 'all' = 'featured'): readonly CreateSeed[] =>
  mode === 'featured' ? fullShowcase : [original, ...chapterShowcase, ...(mode === 'all' ? fullShowcase : [])];
