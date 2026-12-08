import { isRogue } from '../../../../packages/runtime/src/rogue/spec.ts';
import type { RogueSpec } from '../../../../packages/runtime/src/rogue/spec.ts';
import { crc32, deflateSync } from 'node:zlib';
import { isDefense, isMystery, isStage } from '../../../../packages/runtime/src/stage/spec.ts';
import type { AdventureSpec, DefenseSpec, MysterySpec, PlaySpec } from '../../../../packages/runtime/src/stage/spec.ts';
import { styleColors } from './stage.ts';
import { isCampaign } from '../../../../packages/runtime/src/campaign/spec.ts';
import type { CampaignSpec } from '../../../../packages/runtime/src/campaign/spec.ts';

function chunk(tag: string, body: Buffer): Buffer {
  const bytes = Buffer.alloc(body.length + 12);
  bytes.writeUInt32BE(body.length);
  bytes.write(tag, 4, 'ascii');
  body.copy(bytes, 8);
  bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4);
  return bytes;
}

// Trusted, deterministic illustration of the validated rules, not model pixels
// or a reused curated cover. Neither this renderer nor the port reads asset URLs.
export function renderGenerationCover(spec: PlaySpec): Uint8Array {
  if (isRogue(spec)) return rogueCover(spec);
  if (isCampaign(spec)) return campaignCover(spec);
  if (isStage(spec)) return isDefense(spec)?defenseCover(spec):isMystery(spec)?mysteryCover(spec):stageCover(spec);
  const w = 320, h = 180, stride = w * 3 + 1;
  const pixels = Buffer.alloc(stride * h);
  const { win } = spec;
  const collect = win.when === 'scoreAtLeast';
  const stars = collect ? Math.min(win.value, 11) : 0;
  const hazard = spec.entities.some(e => e.kind === 'hazard');
  function put(x: number, y: number, r: number, g: number, b: number) {
    if (x < 0 || x >= w || y < 0 || y >= h) return;
    const i = y * stride + 1 + x * 3;
    pixels[i] = r; pixels[i + 1] = g; pixels[i + 2] = b;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const halo = Math.max(0, 1 - Math.hypot((x - 162) / 162, (y - 97) / 120));
    put(x, y, 8 + halo * (collect ? 10 : 64), 13 + halo * (collect ? 51 : 26), 33 + halo * 65);
  }
  let state = spec.durationSec * 1117 + (collect ? win.value * 1259 : 4099);
  const next = (max: number) => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) >>> 8) % max;
  for (let i = 0; i < 130; i++) {
    const x = next(w), y = next(h), glow = 64 + next(110);
    put(x, y, glow * 0.75, glow, 210);
  }
  for (let i = 0; i < stars; i++) {
    const x = 30 + i * (260 / Math.max(1, stars - 1));
    const cx = Math.round(x), cy = 68 - Math.round(31 * Math.sin(x / w * Math.PI));
    for (let dy = -8; dy <= 8; dy++) for (let dx = -8; dx <= 8; dx++) {
      if (Math.abs(dx) + Math.abs(dy) <= 8 && (Math.abs(dx) < 3 || Math.abs(dy) < 3)) {
        put(cx + dx, cy + dy, 255, 218, 101);
      }
    }
  }
  if (hazard) for (const [x, y] of [[49, 117], [104, 69], [226, 84], [267, 123]] as const) {
    for (let dy = -13; dy <= 13; dy++) for (let dx = -13; dx <= 13; dx++) {
      if (Math.abs(dx + dy * 0.6) + Math.abs(dy) * 0.72 < 12) {
        put(x + dx, y + dy, 185 - dy * 4, 83 - dy * 2, 101);
      }
    }
  }
  for (let dy = -23; dy <= 18; dy++) for (let dx = -27; dx <= 27; dx++) {
    if (Math.abs(dx) <= Math.min(27, (dy + 23) * 0.72) && (dy <= 10 || Math.abs(dx) > 12)) {
      const lit = dx <= 0;
      put(160 + dx, 114 + dy, lit ? 198 : 91, lit ? 244 : 178, lit ? 255 : 236);
    }
  }
  for (let y = 128; y < 163; y++) for (let x = -4; x <= 4; x++) {
    if (Math.abs(x) <= (163 - y) / 7) put(160 + x, y, 255, 203 - (y - 128) * 2, 124);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(w); header.writeUInt32BE(h, 4); header[8] = 8; header[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}

function stageCover(spec:AdventureSpec):Uint8Array {
  const w=400,h=224,stride=1+3*w,pixels=Buffer.alloc(stride*h);
  const colors=styleColors[spec.style].map(c=>[1,3,5].map(i=>Number.parseInt(c.slice(i,i+2),16)));
  const board=spec.rooms[0]!, cell=22, ox=24, oy=4;
  for (let y=0;y<h;y++) for (let x=0;x<w;x++) {
    const dx=x-ox,dy=y-oy+(x-200)*.075,mx=Math.floor(dx/cell),my=Math.floor(dy/cell);
    const t=board.terrain[my]?.[mx], tx=(dx+cell*64)%cell, ty=(dy+cell*64)%cell;
    const point=(p:{x:number;y:number},r:number)=>Math.hypot(dx-(p.x+.5)*cell,dy-(p.y+.44)*cell)<r;
    const gate=point(board.exit,11), hero=point(board.start,6), guide=point(board.guide,5);
    const tile=(x*19+y*61+spec.seed) >>> 0;
    const v=t ? (t==='#'?(ty>15?.18:.46) : t==='~'?.16+Math.sin(x*.12+y*.23)*.1 : (t==='='?.78:.36)+((mx+my)%2)*.09) : -.06;
    const edge=v>0 && (tx<1||ty<1) ? .12 : 0;
    const focus= Math.max(0,1-Math.hypot((x-w/2)/w*2,(y-h/2)/h*2));
    for(let k=0;k<3;k++) {
      const [base,surface,bright,amber]=colors.map(c=>c[k]!) as [number,number,number,number];
      const pc = gate ? amber : hero ? bright : guide ? 130+(k===0?65:0) : base+(surface-base)*(v+.23)+focus*22-edge*18+((tile>>>1)%13-6)*.6;
      pixels[y*stride+1+x*3+k]=Math.max(0,Math.min(255,pc));
    }
  }
  const header=Buffer.alloc(13);header.writeUInt32BE(w);header.writeUInt32BE(h,4);header[8]=8;header[9]=2;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))]);
}

function defenseCover(spec:DefenseSpec):Uint8Array {
  const w=400,h=224,stride=1+3*w,pixels=Buffer.alloc(stride*h),room=spec.rooms[0]!;
  const rows=room.laneRows.map(v=>29+v*18),hubX=202;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const dx=x-hubX,dy=y-(rows[0]!+rows[1]!)/2;
    const lane:0|1=Math.abs(y-rows[0]!)<Math.abs(y-rows[1]!)?0:1;
    const d=Math.abs(y-rows[lane]!),rx=(x-42)/21;
    const grid=x%18===0||y%18===0,plate=x>28&&x<374&&d<13, rail=plate&&Math.abs(d-7)<1.1;
    const sockets=room.bays[lane].some(q=>Math.hypot((rx-q)*21,y-rows[lane]!+(lane===0?18:-18))<8);
    const hub=Math.abs(dx)+Math.abs(dy)<18, wire=Math.abs(dx)<1.5&&y>=rows[0]!&&y<=rows[1]!;
    const target=x>334&&x<370&&d<19,strict=room.protect[lane]===1;
    const tint=lane===0?[111,228,197]:[250,185,108],strobe=spec.seed%13;
    const halo=Math.max(0,1-Math.hypot(dx/215,dy/120));
    const shades=hub||target&&strict||rail ? tint : sockets ? [168,215,207] : wire ? [84,138,139]
      : target ? [67,90,93] : plate ? [39+(x%18<3?11:0),58+(x%18<3?17:0),63+(x%18<3?14:0)]
      : [10+halo*16+strobe*.25+(grid?5:0),19+halo*27+(grid?8:0),28+halo*29+(grid?8:0)];
    for(let k=0;k<3;k++)pixels[y*stride+1+x*3+k]=shades[k]!;
  }
  const header=Buffer.alloc(13);header.writeUInt32BE(w);header.writeUInt32BE(h,4);header[8]=8;header[9]=2;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))]);
}

function mysteryCover(spec:MysterySpec):Uint8Array {
  const w=400,h=224,stride=1+w*3,pixels=Buffer.alloc(stride*h),r=spec.rooms[0]!;
  const angle=r.clockDelta*Math.PI/12,dir=[Math.sin(angle),-Math.cos(angle)] as const;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++) {
    const dx=x-116,dy=y-108,radius=Math.hypot(dx,dy),line=dx*dir[1]-dy*dir[0],length=dx*dir[0]+dy*dir[1];
    const p=x+(y-112)*.08, paper=p>200&&p<366&&y>58&&y<177;
    const dots=(x*17+y*31+spec.seed)%7;
    const edge=radius<76&&radius>67,mark=radius<63&&radius>57&&Math.floor((Math.atan2(dx,-dy)+Math.PI)*38)%19<3;
    const token=Math.hypot(x-316,y-131)<17;
    const halo=Math.max(0,1-Math.hypot((x-175)/212,(y-100)/154));
    const shades=radius<8?[112,101,87]:radius<66&&Math.abs(line)<2.1&&length>=2&&length<53?[162,71,77]
      : mark?[110,94,80]:edge?[181+dots,145+dots,103+dots]:radius<67?[233+dots,216+dots,179+dots]:paper&&token?[167,76,89]
      : paper?(y%19===0&&x>219&&x<338?[154,130,110]:[223+dots,200+dots,170+dots])
      : [19+halo*28+dots*.45,29+halo*27+dots*.47,40+halo*31+dots*.52];
    for(let k=0;k<3;k++) pixels[y*stride+1+x*3+k]=shades[k]!;
  }
  const header=Buffer.alloc(13);header.writeUInt32BE(w);header.writeUInt32BE(h,4);header[8]=8;header[9]=2;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))]);
}

function campaignCover(spec:CampaignSpec) {
  const w=384,h=192,stride=w*3+1,pixels=Buffer.alloc(stride*h);
  const [,water,accent,bright]=styleColors[spec.style];
  const map=spec.family==='adventure'?spec.chapters[0]!.map:undefined;
  const clock=spec.family==='mystery'?spec.chapters[0]!.readings:undefined;
  const tilt=(spec.seed%42)-21;
  function color(hex:string){return [1,3,5].map(i=>Number.parseInt(hex.slice(i,i+2),16));}
  const blue=color(water),glow=color(accent),highlight=color(bright);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=y*stride+1+x*3,haze=Math.max(0,1-Math.hypot((x-270)/282,(y-93)/148)),grain=((x*97+y*31+spec.seed)%7)*.7;
    let rgb=[16+haze*19+grain,27+haze*35+grain,41+haze*37+grain];
    if(map){
      const gx=Math.floor((x-113+(y-60)*.18)/11),gy=Math.floor((y-16)/12),tile=map[gy]?.[gx];
      if(tile==='.'||tile==='>')rgb=blue.map((n,k)=>.46*n+(rgb[k]??0)*.64+(x%18===0?9:0));
      else if(tile==='#')rgb=[27+grain,47+grain,52+grain];
      else if(tile)rgb=tile==='+'?[97,153,126]:highlight;
      const beam=Math.abs(y-105-(x-190)*.24);
      if(x>190&&x<343&&beam<4+(x-190)*.17)rgb=rgb.map((n,k)=>n*.66+(glow[k]??0)*.34);
    }else if(clock){
      const rad=Math.hypot(x-187,y-94),angle=Math.atan2(x-187,94-y),hand=(clock[1]!-clock[0]!)*Math.PI/12;
      if(rad<61)rgb=[197+grain,178+grain,144+grain];
      if(rad>61&&rad<68||rad>53&&rad<59&&Math.abs(Math.sin(angle*12))<.2)rgb=[118,138,120];
      if(rad<52&&Math.cos(angle-hand)>.998)rgb=[165,72,67];
      if(x>257&&x<355&&y>68+(x-257)*.1&&y<152+(x-257)*.1)rgb=y%17!==0?[210+grain,189+grain,151+grain]:[139,131,104];
    }else{
      const rail=Math.abs(y-64-tilt*.16)<3||Math.abs(y-136+tilt*.16)<3;
      if(x>42&&x<352&&rail)rgb=glow;
      if([120,182,237,300].some(cx=>Math.hypot(x-cx,y-(cx%2===0?52:60))<8)||[145,213,272,325].some(cx=>Math.abs(x-cx)+Math.abs(y-136)<12))rgb=highlight;
      if(x>189&&x<194&&y>47&&y<150)rgb=[121,101,147];
    }
    if(x>18&&x<102&&y>151&&y<166&&(x-18)%11<7&&Math.floor((x-18)/11)<spec.chapters.length)rgb=glow;
    for(let k=0;k<3;k++)pixels[i+k]=rgb[k]!;
  }
  const header=Buffer.alloc(13);header.writeUInt32BE(w);header.writeUInt32BE(h,4);header[8]=8;header[9]=2;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))]);
}

function rogueCover(spec:RogueSpec) {
  const w=384,h=224,stride=w*3+1,pixels=Buffer.alloc(stride*h);
  const accent=spec.field==='glass'?[99,179,116]:spec.field==='lunar'?[112,153,216]:[235,171,91];
  for(let y=0;y<h;y++) for(let x=0;x<w;x++) {
    const dx=x-196,dy=y-112, halo=Math.max(0,1-Math.hypot(dx/197,dy/126));
    const grid=x%24===0||y%24===0;
    const floor=Math.max(Math.abs(dx)*0.56,Math.abs(dy))+Math.abs(dx)*0.14;
    const ring=Math.abs(floor-90)<2||Math.abs(floor-83)<1;
    let c=[17+halo*20+(grid?6:0),24+halo*23+(grid?8:0),32+halo*23+(grid?9:0)];
    if(ring)c=accent;
    const hero=Math.abs(dx+44)<19&&Math.abs(dy-12)<21;
    if(hero)c=dy>=8&&dy<=15?[195,249,213]:dy<8?[100,179,161]:[44,108,102];
    for(const [ex,ey] of [[257,105],[298,147],[258,159],[221,72],[312,68]]) {
      if(Math.abs(x-ex!)+Math.abs(y-ey!)<14)c=[218,89,90];
    }
    if(x>173&&x<251&&Math.abs(y-(122-(x-173)*0.25))<=2)c=[249,221,146];
    const i=y*stride+1+x*3; for(let k=0;k<3;k++)pixels[i+k]=c[k]!;
  }
  const head=Buffer.alloc(13); head.writeUInt32BE(w);head.writeUInt32BE(h,4);head[8]=8;head[9]=2;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',head),chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))]);
}
