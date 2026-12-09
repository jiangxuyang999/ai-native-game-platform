import { rogueArena } from '../../../../../packages/runtime/src/rogue/spec.ts';
import type { RogueSpec } from '../../../../../packages/runtime/src/rogue/spec.ts';
import { rogueDashTicks, rogueMaxHp, rogueSurgeTicks } from '../../../../../packages/runtime/src/rogue/engine.ts';
import type { Enemy, RogueState } from '../../../../../packages/runtime/src/rogue/engine.ts';
import { artCell } from '../art/sheets.ts';
import type { RogueArt } from '../art/sheets.ts';

const { w,h }=rogueArena;
const colors={yard:['#181c26','#262b38','#e08a46'],glass:['#18222e','#263445','#7ec6e8'],lunar:['#1a1e2e','#2b314a','#8da9dd']};
const armor={drone:'#d96b5c',lancer:'#ff9e57',spitter:'#c585e8',shield:'#e86882',overseer:'#ff546c'};
const unitTile={drone:4,lancer:5,spitter:6,shield:7,overseer:8};
const accents={aurora:'#7ad4ff',moss:'#f4b362',ember:'#ff9c54',indigo:'#9cc2ff'};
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
const TAU=Math.PI*2;
function stroke(g:CanvasRenderingContext2D,x:number,y:number,a:number,b:number,color:string,width:number){
  g.lineWidth=width;g.strokeStyle=color;g.beginPath();g.moveTo(x,y);g.lineTo(a,b);g.stroke();
}
function tag(g:CanvasRenderingContext2D,word:string,x:number,y:number,ink:string,size:number){
  g.font=`800 ${size}px system-ui,sans-serif`;g.textAlign='center';g.textBaseline='middle';g.lineWidth=3.5;g.lineJoin='round';g.strokeStyle='#191d24';g.strokeText(word,x,y);g.fillStyle=ink;g.fillText(word,x,y);
}
function incoming(g:CanvasRenderingContext2D,e:Enemy,s:RogueState){
  const remaining=e.born-s.tick,core=e.kind==='overseer',r=e.r+5+remaining*.52;
  g.lineWidth=core?3:2;ring(g,e.x,e.y,r,'#df774321','#ffab77b5');g.setLineDash([4,5]);ring(g,e.x,e.y,e.r+2,undefined,'#ffcd96');g.setLineDash([]);
  for(let i=0;i<4;i++){const angle=i*Math.PI/2,dx=Math.cos(angle),dy=Math.sin(angle);stroke(g,e.x+dx*(r+5),e.y+dy*(r+5),e.x+dx*(r-4),e.y+dy*(r-4),'#ffd29e',2.5);}
  tag(g,core?'▼':'!',e.x,e.y,'#ffc988',core?26:17);
}
function telegraph(g:CanvasRenderingContext2D,e:Enemy,s:RogueState){
  if(e.wind<=s.tick||e.born>s.tick)return;
  const lance=e.kind==='lancer',boss=e.kind==='overseer',angle=Math.atan2(e.ay,e.ax);
  // The lock is a snapshot, not a line that tracks the player. Show every live boss barrel, not just its centre.
  const angles=boss?(e.hp<e.maxHp*.48?[-.54,-.27,0,.27,.54]:[-.24,0,.24]):[0],hot=e.wind-s.tick<=7,range=lance?155:Math.hypot(w,h);
  g.save();g.lineCap='butt';for(const offset of angles){const a=angle+offset,xx=e.x+Math.cos(a)*range,yy=e.y+Math.sin(a)*range;
    stroke(g,e.x,e.y,xx,yy,lance?'#f487422a':'#cc49642c',lance?18:boss?12:8);
    g.setLineDash([hot?12:7,6]);stroke(g,e.x,e.y,xx,yy,hot?'#ffcf98e0':lance?'#ffad7ef0':'#ffa2add9',hot?2.8:1.8);g.setLineDash([]);
  }g.restore();g.lineWidth=2;ring(g,e.x,e.y,e.r+6,undefined,'#ffbe91');
}
function foe(g:CanvasRenderingContext2D,e:Enemy,s:RogueState,art:RogueArt){
  if(e.born>s.tick){incoming(g,e,s);return;}
  const r=e.r,core=e.kind==='overseer',hot=e.flash>s.tick,angle=e.wind>0?Math.atan2(e.ay,e.ax):Math.atan2(s.player.y-e.y,s.player.x-e.x);
  g.save();g.translate(e.x,e.y);g.fillStyle='#09131ac4';g.beginPath();g.ellipse(0,r*.38,r*1.18,r*.72,0,0,TAU);g.fill();g.rotate(angle+Math.PI/2);
  if(core){g.lineWidth=2.5;g.setLineDash([12,6]);ring(g,0,0,r+6,'#d8634c24',e.hp<e.maxHp*.48?'#ff926f':'#d58076');g.setLineDash([]);}
  artCell(g,art.units,unitTile[e.kind],0,0,Math.max(36,r*2.7));if(hot){g.lineWidth=2;ring(g,0,0,r+1,undefined,'#ffedd8bf');}g.restore();
  if(!core&&e.hp<e.maxHp){g.fillStyle='#10131b';g.fillRect(e.x-r,e.y-r-8,r*2,4);g.fillStyle=hot?'#fff0cd':armor[e.kind];g.fillRect(e.x-r,e.y-r-8,r*2*e.hp/e.maxHp,3);}
}
export function roguePainter(g:CanvasRenderingContext2D,spec:RogueSpec,art:RogueArt,bitmap?:ImageBitmap){
  const bg=art.deck??floor(spec),accent=accents[spec.style],motion=window.matchMedia('(prefers-reduced-motion: reduce)');
  let previous:{x:number;y:number;wave:number}|undefined;
  return (s:RogueState,stick?:{x:number;y:number;dx:number;dy:number})=>{
    g.save();
    const hurtFx=s.fx.find(f=>f.kind==='hit'&&f.label<0), blastFx=s.fx.find(f=>f.kind==='blast'&&f.age>f.max*.55);
    if(!motion.matches&&(hurtFx||blastFx)){
      const amp=hurtFx?3.5*(hurtFx.age/hurtFx.max):1.8;
      g.translate(Math.sin(s.tick*1.9)*amp,Math.cos(s.tick*2.7)*amp);
    }
    g.drawImage(bg,0,0,w,h);if(art.deck){g.fillStyle='#0e131e38';g.fillRect(0,0,w,h);}
    for(const e of s.foes)telegraph(g,e,s);
    for(const drop of s.scrap){const {x,y}=drop,big=drop.value>2,beat=motion.matches?0:Math.sin(s.tick*.12+x*.03),r=big?14:10;
      g.save();g.translate(x,y);g.lineWidth=1.8;ring(g,0,3,r+beat*1.5,'#ffba4d38','#ffd178b5');g.translate(0,-3+beat*2);g.rotate(Math.PI/4);
      g.fillStyle='#4a3418';g.strokeStyle='#ffda82';g.fillRect(-r*.5,-r*.5,r,r);g.strokeRect(-r*.5,-r*.5,r,r);g.rotate(-Math.PI/4);artCell(g,art.units,9,0,0,big?24:19);g.restore();
    }
    for(const e of s.foes)foe(g,e,s,art);
    for(const p of s.shots){const tail=p.hostile?'#ff4f79dd':p.blast?'#ffa94de0':'#7be4ffd0';
      stroke(g,p.x-p.vx*.048,p.y-p.vy*.048,p.x,p.y,tail,p.r*.95);
      if(p.hostile){g.lineWidth=1.8;ring(g,p.x,p.y,p.r+1.6,'#9e2b49','#ffc7cc');}
      else{g.lineWidth=1.2;ring(g,p.x,p.y,p.r+1.1,undefined,p.blast?'#ffd27a88':'#8ce6ff88');}
      ring(g,p.x,p.y,p.r*.65,p.hostile?'#ffe3dc':p.blast?'#ffe29c':'#ebfbff');
    }
    for(const v of s.fx){const fade=v.age/v.max,u=1-fade;g.globalAlpha=fade;
      if(v.kind==='arc'){g.strokeStyle='#b9a4ff';g.lineWidth=2.2+4*fade;g.beginPath();g.moveTo(v.x,v.y);g.lineTo(.6*v.x+.4*v.x2+(v.x-v.x2)*.05,.6*v.y+.4*v.y2+8);g.lineTo(v.x2,v.y2);g.stroke();
        g.strokeStyle='#f2ebff';g.lineWidth=1.2;g.stroke();}
      else if(v.kind==='dash')ring(g,v.x,v.y,10+fade*5,'#7fd8ff85','#bfefff99');
      else if(v.kind==='hit'&&v.label>0){
        ring(g,v.x,v.y,5+u*13,undefined,'#ffd58a99');
        for(let i=0;i<6;i++){const a=i*Math.PI/3+.35,near=5+u*7,far=near+8*fade;stroke(g,v.x+Math.cos(a)*near,v.y+Math.sin(a)*near,v.x+Math.cos(a)*far,v.y+Math.sin(a)*far,'#ffe4a8',2.6);}
      }
      else if(v.kind==='blast'||v.kind==='swing'){const blast=v.kind==='blast';g.lineWidth=blast?6*fade:3.5;ring(g,v.x,v.y,v.label*(.72+.28*u),blast?'#ff9d4238':undefined,blast?'#ffbe6b':'#8de6ff');
        if(blast){g.lineWidth=2;ring(g,v.x,v.y,v.label*(.48+.42*u),undefined,'#fff0ccaa');}}
      else if(v.kind==='scrap'){stroke(g,v.x,v.y,v.x2,v.y2,'#ffd87a',2.2);g.lineWidth=2.2;ring(g,v.x2,v.y2,12+u*14,undefined,'#ffe08c');}
    }g.globalAlpha=1;
    const {x,y}=s.player,walking=previous?.wave===s.wave&&(previous.x!==x||previous.y!==y),angle=Math.atan2(s.facing.y,s.facing.x),dashing=s.tick<s.dashEnd;
    g.save();g.translate(x,y);g.fillStyle='#09111ce3';g.beginPath();g.ellipse(1,7,18,13,0,0,TAU);g.fill();
    const light=rogueSurgeTicks(s)>0?'#ffda93':accent;
    g.lineWidth=2.1;ring(g,0,2,19,undefined,light+'ad');if(s.tick<s.protectedUntil)ring(g,0,1,23,'#a6f7d224','#acffda');
    g.save();g.rotate(angle);g.fillStyle=light;g.beginPath();g.moveTo(26,0);g.lineTo(19,-4);g.lineTo(19,4);g.closePath();g.fill();g.restore();
    if(bitmap){const f=36/Math.max(bitmap.width,bitmap.height);g.drawImage(bitmap,-bitmap.width*f/2,-bitmap.height*f/2,bitmap.width*f,bitmap.height*f);}
    else{g.save();if(s.facing.x<0)g.scale(-1,1);const stride=[0,1,0,3] as const;artCell(g,art.units,dashing?2:walking?stride[Math.floor(s.tick/4)%4]!:0,0,-6,52);g.restore();}
    if(s.dashReady>s.tick){const charge=1-(s.dashReady-s.tick)/rogueDashTicks(s);g.strokeStyle='#a4c9f1';g.lineWidth=2.5;g.beginPath();g.arc(0,2,24,-Math.PI/2,-Math.PI/2+TAU*charge);g.stroke();}
    if(s.hp<rogueMaxHp(s)){g.fillStyle='#101b24';g.fillRect(-14,23,28,4);g.fillStyle=s.hp<rogueMaxHp(s)*.3?'#ff967b':'#9fe5bd';g.fillRect(-14,23,28*s.hp/rogueMaxHp(s),3);}g.restore();previous={x,y,wave:s.wave};
    // These numbers and the edge warning exist only as long as the actual engine effect does.
    for(const v of s.fx){if(v.kind!=='hit'&&v.kind!=='scrap')continue;const own=v.kind==='scrap'||v.label<0;if(!own&&v.label<17)continue;
      const fade=v.age/v.max;g.globalAlpha=Math.min(1,fade*2);tag(g,v.kind==='scrap'?`◆ +${v.label}`:`${v.label}`,v.x+(v.kind==='scrap'?18:1),v.y-24-(1-fade)*25,v.kind==='scrap'?'#ffdb89':v.label<0?'#ff9499':'#ffeecc',own?18:13);
    }g.globalAlpha=1;
    const hurt=s.fx.find(f=>f.kind==='hit'&&f.label<0);if(hurt){g.strokeStyle='#ed856c';g.globalAlpha=.6*hurt.age/hurt.max;g.lineWidth=5;g.strokeRect(3,3,w-6,h-6);g.globalAlpha=1;}
    if(stick){g.lineWidth=2;ring(g,stick.x,stick.y,38,'#21333d80','#d3f4e88f');ring(g,stick.x+stick.dx*26,stick.y+stick.dy*26,12,'#baeadaac');}
    g.restore();
  };
}
