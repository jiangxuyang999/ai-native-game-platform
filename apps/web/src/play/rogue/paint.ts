import { rogueArena } from '../../../../../packages/runtime/src/rogue/spec.ts';
import type { RogueSpec } from '../../../../../packages/runtime/src/rogue/spec.ts';
import type { Enemy, RogueState } from '../../../../../packages/runtime/src/rogue/engine.ts';
import { artCell } from '../art/sheets.ts';
import type { RogueArt } from '../art/sheets.ts';

const { w,h }=rogueArena;
const colors={yard:['#161f2b','#23303a','#bb864f'],glass:['#172824','#273930','#9dae6b'],lunar:['#202537','#313751','#8da9dd']};
const armor={drone:'#cd6c63',lancer:'#f8a467',spitter:'#bc89d3',shield:'#dd7189',overseer:'#ef657a'};
const unitTile={drone:4,lancer:5,spitter:6,shield:7,overseer:8};
const accents={aurora:'#8bc7ff',moss:'#a6e3a5',ember:'#f6ba7b',indigo:'#97e8cc'};
function seedDice(seed:number) { let state=seed; return () => ((state=(Math.imul(state,1664525)+1013904223)>>>0)/4294967296); }
function ring(c:CanvasRenderingContext2D,x:number,y:number,r:number,fill?:string,line?:string) {
  c.beginPath(); c.arc(x,y,r,0,Math.PI*2);
  if(fill){c.fillStyle=fill;c.fill();} if(line){c.strokeStyle=line;c.stroke();}
}
function floor(spec:RogueSpec) {
  const surface=document.createElement('canvas'); surface.width=w;surface.height=h;const g=surface.getContext('2d')!;
  const [base,tile,edge]=colors[spec.field] as [string,string,string],rand=seedDice(spec.seed);
  g.fillStyle='#0d141b';g.fillRect(0,0,w,h);
  g.fillStyle=base;g.fillRect(16,14,w-32,h-28);
  for(let y=25;y<h-24;y+=46)for(let x=27;x<w-25;x+=56){
    g.globalAlpha=0.18+rand()*0.35;g.fillStyle=tile;g.fillRect(x,y,54,44);g.fillStyle='#080f13';g.fillRect(x+5,y+5,2,2);g.fillRect(x+48,y+38,2,2);
    g.globalAlpha=0.19;g.fillStyle='#6a7c80';g.fillRect(x+1,y+1,50,1);
  }
  g.globalAlpha=1;
  for(let i=0;i<1200;i++) {
    const x=22+rand()*(w-44),y=25+rand()*(h-50);g.fillStyle=i%2?'#c1bac011':'#03070b39';g.fillRect(x,y,1+rand()*4,1);
  }
  g.save();g.translate(w/2,h/2);
  g.strokeStyle=edge+'55';g.lineWidth=3;g.setLineDash([23,19]);g.strokeRect(-340,-173,680,346);g.setLineDash([]);
  g.lineWidth=2;ring(g,0,0,115,undefined,edge+'35');ring(g,0,0,106,undefined,'#c0cfd324');
  g.strokeStyle='#c0cfd31a';g.setLineDash([6,15]);g.beginPath();g.moveTo(-433,0);g.lineTo(433,0);g.moveTo(0,-225);g.lineTo(0,225);g.stroke();g.setLineDash([]);
  g.fillStyle=edge+'44';g.font='bold 46px system-ui';g.textAlign='center';g.fillText(spec.field==='glass'?'BIO 07':spec.field==='lunar'?'LUNA 03':'SALVAGE 09',0,16);
  g.restore();
  for(const [x,y] of [[28,23],[w-30,23],[28,h-25],[w-30,h-25]]) {
    g.fillStyle=edge+'bb';g.fillRect(x!-8,y!-3,16,6);g.fillStyle='#f1d9a38a';g.fillRect(x!-5,y!-1,10,2);
  }
  const vignette=g.createRadialGradient(w/2,h/2,160,w/2,h/2,w*0.61);vignette.addColorStop(0,'#06111b00');vignette.addColorStop(1,'#07101b90');
  g.fillStyle=vignette;g.fillRect(0,0,w,h);g.strokeStyle=edge+'75';g.strokeRect(17.5,15.5,w-35,h-31);
  return surface;
}
function foe(g:CanvasRenderingContext2D,e:Enemy,s:RogueState,art:RogueArt) {
  const incoming=e.born-s.tick;
  if(incoming>0){g.lineWidth=2;ring(g,e.x,e.y,e.r+5+incoming*0.58,'#da6b6b19','#eb7779ad');ring(g,e.x,e.y,3,'#f4a68d');return;}
  if(e.wind) {
    g.save();g.setLineDash([8,6]);g.lineWidth=e.kind==='overseer'?5:2;g.strokeStyle=e.kind==='lancer'?'#ffa66fac':'#fb7d8bb4';
    g.beginPath();g.moveTo(e.x,e.y);const range=e.kind==='lancer'?157:345;g.lineTo(e.x+e.ax*range,e.y+e.ay*range);g.stroke(); g.restore();
    g.lineWidth=2;ring(g,e.x,e.y,e.r+7,undefined,'#ffb791');
  }
  g.save();g.translate(e.x,e.y);
  const r=e.r,c=e.flash>s.tick?'#fcecd3':armor[e.kind],angle=Math.atan2(s.player.y-e.y,s.player.x-e.x);
  g.fillStyle='#0b1119c2';g.beginPath();g.ellipse(1,r*0.38,r*1.18,r*.72,0,0,Math.PI*2);g.fill();
  g.rotate(angle+Math.PI/2);
  if(e.kind==='overseer'){
    g.lineWidth=2;ring(g,0,0,r+4,'#cd604c45','#ed906581');
  }
  artCell(g,art.units,unitTile[e.kind],0,0,Math.max(35,r*2.6));
  if(e.flash>s.tick){g.lineWidth=2;ring(g,0,0,r+2,undefined,'#fff3dcaf');}
  g.restore();
  if(e.kind!=='overseer'&&e.hp<e.maxHp) {
    g.fillStyle='#050e18';g.fillRect(e.x-r,e.y-r-8,r*2,3);g.fillStyle=c;g.fillRect(e.x-r,e.y-r-8,r*2*e.hp/e.maxHp,3);
  }
}

export function roguePainter(g:CanvasRenderingContext2D,spec:RogueSpec,art:RogueArt,bitmap?:ImageBitmap) {
  const bg=art.deck??floor(spec),accent=accents[spec.style];
  let previous: {x:number;y:number}|undefined;
  return (s:RogueState, stick?:{x:number;y:number;dx:number;dy:number})=>{
    g.drawImage(bg,0,0,w,h);
    for(const drop of s.scrap){
      const {x,y}=drop;artCell(g,art.units,9,x,y,drop.value>2?20:13);
    }
    for(const e of s.foes)foe(g,e,s,art);
    for(const p of s.shots){
      g.strokeStyle=p.hostile?'#fc749aac':p.blast?'#ffc184c6':'#aaffdac0';g.lineWidth=p.r*0.7;
      g.beginPath();g.moveTo(p.x-p.vx*0.038,p.y-p.vy*0.038);g.lineTo(p.x,p.y);g.stroke();
      ring(g,p.x,p.y,p.r*.63,p.hostile?'#ffa0a8':p.blast?'#ffce7e':'#d6ffde');
    }
    for(const v of s.fx){
      const fade=v.age/v.max;g.globalAlpha=fade;
      if(v.kind==='arc'){
        g.strokeStyle='#bcacff';g.lineWidth=2+3*fade;g.beginPath();g.moveTo(v.x,v.y);
        g.lineTo(0.6*v.x+0.4*v.x2+(v.x-v.x2)*0.06,0.6*v.y+0.4*v.y2+9);g.lineTo(v.x2,v.y2);g.stroke();
      }else if(v.kind==='dash')ring(g,v.x,v.y,11,'#86d7be64');
      else if(v.kind==='scrap'||v.kind==='hit'){
        g.fillStyle=v.kind==='scrap'?'#ffd488':v.label>0?'#fff0dd':'#ffa4ae';g.font='700 13px system-ui';g.textAlign='center';
        if(v.label<0||v.kind==='scrap'||v.label>=17)g.fillText(`${v.kind==='scrap'?'+':''}${v.label}`,v.x+3,v.y-18-38*(1-fade));
      }else{
        const blast=v.kind==='blast';g.lineWidth=blast?6*fade:4;ring(g,v.x,v.y,v.label*(0.76+0.24*(1-fade)),blast?'#f4bd7b24':undefined,blast?'#f8c287':'#b7edda');
      }
    }
    g.globalAlpha=1;
    const {x,y}=s.player;
    g.save();g.translate(x,y);
    g.lineWidth=2;if(s.tick<s.protectedUntil)ring(g,0,0,21,'#acf9d324','#b6ffe1bd');
    g.fillStyle='#090e17ed';g.beginPath();g.ellipse(0,7,17,13,0,0,Math.PI*2);g.fill();
    const facing=Math.atan2(s.facing.y,s.facing.x);
    g.lineWidth=1.5;ring(g,0,2,18,undefined,accent+'9c');
    g.fillStyle=accent;g.beginPath();g.ellipse(Math.cos(facing)*20,2+Math.sin(facing)*20,2.5,2.5,0,0,Math.PI*2);g.fill();
    if(bitmap){
      const factor=34/Math.max(bitmap.width,bitmap.height), bw=bitmap.width*factor,bh=bitmap.height*factor;
      g.drawImage(bitmap,-bw/2,-bh/2,bw,bh);
    }else{
      const dashing=s.tick<s.dashEnd, walking=Boolean(previous&&(previous.x!==x||previous.y!==y));
      const stride=[0,1,0,3] as const;
      const pose=dashing?2:walking?stride[Math.floor(s.tick/4)%stride.length]!:0;
      // Visible suit is three-quarter art. Keep the visor upright, mirror the
      // walk when moving left, and retain the aim ring for all eight headings.
      if(s.facing.x<0)g.scale(-1,1);
      artCell(g,art.units,pose,0,-6,52);
    }
    g.restore();
    previous={x,y};
    if(stick){g.lineWidth=1;ring(g,stick.x,stick.y,42,'#463f4c63','#d6f4eb67');ring(g,stick.x+stick.dx*28,stick.y+stick.dy*28,13,'#b4e8da99');}
  };
}
