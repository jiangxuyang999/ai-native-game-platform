import { sailHeight, sailWidth } from '../../../../../packages/runtime/src/campaign/spec.ts';
import type { Position, SailChapter, SailSpec, SailTask } from '../../../../../packages/runtime/src/campaign/spec.ts';
import { sailBossDanger } from '../../../../../packages/runtime/src/campaign/sail.ts';
import type { SailState } from '../../../../../packages/runtime/src/campaign/sail.ts';
import { artCell } from '../art/sheets.ts';
import type { Sheet } from '../art/sheets.ts';

const U = 32, W = sailWidth * U, H = sailHeight * U, TAU = Math.PI * 2;
const pixel = (n: number) => (n + .5) * U;
const palette = {
  tide: ['#09172b', '#102944', '#1a2434', '#56728f', '#9ed8f5'], frost: ['#0d1c33', '#19395a', '#263447', '#7b99b8', '#bde8ff'],
  moss: ['#0c1c30', '#16344c', '#202d3d', '#628096', '#9cdcf0'], cinder: ['#171a2d', '#242e48', '#2f2938', '#8d756e', '#ffc28f'],
} as const;
export const stationName: Record<SailTask['op'], string> = { scan:'回声灯', tow:'待援小艇', tune:'测深柱', work:'闸台', take:'电池架', dock:'接收泊位', clear:'潮影' };
export type Bearing = { target?: Position; op?: SailTask['op']; near: boolean; label: string; route: Position[] };
export type Ripple = { kind: 'echo' | 'contact' | 'damage' | 'beam' | 'miss' | 'blocked'; from: Position; at: Position; word?: string; since: number };
type G = CanvasRenderingContext2D;
function line(g:G, x:number, y:number, a:number, b:number, color:string, width=1) {
  g.strokeStyle=color; g.lineWidth=width; g.beginPath(); g.moveTo(x,y); g.lineTo(a,b); g.stroke();
}
function ring(g:G, x:number, y:number, r:number, color:string, fill=false) {
  g.beginPath(); g.arc(x,y,r,0,TAU); if(fill){g.fillStyle=color;g.fill();}else{g.strokeStyle=color;g.stroke();}
}
function polygon(g:G, points:readonly (readonly [number, number])[], color:string) {
  g.fillStyle=color; g.beginPath(); for(const [x,y] of points) g.lineTo(x,y); g.closePath(); g.fill();
}

// Shore outlines are joined across cells: one continuous coast, not a chessboard. The actual chart is unchanged.
function coast(canvas:HTMLCanvasElement, spec:SailSpec, room:SailChapter, backdrop?:ImageBitmap) {
  const tile=canvas.ownerDocument.createElement('canvas');tile.width=W;tile.height=H;
  const g=tile.getContext('2d')!, [deep,sea,rock,ridge,foam]=palette[spec.palette];
  if (backdrop) {
    g.drawImage(backdrop,0,0,W,H);
    const tint=g.createLinearGradient(0,0,W,H);
    tint.addColorStop(0,sea+'44');tint.addColorStop(.55,deep+'26');tint.addColorStop(1,deep+'66');
    g.fillStyle=tint;g.fillRect(0,0,W,H);
  } else {
    const wash=g.createLinearGradient(0,0,W*.7,H);wash.addColorStop(0,sea);wash.addColorStop(.6,deep);wash.addColorStop(1,sea);
    g.fillStyle=wash;g.fillRect(0,0,W,H);
  }
  const solid=(x:number,y:number)=>(room.map[y]?.[x]??'#')==='#';
  // Soft coastal depth shadow beneath reef masses
  g.save();g.fillStyle='#040b1699';
  for(const [y,row] of room.map.entries())for(const [x,cell] of [...row].entries())if(cell==='#'){
    g.beginPath();g.roundRect(x*U-4,y*U-2,U+8,U+8,9);g.fill();
  }
  g.restore();
  // Continuous dark basalt island masses without inner grid lines
  for(const [y,row] of room.map.entries())for(const [x,cell] of [...row].entries())if(cell==='#'){
    const a=x*U,b=y*U;
    g.fillStyle=rock;g.beginPath();g.roundRect(a-2,b-2,U+4,U+4,8);g.fill();
  }
  for(const [y,row] of room.map.entries())for(const [x,cell] of [...row].entries()) {
    const a=x*U,b=y*U,seed=(x*47+y*23+spec.seed)%97;
    if(cell==='#') {
      const gx=a+5+(seed*7)%18,gy=b+6+(seed*11)%16;
      g.strokeStyle=ridge+'66';g.lineWidth=1.3;g.beginPath();g.moveTo(gx,gy);
      g.quadraticCurveTo(gx+5,gy-3,gx+11,gy-1);g.stroke();
      if(seed%3===0){g.fillStyle=foam+'24';ring(g,a+9+(seed%12),b+10+(seed%12),1.4,'',true);}
      for(const [dx,dy,x1,y1,x2,y2] of [[0,-1,a,b,a+U,b],[0,1,a,b+U,a+U,b+U],[-1,0,a,b,a,b+U],[1,0,a+U,b,a+U,b+U]] as const) {
        if(solid(x+dx,y+dy))continue;
        line(g,x1-dx*2,y1-dy*2,x2-dx*2,y2-dy*2,ridge,3.2);
        line(g,x1+dx*2.5,y1+dy*2.5,x2+dx*2.5,y2+dy*2.5,foam+'77',1.6);
        line(g,x1+dx*6+3*(1-Math.abs(dx)),y1+dy*6+3*(1-Math.abs(dy)),x2+dx*6-5*(1-Math.abs(dx)),y2+dy*6-5*(1-Math.abs(dy)),foam+'2a');
      }
    }
  }
  return tile;
}
function animatedWater(g:G,room:SailChapter,now:number,steady:boolean){
  const phase=steady?0:now/480;
  g.save();g.beginPath();
  for(const [y,row] of room.map.entries())for(const [x,cell] of [...row].entries())if(cell!=='#')g.rect(x*U,y*U,U,U);
  g.clip();g.lineCap='round';g.lineJoin='round';
  for(let row=5;row<H;row+=23){
    g.beginPath();
    for(let x=-12;x<=W+12;x+=10){
      const y=row+Math.sin(x*.019+phase+row*.013)*3.1+Math.cos(x*.043-phase*.84+row)*1.2;
      if(x===-12)g.moveTo(x,y);else g.lineTo(x,y);
    }
    g.strokeStyle=row%46===5?'#a4dcd45a':'#75b6bf35';g.lineWidth=row%46===5?1.25:.8;
    g.setLineDash([14,31]);g.lineDashOffset=steady?0:-phase*9+row*.18;g.stroke();
  }
  g.setLineDash([]);
  for(const [y,row] of room.map.entries())for(const [x,cell] of [...row].entries()){
    const xx=pixel(x),yy=pixel(y),seed=(x*7+y*13)%22,tick=steady?0:(now/80+seed)%32;
    if(cell==='~'){
      const swell=steady?0:Math.sin(now/210+x*.7+y*1.1);
      g.save();g.translate(xx,yy);g.rotate(steady?0:Math.sin(now/360+seed)*.22);
      for(let ringIndex=0;ringIndex<2;ringIndex++){
        g.beginPath();g.ellipse(0,0,7+ringIndex*4+swell*1.8,2.5+ringIndex*1.6,0,0,TAU);
        g.strokeStyle=ringIndex?'#b8d9a944':'#e1e9af71';g.lineWidth=ringIndex?1:1.35;g.stroke();
      }
      g.restore();
    }else if(cell==='='){
      for(let lane=-1;lane<=1;lane++){
        const offset=steady?0:((now/55+seed+lane*10)%26)-13;
        const y0=yy+lane*5;
        g.beginPath();g.moveTo(xx-13+offset,y0+1);
        g.bezierCurveTo(xx-7+offset,y0-2,xx+3+offset,y0+3,xx+12+offset,y0-1);
        g.strokeStyle=lane===0?'#d1ece58a':'#a6d9d05c';g.lineWidth=lane===0?1.5:1;g.stroke();
      }
    }else if('^>v<'.includes(cell)){
      const dir='^>v<'.indexOf(cell),[dx,dy]=[[0,-1],[1,0],[0,1],[-1,0]][dir]!;
      g.save();g.translate(xx,yy);g.rotate(dir*Math.PI/2);g.strokeStyle='#d5f4e5';g.lineWidth=1.6;
      for(let lane=-1;lane<=1;lane++){
        const travel=steady?lane*9:((now/48+seed+lane*11)%30)-15;
        const opacity=.35+.35*Math.sin((travel+16)/32*Math.PI);g.globalAlpha=opacity;
        g.beginPath();g.moveTo(lane*6-3,travel-2);g.lineTo(lane*6,travel+2);g.lineTo(lane*6+3,travel-2);g.stroke();
      }
      g.restore();
    }
  }
  g.restore();
}
function reefFoam(g:G,room:SailChapter,now:number,steady:boolean,color:string){
  const solid=(x:number,y:number)=>(room.map[y]?.[x]??'#')==='#';
  g.save();g.lineCap='round';
  for(const [y,row] of room.map.entries())for(const [x,cell] of [...row].entries())if(cell==='#'){
    const a=x*U,b=y*U,seed=(x*11+y*17)%U;
    for(const [dx,dy,x1,y1,x2,y2] of [[0,-1,a,b,a+U,b],[0,1,a,b+U,a+U,b+U],[-1,0,a,b,a,b+U],[1,0,a+U,b,a+U,b+U]] as const){
      if(solid(x+dx,y+dy))continue;
      const slide=steady?seed:(now/72+seed)%U,t=slide/U,cx=x1+(x2-x1)*t,cy=y1+(y2-y1)*t;
      g.globalAlpha=.32+.24*Math.sin(t*Math.PI);g.strokeStyle=color;g.lineWidth=2.2;
      if(y1===y2)line(g,cx-4,cy,cx+4,cy,color,2.2);else line(g,cx,cy-4,cx,cy+4,color,2.2);
    }
  }
  g.restore();
}
function skiff(g:G,x:number,y:number,tow:boolean,art?:Sheet,bitmap?:ImageBitmap){
  g.save();g.translate(x,y);
  if(art&&(tow||!bitmap))artCell(g,art,tow?1:0,0,0,tow?34:39);
  else {
    polygon(g,[[0,-15],[10,1],[9,12],[-9,12],[-10,1]],tow?'#bf977c':'#9eecdf');
    polygon(g,[[0,-10],[6,-2],[6,8],[-6,8],[-6,-2]],tow?'#76584b':'#276377');
    if(bitmap&&!tow){const scale=22/Math.max(bitmap.width,bitmap.height);g.drawImage(bitmap,-bitmap.width*scale/2,-bitmap.height*scale/2,bitmap.width*scale,bitmap.height*scale);}
  }g.restore();
}
function station(g:G,op:SailTask['op'],on:boolean,done:boolean,tone:string,art?:Sheet) {
  g.fillStyle='#051c28a6';g.beginPath();g.ellipse(1,8,14,5,0,0,TAU);g.fill();
  switch(op){
    case 'tow': skiff(g,0,-2,true,art);break;
    case 'dock':
      for(const xx of [-13,12]){g.fillStyle='#a28d70';g.fillRect(xx-2,-12,4,23);for(const yy of [-11,9])ring(g,xx,yy,2.8,tone,true);}
      g.setLineDash([4,4]);g.lineWidth=1.5;ring(g,0,0,10,tone);g.setLineDash([]);break;
    case 'take':g.fillStyle='#a85749';g.fillRect(-8,-7,16,16);g.fillStyle=tone;g.fillRect(-3,-10,6,3);line(g,-5,0,5,0,tone,2);break;
    case 'work':g.fillStyle='#718f89';g.fillRect(-9,3,18,6);line(g,0,3,done?6:-5,-7,tone,4);ring(g,done?6:-5,-8,3,tone,true);break;
    case 'tune':g.fillStyle='#9da99a';g.fillRect(-3,-13,6,22);for(let i=0;i<5;i++)line(g,1,-11+i*4,i%2?6:9,-11+i*4,tone,2);break;
    default:
      polygon(g,[[-9,7],[-4,3],[4,3],[9,7],[5,10],[-5,10]],'#658881');polygon(g,[[-4,4],[-2,-8],[2,-8],[4,4]],'#b2c3b4');
      g.fillStyle=tone;g.fillRect(-3,-12,6,4);polygon(g,[[-6,-12],[0,-17],[6,-12]],on?'#e8c582':'#708980');
  }
}
function caption(g:G, word:string, x:number,y:number, color:string, size:number) {
  g.font=`700 ${size}px system-ui, "Microsoft YaHei", sans-serif`;g.textAlign='center';g.textBaseline='middle';
  const width=g.measureText(word).width+16, xx=Math.max(width/2+3,Math.min(W-width/2-3,x));
  const yy=Math.max(size*.8+3,Math.min(H-size*.8-3,y));
  g.fillStyle='#082333ef';g.fillRect(xx-width/2,yy-size*.78,width,size*1.56);g.fillStyle=color;g.fillRect(xx-width/2,yy-size*.78,2,size*1.56);g.fillText(word,xx,yy);
}
export function sailPainter(canvas:HTMLCanvasElement, spec:SailSpec, room:SailChapter, landmarks:readonly SailTask[], bitmap?:ImageBitmap, art?:Sheet) {
  canvas.width=W;canvas.height=H;
  const g=canvas.getContext('2d',{alpha:false});if(!g)throw new Error('Canvas unavailable');
  const base=coast(canvas,spec,room,art?.backdrop), c=g;
  return (s:SailState,nav:Bearing,boat:Position,wake:readonly Position[],fx:readonly Ripple[],now:number,fontSize:number,rudder?:{x:number;y:number;dir:number},steady=false,moving=false)=>{
    c.save();c.drawImage(base,0,0);c.lineCap='round';c.lineJoin='round';
    animatedWater(c,room,now,steady);reefFoam(c,room,now,steady,palette[spec.palette][4]);
    const px=pixel(boat.x),py=pixel(boat.y),glow=steady?.6:.5+.5*Math.sin(now/480),reach=nav.near;
    // Warm boat bow searchlight cone across dark water
    c.save();c.translate(px,py);c.rotate(s.heading*Math.PI/2);
    const beam=c.createRadialGradient(0,-10,4,0,-58,92);
    beam.addColorStop(0,'#ffe19c38');beam.addColorStop(.55,'#89d2f518');beam.addColorStop(1,'#89d2f500');
    c.fillStyle=beam;c.beginPath();c.moveTo(0,-6);c.arc(0,-6,96,-Math.PI/2-.48,-Math.PI/2+.48);c.closePath();c.fill();
    c.restore();
    if(nav.route.length){
      c.beginPath();c.moveTo(px,py);for(const p of nav.route)c.lineTo(pixel(p.x),pixel(p.y));
      c.lineWidth=5;c.strokeStyle='#081e29b0';c.stroke();c.lineWidth=2.2;c.strokeStyle='#c2dfbcb5';c.setLineDash([3,7]);c.stroke();c.setLineDash([]);
    }
    for(const [y,row] of room.map.entries())for(const [x,ch] of [...row].entries()){
      const xx=pixel(x),yy=pixel(y), active=nav.target?.x===x&&nav.target.y===y;
      if(ch==='+'){
        if(!s.recovered.includes(`${x}/${y}`)){
          c.fillStyle='#295b51';c.fillRect(xx-7,yy-7,14,14);line(c,xx-5,yy,xx+5,yy,'#c7f2c6',3);line(c,xx,yy-5,xx,yy+5,'#c7f2c6',3);
        }
      }else if(/[012]/u.test(ch)){
        const open=!!(s.open&1<<Number(ch));c.fillStyle=open?'#70bc9d':'#bf8066';
        c.fillRect(xx-15,yy-3,open?5:14,6);c.fillRect(open?xx+10:xx+1,yy-3,open?5:14,6);
        for(const dx of [-13,13]){line(c,xx+dx,yy-8,xx+dx,yy+8,'#978d7f',3);ring(c,xx+dx,yy-8,2.5,open?'#a7fcc4':'#ffb18c',true);}
      }else if(/[a-jX]/u.test(ch)){
        const next=landmarks.slice(s.task).find(t=>t.at===ch),used=landmarks.slice(0,s.task).find(t=>t.at===ch),op=(next??used)?.op;
        if(op&&!(used?.op==='tow'&&s.tow&&!next)&&(!room.fog||s.lit||active||ch==='X'||used||Math.abs(s.x-x)+Math.abs(s.y-y)<=3)){
          c.save();c.translate(xx,yy);
          const tone=active?'#ffdc8a':used?'#83e9b9':'#9dbfc0';
          if(active){const halo=c.createRadialGradient(0,-5,1,0,-5,26);halo.addColorStop(0,'#fbd67a70');halo.addColorStop(1,'#fbd67a00');c.fillStyle=halo;c.fillRect(-27,-32,54,54);}
          station(c,op,active,!!used,tone,art);c.restore();
        }
      }
      if(room.fog&&!s.lit&&!active&&Math.abs(s.x-x)+Math.abs(s.y-y)>5){c.fillStyle='#0e1b344a';c.fillRect(x*U,y*U,U,U);}
      if(sailBossDanger(s.boss,{x,y})){
        c.fillStyle=steady?'#b4522675':`rgba(180,82,38,${.34+.18*(.5+.5*Math.sin(now/95))})`;c.fillRect(x*U+1,y*U+1,U-2,U-2);
        for(const d of [-8,0,8])line(c,xx-6+d,yy+9,xx+6+d,yy-9,steady?'#ffcb87':`rgba(255,203,135,${.65+.3*Math.sin(now/95)})`,2);
      }
    }
    if(nav.target){const xx=pixel(nav.target.x),yy=pixel(nav.target.y);c.lineWidth=2.2;c.setLineDash(reach?[]:[6,5]);ring(c,xx,yy,16+glow*2,reach?'#ffe599':'#e4c27a');c.setLineDash([]);}
    if(s.lit){c.lineWidth=1;ring(c,px,py,U*(1+s.lit/10),'#9ceede44');}
    // Wake comes from visited positions only. No unattended movement or invented contact.
    for(const [i,p] of wake.entries()){
      const k=(i+1)/(wake.length+1);c.lineWidth=1.6;c.strokeStyle=`rgba(165,224,217,${k*.44})`;
      c.beginPath();c.ellipse(pixel(p.x),pixel(p.y)+2,6+6*k,3+2*k,0,0,Math.PI);c.stroke();
    }
    if(s.tow){const tx=pixel(s.tow.x),ty=pixel(s.tow.y);c.beginPath();c.moveTo(tx,ty);for(const p of s.trail)c.lineTo(pixel(p.x),pixel(p.y));c.lineTo(px,py);c.lineWidth=2;c.strokeStyle='#ebc58e';c.stroke();
      c.save();c.translate(tx,ty);c.rotate(Math.atan2(py-ty,px-tx)+Math.PI/2);skiff(c,0,0,true,art);c.restore();}
    for(const drop of s.loot){
      const xx=pixel(drop.x),yy=pixel(drop.y)+(steady?0:Math.sin(now/300+drop.x)*2),lamp=drop.kind==='flare',tone=lamp?'#ffd78c':'#b4f1c3';
      c.lineWidth=1.4;ring(c,xx,yy,12+glow*2,lamp?'#fdd66d65':'#a5f7be65');
      polygon(c,[[xx,yy-9],[xx+9,yy],[xx,yy+9],[xx-9,yy]],'#102d39');
      if(lamp){polygon(c,[[xx+1,yy-8],[xx-4,yy+1],[xx,yy+1],[xx-1,yy+7],[xx+5,yy-2],[xx+1,yy-2]],tone);}
      else{line(c,xx-5,yy,xx+5,yy,tone,3);line(c,xx,yy-5,xx,yy+5,tone,3);}
    }
    for(const foe of s.foes){const core=foe.kind==='Z',r=core?17:10,phase=steady?0:now/210+foe.x*1.7+foe.y;
      const xx=pixel(foe.x)+(steady?0:Math.cos(phase*.72)*1.2),yy=pixel(foe.y)+(steady?0:Math.sin(phase)*1.8);
      c.save();c.translate(xx,yy);const tone=s.boss?.phase==='exposed'?'#8cf0c7':s.boss?.phase==='tell'?'#ffb774':'#c99dd4';
      if(core){const pulse=steady?0:Math.sin(now/170)*2;c.lineWidth=2.5;c.setLineDash(s.boss?.phase==='exposed'?[8,9]:[]);ring(c,0,0,r+5+pulse,tone);c.setLineDash([]);}
      else if(!steady){c.globalAlpha=.25+.12*(.5+.5*Math.sin(now/190+foe.x));ring(c,0,0,r+3+Math.sin(now/170+foe.y),tone);c.globalAlpha=1;}
      if(art)artCell(c,art,core?3:2,0,0,core?49:30);else ring(c,0,0,r,'#bc707a',true);
      if(foe.flash)ring(c,0,0,r+2,'#ffe5bb');c.fillStyle='#192735';c.fillRect(-r,r+3,r*2,3);c.fillStyle=core?tone:'#f4a897';c.fillRect(-r,r+3,r*2*foe.hp/(core?9:foe.kind==='p'?3:2),3);c.restore();
    }
    const swell=steady?0:Math.sin(now/180)*1.25;
    c.save();c.translate(px,py+swell);c.rotate(s.heading*Math.PI/2+(steady?0:Math.sin(now/260)*.035));
    if(moving&&!steady){
      const surge=.5+.5*Math.sin(now/58);
      c.lineCap='round';
      for(let i=0;i<3;i++){
        const spread=4+i*3,length=10+i*5;
        c.globalAlpha=.18+surge*.18-i*.035;c.strokeStyle=i===0?'#d5fff0':'#9bded7';c.lineWidth=i===0?2:1.2;
        c.beginPath();c.moveTo(-spread,10);c.quadraticCurveTo(-spread-2,15+surge*2,-spread-1,10+length);c.stroke();
        c.beginPath();c.moveTo(spread,10);c.quadraticCurveTo(spread+2,15+surge*2,spread+1,10+length);c.stroke();
      }
    }
    line(c,-4,12,-8,18,'#c5f6e88c',2);line(c,4,12,8,18,'#c5f6e88c',2);skiff(c,0,0,false,art,bitmap);c.restore();
    if(s.flares>0){c.lineWidth=2;ring(c,px,py,20,'#ffd2798a');ring(c,px+11,py-10,3,'#ffe7a1',true);}
    if(rudder){const rx=rudder.x*U,ry=rudder.y*U,ang=rudder.dir*Math.PI/2-Math.PI/2;c.lineWidth=2;ring(c,rx,ry,27,'#c4eddd8f');ring(c,rx+Math.cos(ang)*18,ry+Math.sin(ang)*18,9,'#bceadbaf',true);}
    if(nav.target&&s.hp>0){const xx=pixel(nav.target.x),yy=pixel(nav.target.y);caption(c,nav.label,xx,yy<(U*1.7)?yy+32:yy-32,reach?'#fff2b4':'#efd798',fontSize);}
    for(const v of fx){const u=Math.min(1,Math.max(0,(now-v.since)/650)),xx=pixel(v.at.x),yy=pixel(v.at.y);
      c.save();c.globalAlpha=1-u;const tint=v.kind==='damage'||v.kind==='blocked'?'#ffa28b':v.kind==='contact'?'#a7f6ba':'#b6ffed';
      if(v.kind==='beam'||v.kind==='miss')line(c,pixel(v.from.x),pixel(v.from.y),xx,yy,tint,v.kind==='miss'?2:4);
      c.lineWidth=2.4;ring(c,xx,yy,9+u*(v.kind==='echo'?65:19),tint);
      if(v.word)caption(c,v.word,xx,yy+23-u*12,tint,fontSize);c.restore();
    }
    c.restore();
  };
}
