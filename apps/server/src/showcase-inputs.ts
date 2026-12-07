import type { SubmitJobInput } from '@starport/contracts';

export type CreateSeed = { key:string; input:SubmitJobInput; genre:'arcade'|'adventure'|'defense'|'mystery' };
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
export const createSeeds=(chapters:boolean)=>chapters?[original,...chapterShowcase]:[original];
