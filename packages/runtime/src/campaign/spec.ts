import { difficulties, styles } from '@starport/contracts';
import type { GameDifficulty, GameStyle } from '@starport/contracts';
import { GameSpecError } from '../spec.ts';

export const campaignSchema = 'starport.campaign/1' as const;
export const families = ['adventure','defense','mystery'] as const;
export const campaignPalettes = ['tide','frost','moss','cinder'] as const;
export type Family = typeof families[number];
export type Palette = typeof campaignPalettes[number];
export type Position = { x:number; y:number };
export type Fork = { question:string; options:[{name:string; detail:string},{name:string; detail:string}] };
export type Story = { name:string; location:string; speaker:string; opening:string; closing:string; fork?:Fork };
export const sailWidth=24, sailHeight=14;
export const voyageOps=['scan','take','tune','work','tow','clear','dock'] as const;
export type SailTask = { op:typeof voyageOps[number]; at:string; title:string; hint:string; value:number };
export type SailChapter = Story & { map:string[]; tasks:SailTask[]; fog:boolean; pressure:number };
export type Wave = { hostile:[number,number]; armor:[number,number]; signal:[number,number]; reverse:number; power:number };
export type GridChapter = Story & { slots:[number[],number[]]; credits:number; hull:[number,number]; losses:[number,number]; watts:number; waves:Wave[] };
export const archiveOps=['clock','overlay','weight','lineage','imprint','dispatch'] as const;
export type ArchiveOp=typeof archiveOps[number];
export type Clue = { place:0|1|2; title:string; note:string; after:number[]; interview:boolean };
export type ArchiveChapter = Story & { places:[string,string,string]; clues:Clue[]; core:number[];
  instrument:ArchiveOp; readings:number[]; leads:[string,string,string]; claims:[string,string,string]; contradiction:string };
type CampaignBase = { schema:typeof campaignSchema; title:string; instructions:string; seed:number; style:GameStyle; difficulty:GameDifficulty;
  palette:Palette; player:{imageRef?:'player'}; endings:[{name:string; detail:string},{name:string; detail:string}] };
export type SailSpec=CampaignBase & { family:'adventure'; chapters:SailChapter[] };
export type GridSpec=CampaignBase & { family:'defense'; chapters:GridChapter[] };
export type ArchiveSpec=CampaignBase & { family:'mystery'; chapters:ArchiveChapter[] };
export type CampaignSpec=SailSpec|GridSpec|ArchiveSpec;
export const isCampaign=(spec:{schema:string}):spec is CampaignSpec=>spec.schema===campaignSchema;
export const chapterCount={adventure:8,defense:6,mystery:6} as const;
const forkAt={adventure:[0,2,5],defense:[0,2,4],mystery:[1,3,4]} as const;
export const campaignForks=(spec:CampaignSpec)=>spec.chapters.flatMap((ch,i)=>ch.fork?[i]:[]);

function bad(key:string):never {throw new GameSpecError(`campaign.${key}`);}
function data(raw:unknown, keys:readonly string[], opt:readonly string[]=[]):Record<string,unknown>{
  if(!raw||typeof raw!=='object'||![Object.prototype,null].includes(Object.getPrototypeOf(raw)))bad('object');
  const ds=Object.getOwnPropertyDescriptors(raw),out:Record<string,unknown>=Object.create(null);
  for(const k of Reflect.ownKeys(ds)){
    if(typeof k!=='string'||!keys.includes(k)&&!opt.includes(k)||!ds[k]?.enumerable||!Object.hasOwn(ds[k]!,'value'))bad('field');
    out[k]=ds[k]!.value;
  }
  if(keys.some(k=>!Object.hasOwn(out,k)))bad('missing');return out;
}
export function exactCampaign(raw:unknown,keys:readonly string[]):raw is Record<string,unknown> {
  try{data(raw,keys);return true;}catch{return false;}
}
function seq(raw:unknown,min:number,max=min):unknown[]{
  if(!Array.isArray(raw)||raw.length<min||raw.length>max)bad('list');
  const ds=Object.getOwnPropertyDescriptors(raw);
  if(Reflect.ownKeys(ds).length!==raw.length+1)bad('list');
  return Array.from({length:raw.length},(_,i)=>{
    const d=ds[i];if(!d?.enumerable||!Object.hasOwn(d,'value'))bad('list');return d.value;
  });
}
export function wholeCampaign(raw:unknown,min:number,max:number):raw is number {
  return typeof raw==='number'&&Number.isSafeInteger(raw)&&raw>=min&&raw<=max;
}
function num(raw:unknown,min:number,max:number):number {return wholeCampaign(raw,min,max)?raw:bad('number');}
function str(raw:unknown,max:number):string{
  if(typeof raw!=='string'||!raw.trim()||raw.length>max||/[\p{Cc}\p{Cf}\p{Cs}]/u.test(raw))bad('text');return raw.trim();
}
function pick<const T extends string>(raw:unknown,options:readonly T[]):T {return options.find(v=>v===raw)??bad('enum');}
function bool(raw:unknown){if(typeof raw!=='boolean')bad('boolean');return raw;}
function pair<T>(raw:unknown,f:(v:unknown)=>T):[T,T]{const x=seq(raw,2);return [f(x[0]),f(x[1])];}
function triple<T>(raw:unknown,f:(v:unknown)=>T):[T,T,T]{const x=seq(raw,3);return [f(x[0]),f(x[1]),f(x[2])];}
function card(v:unknown){const d=data(v,['name','detail']);return {name:str(d.name,34),detail:str(d.detail,200)};}
const storyFields=['name','location','speaker','opening','closing'];
function story(d:Record<string,unknown>):Story {
  const f=Object.hasOwn(d,'fork')?data(d.fork,['question','options']):undefined;
  return {name:str(d.name,36),location:str(d.location,36),speaker:str(d.speaker,22),opening:str(d.opening,280),closing:str(d.closing,240),
    ...(f?{fork:{question:str(f.question,100),options:pair(f.options,card)}}:{})};
}
export function chartPositions(map:readonly string[]):Record<string,Position> {
  const spots:Record<string,Position>=Object.create(null);
  for(const [y,row] of map.entries())for(const [x,v] of [...row].entries())if(/[@Xabcdefghij]/u.test(v))spots[v]={x,y};
  return spots;
}
export function chartFoes(map:readonly string[]) {
  return map.flatMap((row,y)=>[...row].flatMap((v,x)=>/[mpZ]/u.test(v)?[{x,y,kind:v as 'm'|'p'|'Z'}]:[]));
}
function sail(raw:unknown):SailChapter {
  const d=data(raw,[...storyFields,'map','tasks','fog','pressure'],['fork']);
  const map=seq(d.map,sailHeight).map((v,y)=>{
    if(typeof v!=='string'||v.length!==sailWidth||!/^[#.:~+=<>^v012@XabcdefghijmpZ]+$/u.test(v)||v[0]!=='#'||v.at(-1)!=='#'||
      (y===0||y===sailHeight-1)&&!/^[#]+$/u.test(v))bad('chart');return v;
  });
  for(const mark of '@Xabcdefghij'){
    const count=map.join('').split(mark).length-1;if('@X'.includes(mark)?count!==1:count>1)bad('chart.marker');
  }
  const spots=chartPositions(map), enemies=chartFoes(map);
  if(enemies.length>10||enemies.filter(x=>x.kind==='Z').length>1)bad('chart.foes');
  const tasks=seq(d.tasks,3,10).map(v=>{
    const t=data(v,['op','at','title','hint','value']),op=pick(t.op,voyageOps);
    const at=pick(t.at,op==='dock'?['X']:op==='clear'?['@']:[...'abcdefghij']);if(!(at in spots))bad('chart.task');
    const value=num(t.value,0,op==='work'?2:op==='tune'?5:0);
    if(op==='work'&&!map.some(row=>row.includes(String(value))))bad('chart.gate');
    return {op,at,title:str(t.title,50),hint:str(t.hint,150),value};
  });
  if(tasks.at(-1)?.op!=='dock'||tasks.filter(t=>t.op==='dock').length!==1||tasks.filter(t=>t.op==='tow').length>1||
    tasks.some(t=>t.op==='clear'&&!enemies.length))bad('chart.flow');
  return {...story(d),map,tasks,fog:bool(d.fog),pressure:num(d.pressure,0,3)};
}
function grid(raw:unknown):GridChapter {
  const d=data(raw,[...storyFields,'slots','credits','hull','losses','watts','waves'],['fork']);
  const slots=pair(d.slots,v=>seq(v,3,5).map(n=>num(n,1,17)));
  if(slots.some(xs=>xs.some((x,i)=>i>0&&x<=xs[i-1]!)))bad('grid.slots');
  const waves=seq(d.waves,4,7).map(v=>{
    const w=data(v,['hostile','armor','signal','reverse','power']);
    const hostile=pair(w.hostile,n=>num(n,0,9)),armor=pair(w.armor,n=>num(n,0,4)),signal=pair(w.signal,n=>num(n,0,3));
    if(hostile[0]+hostile[1]+armor[0]+armor[1]<1||hostile.some((x,i)=>x+armor[i]!+signal[i]!>12))bad('wave.units');
    return {hostile,armor,signal,reverse:num(w.reverse,0,3),power:num(w.power,-2,1)};
  });
  const hull=pair(d.hull,n=>num(n,2,14)),losses=pair(d.losses,n=>num(n,0,13));
  if(losses.some((v,i)=>v>=hull[i]!))bad('grid.margin');
  return {...story(d),slots,credits:num(d.credits,6,24),hull,losses,watts:num(d.watts,4,16),waves};
}
function readingsFor(instrument:ArchiveOp,raw:unknown):number[] {
  const r=seq(raw,({clock:4,overlay:3,weight:5,lineage:6,imprint:4,dispatch:6})[instrument]).map(x=>num(x,0,1440));
  const [a,b,c,d,e,f]=r as [number,number,number,number,number,number];
  switch(instrument){
    case 'clock':if(a<60||d>1380||a>1380||c>1380||b>1380||c<60||b<60||d<60||a===b||Math.abs(a-b)>9||c-b+a===d)bad('readings.clock');break;
    case 'overlay':if(a>4||b>3||c>4||a-b+c>4||a-b+c<0)bad('readings.overlay');break;
    case 'weight':if(a>=b||b>90||[c,d,e].some(n=>n<1||n>36)||[c,d,e].filter(n=>n===b-a).length!==1)bad('readings.weight');break;
    case 'lineage':if(a<1||a>40||a!==b||a!==c||[d,e,f].some(x=>x<1||x>40)||[d,e,f].filter(n=>n!==a).length!==1)bad('readings.lineage');break;
    case 'imprint':if(a<1||a>6||[b,c,d].some(n=>n<1||n>6)||[b,c,d].filter(n=>n===a).length!==1)bad('readings.imprint');break;
    case 'dispatch':if(a<60||b>1380||a>=b||f<1||f>40||[c,d,e].some(n=>n<60||n>1380)||[c,d,e].filter(n=>n>=a&&n+f<=b).length!==1)bad('readings.dispatch');break;
  }
  return r;
}
function archive(raw:unknown):ArchiveChapter {
  const d=data(raw,[...storyFields,'places','clues','core','instrument','readings','leads','claims','contradiction'],['fork']);
  const instrument=pick(d.instrument,archiveOps),readings=readingsFor(instrument,d.readings);
  const clues=seq(d.clues,6,9).map((v,i)=>{
    const c=data(v,['place','title','note','after','interview']),after=seq(c.after,0,3).map(x=>num(x,0,i-1));
    if(new Set(after).size!==after.length||c.interview===true&&!after.length)bad('clue.lock');
    return {place:num(c.place,0,2) as Clue['place'],title:str(c.title,43),note:str(c.note,220),after,interview:bool(c.interview)};
  });
  const core=seq(d.core,3,5).map(x=>num(x,0,clues.length-1));
  if(new Set(core).size!==core.length||!core.some(i=>clues[i]!.interview)||new Set(clues.map(c=>c.place)).size!==3)bad('clue.core');
  return {...story(d),places:triple(d.places,v=>str(v,30)),clues,core,instrument,readings,leads:triple(d.leads,v=>str(v,45)),
    claims:triple(d.claims,v=>str(v,70)),contradiction:str(d.contradiction,150)};
}
export function validateCampaignSpec(raw:unknown):CampaignSpec {
  const d=data(raw,['schema','family','title','instructions','seed','style','difficulty','palette','player','chapters','endings']);
  const family=pick(d.family,families),player=data(d.player,[],['imageRef']);
  if(Object.hasOwn(player,'imageRef')&&player.imageRef!=='player')bad('player');
  const base:CampaignBase={schema:pick(d.schema,[campaignSchema]),title:str(d.title,120),instructions:str(d.instructions,500),seed:num(d.seed,0,0xffffffff),
    style:pick(d.style,styles),difficulty:pick(d.difficulty,difficulties),palette:pick(d.palette,campaignPalettes),player:player.imageRef==='player'?{imageRef:'player'}:{},
    endings:pair(d.endings,card)};
  const chs=seq(d.chapters,chapterCount[family]);
  const spec:CampaignSpec=family==='adventure'?{...base,family,chapters:chs.map(sail)}:
    family==='defense'?{...base,family,chapters:chs.map(grid)}:{...base,family,chapters:chs.map(archive)};
  if(spec.chapters.some((c,i)=>!!c.fork!==Array.from<number>(forkAt[family]).includes(i))||
    new Set(spec.chapters.map(c=>c.name)).size!==spec.chapters.length)bad('story.flow');
  if(spec.family==='mystery'&&spec.chapters.some((c,i)=>c.instrument!==archiveOps[i]))bad('case.order');
  return spec;
}
