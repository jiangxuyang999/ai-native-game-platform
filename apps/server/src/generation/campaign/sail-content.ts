import type { SailChapter, SailSpec, SailTask, Story } from '../../../../../packages/runtime/src/campaign/spec.ts';
import { sailHeight, sailWidth } from '../../../../../packages/runtime/src/campaign/spec.ts';

type Base=Omit<SailSpec,'family'|'chapters'|'endings'>;
type Chart={wall?:readonly [number,number,number];islets:readonly (readonly [number,number,number,number])[];points:readonly (readonly [number,number,string])[]};
function chart({wall,islets,points}:Chart):string[] {
  const rows:string[][]=Array.from({length:sailHeight},(_,y)=>Array.from({length:sailWidth},(_,x)=>y===0||y===sailHeight-1||x===0||x===sailWidth-1?'#':'.'));
  for(const [x1,y1,x2,y2] of islets) for(let y=y1;y<=y2;y++) for(let x=x1;x<=x2;x++)rows[y]![x]='#';
  if(wall){const [x,y,gate]=wall;for(let i=1;i<sailHeight-1;i++)rows[i]![x]='#';rows[y]![x]=String(gate);}
  for(const [x,y,marker] of points) rows[y]![x]=marker;
  return rows.map(r=>r.join(''));
}
const task=(op:SailTask['op'],at:string,title:string,hint:string,value=0):SailTask=>({op,at,title,hint,value});
const scan=(at:string,title:string,hint='进入回声距离后，用探灯读取。')=>task('scan',at,title,hint);
const dock=(title:string)=>task('dock','X',title,'船头进灯圈；如有拖船，收短缆并让船尾一起入圈，再交互。');
const tow=(at:string,title:string)=>task('tow',at,title,'贴近目标接缆；靠泊前不要把船尾留在闸外。');
const tune=(at:string,title:string,value:number)=>task('tune',at,title,`对准标柱刻痕，把潮尺调为 ${value} 格，再确认。`,value);
const gate=(at:string,title:string,gateNo:number)=>task('work',at,title,'在船闩旁送电，开启隔断另一侧的水道。',gateNo);
const clear=(title:string,hint='借岸壁绕向敌群，调整距离并用波束驱离。')=>task('clear','@',title,hint);
const story=(name:string,location:string,speaker:string,opening:string,closing:string):Story=>({name,location,speaker,opening,closing});

export function buildSailCampaign(base:Base,flavor:{feature:0|1;setting:string;canonical:boolean;tide:number}):SailSpec {
  const {feature,tide}=flavor;
  const district=[...flavor.setting].slice(0,13).join('')||'星港';
  const sections:SailChapter[]=[
    {...story('空船回电','芦口渡头 · 第一夜','修缆员小满','旧册写着「渡轮空载」。它发来一声极短的求助：别为我空出泊位，给我后边的那条小船。你到场时只有岸灯亮着。','接收圈里响起两声咳嗽。小满把第一张手绘潮图摊开：纸上不是芦苇，是浮屋的窗。'),
      fog:false,pressure:0,map:chart({islets:[[5,1,8,3],[10,7,13,12],[16,3,18,6]],points:[[2,7,'@'],[5,6,'a'],[9,6,'b'],[12,4,'c'],[6,9,'h'],[15,8,'+'],[20,9,'X'],[19,8,'>']]}),
      tasks:feature===1?[tow('h','先接住芦口小艇'),scan('a','核对孤灯回声'),scan('c','记录浮屋灯号'),dock('两船同进接收圈')]:[scan('a','区别岸灯与船呼'),scan('b','询问船尾方向'),scan('c','记录浮屋灯号'),tow('h','为上游小艇接缆'),dock('两船同进接收圈')],
      fork:{question:'下一航开门前，工棚只够装一套设备。',options:[{name:'装快收绞盘',detail:'收短缆时可以稳住水流，并扩大最终拖带接收容差。'},{name:'带长距测深筒',detail:'可更远读回声，探灯照明维持得更久；短缆会受流。'}]}},
    {...story('倒写的潮尺','双柱浅滩 · 第二夜','测量员阿琴','岸图的刻度从祖岸起算，浮柱却从木墙脚起算。上次有人直接横穿，把装药的船留在浅滩。','你在两种尺上都留了标记。今晚的涨潮不再只有一个数字。关闸的人给你看了上游的修灯工单。'),
      fog:false,pressure:1,map:chart({wall:[10,7,0],islets:[[3,2,6,3],[13,2,15,5],[16,8,20,11]],points:[[2,6,'@'],[5,5,'a'],[7,7,'b'],[9,7,'c'],[11,7,'~'],[12,7,'~'],[13,7,'='],[14,7,'>'],[16,6,'d'],[20,6,'X']]}),
      tasks:[scan('a','取两处共时水痕'),tune('b','校正倒写潮尺',tide),gate('c','打开低水位闸',0),scan('d','复核外滩基准钉'),dock('交回两套水位记录')]},
    {...story('借我两格','旧灯船 · 第三夜','代守者小满','灯船只有两格余电。上游需要照亮浮标，侧湾等你带回修缆的人。你得先让这艘旧船回到能接电的地方。','修缆人把两格电接上试灯，灯亮半晌又灭。回路不是断了：有人在潮门的另一侧接走了线。'),
      fog:true,pressure:1,map:chart({wall:[10,5,1],islets:[[3,7,6,10],[13,1,15,3],[16,7,18,11]],points:[[2,10,'@'],[4,5,'a'],[7,3,'b'],[9,5,'c'],[12,5,'='],[13,5,'>'],[14,5,'h'],[15,6,'m'],[19,5,'d'],[21,5,'X']]}),
      tasks:[scan('a','从雾里听出灯船'),task('take','b','拆下备用电池','靠近支架，取下红色备用电池。'),gate('c','接通灯船侧闸',1),tow('h','拖灯船穿过狭桥'),scan('d','向修缆人报到'),dock('把灯船拖到试灯台')],
      fork:{question:'两格余电今晚放哪里？',options:[{name:'接入探灯波束',detail:'后续作战伤害与射程提高，开场体力不变。'},{name:'交给小满加固外壳',detail:'后续开场多两格船壳，仍用原有波束。'}]}},
    {...story('不吃长缆的闸','窄梁群 · 第四夜','闸工孟榫','夜潮把旧木梁推到闸口。岸上喊「开门」，船尾若还压在横梁外，你过得去，驳船过不去。','巡检灯下留下完整拖痕。孟榫沿它画了一条不在官图上的临时通航线，末端是一个没人登记的窗口。'),
      fog:false,pressure:2,map:chart({wall:[10,6,2],islets:[[5,1,8,4],[11,4,14,5],[11,7,15,10],[18,5,20,7]],points:[[2,8,'@'],[4,7,'a'],[6,6,'h'],[9,6,'b'],[11,6,'='],[12,6,'='],[13,6,'>'],[14,6,'='],[16,6,'d'],[16,8,'p'],[17,9,'+'],[21,10,'X']]}),
      tasks:[scan('a','读横梁后的水痕'),tow('h','接过待检空驳'),gate('b','扳开收缆闸',2),scan('d','在横梁另一侧确认船路'),dock('驳船越界后签发通航牌')]},
    {...story('图上没有的窗','逆潮洄道 · 第五夜','浮屋守窗人','地图号码不动，窗口每天漂两次。守窗人留下一张新水痕：不要追岸钉，顺着回声接近，然后从逆潮外侧离开。','你回收了三段不同方向的窗口号。下游的潮核把回电误当成超载，每次有人发声，灯就灭。'),
      fog:true,pressure:2,map:chart({islets:[[6,2,10,5],[12,8,17,10],[19,3,22,7],[2,10,6,12]],points:[[2,5,'@'],[5,6,'a'],[7,6,'>'],[9,6,'>'],[11,7,'b'],[12,7,'<'],[14,7,'v'],[16,7,'<'],[17,6,'c'],[16,5,'m'],[17,4,'p'],[12,3,'+'],[21,11,'X']]}),
      tasks:[scan('a','在岸钉边复听第一信号'),scan('b','横过回流采集第二信号'),scan('c','追上移动窗口的第三信号'),clear('驱离截断电报的潮影'),dock('用三记灯号换临时放行')]},
    {...story('潮核拆桥','双灯旧站 · 第六夜','前引航员岑姐','岑姐从未失踪。旧站把她的浮屋信号认成过载，追逐她的船。先拆掉两个接错的灯标。潮核会锁住你那一格和上下左右；两拍内驶出斜线水格，再趁回流盾没合拢打回去。','低处的暗灯全部回了信。这些窗不需要你判断谁更该存在；只需要明早有人肯继续守灯。'),
      fog:true,pressure:3,map:chart({wall:[10,8,0],islets:[[4,2,6,5],[12,2,14,4],[17,9,20,12],[2,10,6,12]],points:[[2,8,'@'],[4,8,'a'],[7,7,'b'],[9,8,'c'],[12,8,'+'],[13,7,'m'],[15,6,'p'],[19,6,'Z'],[21,4,'X']]}),
      tasks:[tune('a','对齐站内参照尺',tide===2?3:2),scan('b','找到跨接的灯标'),gate('c','卸载旧站灯闩',0),clear('避开涌浪，趁潮核裸露时反击','等涌浪锁定后驶出标记水格；让涌浪落空，接着两拍可用波束击伤潮核。'),dock('回港交接两份灯号')],
      fork:{question:'明早怎么排双灯的第一班？',options:[{name:'给浮屋留灯位',detail:'终航从东水道为浮屋接缆，守灯簿留两处落款。'},{name:'先恢复全港公渡',detail:'终航改接西侧公渡；把航路编号公开，让另一班可依表补灯。'}]}},
    {...story('换班前的一页','侧湾接驳 · 第七夜','接班学徒冬航','真相交代完不等于今晚能走。冬航拿着一张事故前的交接单，问短缆过闸之后要在哪一处重新报码。带他跑一遍。','冬航在交接单写了新的停船点，没临摹你的整张图。下次没有你，他也能找到进灯圈的那条线。'),
      fog:false,pressure:2,map:chart({wall:[14,7,1],islets:[[3,3,6,6],[8,9,11,12],[17,3,20,5],[15,9,20,10]],points:[[2,8,'@'],[5,8,'a'],[8,7,'h'],[10,7,'b'],[13,7,'c'],[15,7,'='],[16,7,'~'],[17,7,'>'],[18,7,'d'],[19,8,'p'],[21,7,'X']]}),
      tasks:[scan('a','学徒复诵接驳号'),tow('h','让学徒的驳船入缆'),tune('b','报出侧湾实际水位',tide),gate('c','通行后通知关闸',1),scan('d','在第二报码点复读'),dock('完成一趟可独立复走的交班')]},
    {...story('双灯晨港','双窗港 · 第八夜','晨班小满','船上留着决定在册的两盏灯。船队不是追成绩：沿先前同意的班序，最后拖一趟。让要接班的人看清你的航迹。','双灯相隔一条水道，终于不再彼此遮住。潮落之前你有一点空闲，把值夜服叠好，放到窗边。'),
      fog:true,pressure:3,map:chart({wall:[12,7,2],islets:[[6,2,9,4],[5,10,9,12],[14,3,17,4],[17,9,20,10]],points:[[2,7,'@'],[4,7,'a'],[7,6,'i'],[7,8,'h'],[9,7,'b'],[11,7,'c'],[13,7,'='],[14,7,'~'],[15,7,'>'],[16,6,'p'],[18,7,'d'],[19,5,'m'],[21,7,'X']]}),
      tasks:[scan('a','让两灯复述约定的班序'),tow('h','接上浮屋的船尾缆'),tune('b','校末航的双水位差',tide),gate('c','开晨港双窗闸',2),clear('清开还在回流的潮影'),scan('d','回照两个灯位都有人'),dock('船尾入圈，交给晨班')]},
  ];
  return {...base,family:'adventure',chapters:sections.map(c=>({...c,location:`${district} · ${c.location.split(' · ')[0]}`})),endings:[
    {name:'窗边两个落款',detail:'浮屋进了东灯，回执一处留在港册，一处挂在窗边。小满不是代守一夜：她把窗口的潮图交到下一个人手中。黎明后船仍吃水，窗仍会漂。'},
    {name:'明早按图开船',detail:'公渡从西道穿过双灯，新的班表把浮窗写成随潮停靠点，而不是注销一段街。冬航照图辨别两个基准钟，替你在下一班开了口。'},
  ]};
}
