import { onFloor, stageSize } from '../../../../packages/runtime/src/stage/spec.ts';
import type { Adventure, Biome, Cell } from '../../../../packages/runtime/src/stage/spec.ts';

export const map = { left:32, top:91, w:56, h:44 } as const;
export const at = (p:Cell) => ({ x:map.left+p.x*map.w, y:map.top+p.y*map.h });

type Ground='stone'|'earth'|'paving';
type TerrainPalette={ground:Ground;soil:[string,string];grain:string;line:string;shade:string;rock:[string,string,string];leaf:[string,string,string];wood:[string,string];water:[string,string];plant:'spruce'|'broad'|'grass'|'reed'};
const biomes: Record<Biome,TerrainPalette>={
  snow:{ground:'stone',soil:['#637d88','#41586b'],grain:'#ccedef',line:'#283f56',shade:'#101e34',
    rock:['#cfdfdd','#7895a7','#2d435a'],leaf:['#214b51','#397166','#a7cbc4'],wood:['#9f7762','#523b40'],water:['#236278','#15344d'],plant:'spruce'},
  forest:{ground:'earth',soil:['#495b43','#263e3a'],grain:'#a6b77e',line:'#142f2b',shade:'#081c23',
    rock:['#8c9b75','#586953','#273d3a'],leaf:['#172d37','#2c593d','#65834c'],wood:['#967657','#533a35'],water:['#2b6861','#173b45'],plant:'broad'},
  harbor:{ground:'paving',soil:['#4c656a','#303e4b'],grain:'#b4c3b1',line:'#1d3445',shade:'#122334',
    rock:['#a89170','#77665a','#403e48'],leaf:['#194c4f','#437970','#77a08a'],wood:['#b78958','#614644'],water:['#32687b','#173a56'],plant:'reed'},
  desert:{ground:'earth',soil:['#936346','#665042'],grain:'#e4b881',line:'#543a3c',shade:'#322233',
    rock:['#ca9065','#98644c','#643f3f'],leaf:['#4a4f49','#737451','#bfa76a'],wood:['#a58160','#62433b'],water:['#396d70','#254a57'],plant:'grass'},
  ruins:{ground:'stone',soil:['#676486','#454863'],grain:'#b6b3d6',line:'#35354d',shade:'#171c33',
    rock:['#a39baf','#766f8f','#403e69'],leaf:['#424563','#5c5e83','#939bb3'],wood:['#a67864','#604756'],water:['#365d81','#203553'],plant:'grass'},
  village:{ground:'paving',soil:['#6e7159','#4d5449'],grain:'#cbc3a4',line:'#393e3d',shade:'#1a2932',
    rock:['#a7a484','#717b6f','#455349'],leaf:['#254241','#4b6753','#8eaa6d'],wood:['#ac8261','#60483f'],water:['#408282','#1b4d5e'],plant:'reed'},
};
const width=map.w*stageSize.cols,height=map.h*stageSize.rows;

function tileSeed(x:number,y:number,seed:number) {
  let n=(Math.imul(x+177,374761393)+Math.imul(y+41,668265263)+seed)|0;
  n=Math.imul(n^(n>>>13),1274126177);
  return (n^(n>>>16))>>>0;
}
function shade(ctx:CanvasRenderingContext2D,color:string,x:number,y:number,w:number,h:number,r=0) {
  ctx.fillStyle=color;
  if(!r){ctx.fillRect(x,y,w,h);return;}
  ctx.beginPath();ctx.roundRect(x,y,w,h,r);ctx.fill();
}
function ellipse(ctx:CanvasRenderingContext2D,color:string,x:number,y:number,rx:number,ry:number) {
  ctx.fillStyle=color;ctx.beginPath();ctx.ellipse(x,y,rx,ry,0,0,Math.PI*2);ctx.fill();
}
function stroke(ctx:CanvasRenderingContext2D,color:string,w:number,...points:number[]) {
  ctx.strokeStyle=color;ctx.lineWidth=w;ctx.beginPath();ctx.moveTo(points[0]!,points[1]!);
  for(let i=2;i<points.length;i+=2)ctx.lineTo(points[i]!,points[i+1]!);ctx.stroke();
}
function polygon(ctx:CanvasRenderingContext2D,color:string,...points:number[]) {
  ctx.fillStyle=color;ctx.beginPath();ctx.moveTo(points[0]!,points[1]!);
  for(let i=2;i<points.length;i+=2)ctx.lineTo(points[i]!,points[i+1]!);ctx.closePath();ctx.fill();
}

function ground(ctx:CanvasRenderingContext2D,p:TerrainPalette,x:number,y:number,n:number,marked:boolean) {
  const {w,h}=map;
  if(p.ground==='earth'){
    if(n%5<2)ellipse(ctx,p.soil[0]+'35',x+26,y+19,20,14);
    for(let i=0;i<5;i++){
      const gx=x+4+((n>>>(i*4))%47),gy=y+4+((n>>>(i*5+3))%34);
      if((n>>>i)%7===0)stroke(ctx,p.grain+'53',1,gx-3,gy+2,gx,gy,gx+3,gy+2);
      else shade(ctx,i%3===0?p.soil[1]+'82':p.grain+'35',gx,gy,2+i%2,1,1);
    }
  }else{
    const split=p.ground==='paving' ? 21 : 13+n%19;
    stroke(ctx,p.line+'73',1,x,y+split,x+w,y+split);
    stroke(ctx,p.line+'4a',1,x+(n%4)*7+10,y+split,x+(n%4)*7+10,y+h);
    stroke(ctx,p.grain+'22',1,x+2,y+split+1,x+w-9,y+split+1);
    if(n%5===0)stroke(ctx,p.grain+'48',1,x+7,y+30,x+17,y+27,x+23,y+27);
  }
  if(marked){
    shade(ctx,p.line+'64',x+7,y+4,w-14,h-8,8);
    for(const [dx,dir] of [[8,1],[w-8,-1]] as const){
      stroke(ctx,p.grain+'68',1.5,x+dx,y+13,x+dx,y+7,x+dx+8*dir,y+7);
      stroke(ctx,p.grain+'56',1.5,x+dx,y+h-13,x+dx,y+h-7,x+dx+8*dir,y+h-7);
    }
  }
}

function joinWater(ctx:CanvasRenderingContext2D,p:TerrainPalette,room:Adventure,x:number,y:number,dx:number,dy:number,n:number) {
  const {w,h}=map;
  const g=ctx.createLinearGradient(dx,0,dx+w,0);
  g.addColorStop(0,p.water[0]);g.addColorStop(.31,p.water[1]);g.addColorStop(.76,p.water[1]);g.addColorStop(1,p.water[0]);
  ctx.fillStyle=g;ctx.fillRect(dx,dy,w,h);
  for(let i=0;i<8;i++){
    const lx=dx+3+((n>>>(i*3))%35),ly=dy+5+((n>>>(i*4))%33);
    stroke(ctx,i%3===0?p.grain+'61':p.grain+'31',1,lx,ly,lx+8+i%4*4,ly);
  }
  for(const [d,atX] of [[-1,dx+1],[1,dx+w-2]] as const){
    if(room.terrain[y]?.[x+d]==='~')continue;
    stroke(ctx,p.shade+'b0',2,atX,dy,atX,dy+h);
    stroke(ctx,p.grain+'55',1,atX-d*3,dy,atX-d*3,dy+h);
    if(n%4<=1)for(let i=0;i<4;i++){const a=dy+10+7*i;stroke(ctx,p.leaf[1],1.5,atX-d*5,a+3,atX-d*(8+i%3),a-3,atX-d*12,a-6);}
  }
}

function bridge(ctx:CanvasRenderingContext2D,p:TerrainPalette,x:number,y:number,n:number) {
  const {w,h}=map;
  shade(ctx,p.shade+'b8',x,y+6,w,h-8,4);
  for(let i=0;i<9;i++){
    const lx=x+2+i*6;
    shade(ctx,p.wood[((n>>>i)&7)===0?1:0],lx,y+7,5,h-14,1);
    shade(ctx,p.grain+'48',lx,y+8,1,h-16);
    if(i%3===1)shade(ctx,p.shade,lx+2,y+12,2,2);
  }
  for(const j of [y+7,y+h-8]){
    stroke(ctx,p.wood[1],5,x-1,j,x+w+1,j);
    stroke(ctx,p.grain+'97',1.5,x-1,j-2,x+w+1,j-2);
    for(const k of [x+4,x+w-4]){shade(ctx,p.wood[1],k-3,j-5,6,10,2);shade(ctx,p.grain+'aa',k-2,j-5,4,3,1);}
  }
}

function cliff(ctx:CanvasRenderingContext2D,p:TerrainPalette,x:number,y:number,n:number,biome:Biome,edge:boolean) {
  const [top,mid,face]=p.rock,w=map.w,h=map.h;
  if(biome==='forest'&&!edge){
    ellipse(ctx,p.shade+'cd',x+29,y+29,25,12);
    shade(ctx,p.wood[1],x+21,y+17,9,22,3);
    for(const [dx,dy,rad] of [[16,16,12],[37,15,15],[26,8,17],[29,21,15]] as const){
      ellipse(ctx,p.leaf[0],x+dx,y+dy+1,rad,rad*.68);
      ellipse(ctx,p.leaf[1],x+dx-2,y+dy-4,rad-2,rad*.59);
      ellipse(ctx,p.leaf[2]+'81',x+dx-5,y+dy-6,rad*.48,rad*.31);
    }
    if(n%3!==0) {
      shade(ctx,p.wood[1],x+41,y+26,2,7,1);
      ellipse(ctx,'#d4bd8a',x+43,y+25,4,2);
    }
    return;
  }
  if(biome==='harbor'&&!edge){
    shade(ctx,p.shade+'ca',x+5,y+17,w-8,h-19,6);
    shade(ctx,face,x+7,y+7,w-14,33,4);shade(ctx,mid,x+8,y+8,w-16,15,3);
    shade(ctx,top,x+8,y+6,w-16,4,2);
    for(let i=0;i<4;i++)shade(ctx,p.wood[0]+'67',x+12+i*10,y+13,1,20);
    stroke(ctx,p.shade+'bc',2,x+9,y+25,x+46,y+25);shade(ctx,'#d59b61',x+30,y+29,10,2,1);
    return;
  }
  const a=edge?2:5+n%3,b=edge?54:51-n%6,c=edge?5:8+n%6;
  polygon(ctx,p.shade+'b7',x+a,y+c+3,x+b+2,y+c+3,x+b+3,y+h-2,x+a-2,y+h);
  polygon(ctx,face,x+a,y+c,x+b,y+c-1,x+b-1,y+h-9,x+a+9,y+h-4,x+a-1,y+h-11);
  polygon(ctx,mid,x+a,y+c,x+a+13,y+c-6,x+b-9,y+c-8,x+b,y+c-1,x+b-3,y+c+13,x+a+9,y+c+16,x+a-1,y+c+10);
  polygon(ctx,top,x+a,y+c,x+a+13,y+c-6,x+b-9,y+c-8,x+b,y+c-1,x+b-12,y+c+1,x+a+10,y+c+6,x+a-1,y+c+10);
  stroke(ctx,p.shade+'75',1.4,x+a+7,y+c+13,x+a+9,y+c+22,x+a+4,y+c+26);
  stroke(ctx,p.grain+'3c',1,x+b-8,y+c+12,x+b-11,y+c+19,x+b-17,y+c+21);
  if(!edge&&n%5===0&&p.plant==='spruce'){
    shade(ctx,p.wood[1],x+24,y+13,5,14,2);
    polygon(ctx,p.leaf[0],x+26,y-9,x+12,y+12,x+17,y+11,x+10,y+21,x+28,y+25,x+41,y+20,x+35,y+11,x+39,y+14);
    polygon(ctx,p.leaf[1],x+26,y-9,x+17,y+7,x+22,y+5,x+14,y+17,x+30,y+18,x+35,y+13);
    polygon(ctx,p.leaf[2],x+26,y-9,x+31,y+1,x+25,y-1,x+19,y+4);
  }
}

export function paintScenery(ctx:CanvasRenderingContext2D,room:Adventure,biome:Biome,seed:number) {
  const {left,top,w,h}=map,p=biomes[biome];
  shade(ctx,p.shade,left-6,top-6,width+12,height+12,12);
  ctx.save();ctx.beginPath();ctx.roundRect(left,top,width,height,7);ctx.clip();
  const floor=ctx.createLinearGradient(left,top,left+width,top+height);
  floor.addColorStop(0,p.soil[1]);floor.addColorStop(.47,p.soil[0]);floor.addColorStop(1,p.soil[1]);
  ctx.fillStyle=floor;ctx.fillRect(left,top,width,height);
  for(let y=0;y<stageSize.rows;y++)for(let x=0;x<stageSize.cols;x++){
    const cell=room.terrain[y]![x],dx=left+x*w,dy=top+y*h,n=tileSeed(x,y,seed);
    if(cell==='~')joinWater(ctx,p,room,x,y,dx,dy,n);
    else if(cell==='=')bridge(ctx,p,dx,dy,n);
    else if(onFloor(room.terrain,x,y))ground(ctx,p,dx,dy,n,cell==='+');
  }
  for(let y=0;y<stageSize.rows;y++)for(let x=0;x<stageSize.cols;x++)if(room.terrain[y]![x]==='#'){
    const n=tileSeed(x,y,seed),edge=!x||!y||x===stageSize.cols-1||y===stageSize.rows-1;
    cliff(ctx,p,left+x*w,top+y*h,n,biome,edge);
  }
  const shadow=ctx.createRadialGradient(left+width*.49,top+height*.46,110,left+width*.49,top+height*.46,width*.62);
  shadow.addColorStop(0,p.shade+'00');shadow.addColorStop(.57,p.shade+'14');shadow.addColorStop(1,p.shade+'c8');
  ctx.fillStyle=shadow;ctx.fillRect(left,top,width,height);
  ctx.restore();
  ctx.strokeStyle=p.grain+'58';ctx.lineWidth=1;ctx.beginPath();ctx.roundRect(left-.5,top-.5,width+1,height+1,7);ctx.stroke();
}
