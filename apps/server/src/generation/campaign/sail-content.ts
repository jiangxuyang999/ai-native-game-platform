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
const scan=(at:string,title:string,hint='靠近航标后按 Q 开探灯。')=>task('scan',at,title,hint);
const dock=(title:string)=>task('dock','X',title,'开进灯圈按 E 靠泊；拖着小艇时收短缆，把船尾也带进圈。');
const tow=(at:string,title:string)=>task('tow',at,title,'贴近小艇按 E 接缆；过窄闸记得按 R 收短缆。');
const tune=(at:string,title:string,value:number)=>task('tune',at,title,`靠近标柱，用 [ / ] 把潮尺调到 ${value} 格后按 E。`,value);
const gate=(at:string,title:string,gateNo:number)=>task('work',at,title,'贴近闸台按 E 送电开闸。',gateNo);
const clear=(title:string,hint='保持射程，按空格发射波束击退敌影。')=>task('clear','@',title,hint);
const story=(name:string,location:string,speaker:string,opening:string,closing:string):Story=>({name,location,speaker,opening,closing});

export function buildSailCampaign(base:Base,flavor:{feature:0|1;setting:string;canonical:boolean;tide:number}):SailSpec {
  const {feature,tide}=flavor;
  const district=[...flavor.setting].slice(0,13).join('')||'星港';
  const sections:SailChapter[]=[
    {...story('空船回电','芦口渡头 · 第一夜','修缆员 小满','别光顾着我！听见雾后面那条小艇在敲船帮了吗？','泊位灯转亮，小满摊开一张浸了海水的手绘潮图——上面标着的不是礁石，是一排会随潮漂移的浮屋灯窗。'),
      fog:false,pressure:0,map:chart({islets:[[5,1,8,3],[10,7,13,12],[16,3,18,6]],points:[[2,7,'@'],[5,6,'a'],[9,6,'b'],[12,4,'c'],[6,9,'h'],[15,8,'+'],[20,9,'X'],[19,8,'>']]}),
      tasks:feature===1?[tow('h','先救起芦口小艇'),scan('a','确认孤灯回声'),scan('c','记录浮屋灯号'),dock('带着小艇安全靠泊')]:[scan('a','辨认岸灯与船呼'),scan('b','听清小艇漂向'),scan('c','记录浮屋灯号'),tow('h','给小艇抛缆拖带'),dock('带着小艇安全靠泊')],
      fork:{question:'下一航出发前，工棚只够加装一件船具：',options:[{name:'快收绞盘',detail:'短缆抗水流冲击，靠泊判定更宽松，拖船更好开。'},{name:'长距测深筒',detail:'探灯探测更远、照明更久，适合雾海先手探路。'}]}},
    {...story('倒写的潮尺','双柱浅滩 · 第二夜','测量员 阿琴','昨晚两边都报的三格水位，药船怎么还是搁浅在浅滩上了？','你把两根标柱都重新刻了印。涨潮的真相藏不住了——闸工递来一张上游的旧修灯单。'),
      fog:false,pressure:1,map:chart({wall:[10,7,0],islets:[[3,2,6,3],[13,2,15,5],[16,8,20,11]],points:[[2,6,'@'],[5,5,'a'],[7,7,'b'],[9,7,'c'],[11,7,'~'],[12,7,'~'],[13,7,'='],[14,7,'>'],[16,6,'d'],[20,6,'X']]}),
      tasks:[scan('a','核对两侧水痕'),tune('b','校正倒写潮尺',tide),gate('c','打开低水位闸',0),scan('d','确认外滩基准钉'),dock('交回真实水位图')]},
    {...story('借我两格电','旧灯船 · 第三夜','代守者 小满','我把灯拧到最暗才省下这两格电，够你把旧灯船拖出浓雾！','接通试灯的那一秒，灯亮了半晌又暗了下去——不是线路断了，是潮门另一头有人悄悄把电借走了。'),
      fog:true,pressure:1,map:chart({wall:[10,5,1],islets:[[3,7,6,10],[13,1,15,3],[16,7,18,11]],points:[[2,10,'@'],[4,5,'a'],[7,3,'b'],[9,5,'c'],[12,5,'='],[13,5,'>'],[14,5,'h'],[15,6,'m'],[19,5,'d'],[21,5,'X']]}),
      tasks:[scan('a','在浓雾里定位灯船'),task('take','b','拆下红色备用电池','靠近电池架按 E 取下电池。'),gate('c','合上灯船侧闸',1),tow('h','拖灯船穿过狭桥'),scan('d','向岸上修缆员报平安'),dock('把灯船送回试灯台')],
      fork:{question:'省下来的两格余电，接在哪里？',options:[{name:'接进探灯波束',detail:'后续波束伤害与射程提升，打怪和破盾更快。'},{name:'交给小满加固船壳',detail:'后续每航船壳上限 +2，抗浪容错更高。'}]}},
    {...story('卡住的窄闸','窄梁群 · 第四夜','闸工 孟榫','慢着！你船头是过去了，拖在后头的缆绳还卡在闸口外呢！','巡检灯照出了完整的拖痕。孟榫顺手在海图外画了条野路——尽头藏着一扇官图上根本没写的水窗。'),
      fog:false,pressure:2,map:chart({wall:[10,6,2],islets:[[5,1,8,4],[11,4,14,5],[11,7,15,10],[18,5,20,7]],points:[[2,8,'@'],[4,7,'a'],[6,6,'h'],[9,6,'b'],[11,6,'='],[12,6,'='],[13,6,'>'],[14,6,'='],[16,6,'d'],[16,8,'p'],[17,9,'+'],[21,10,'X']]}),
      tasks:[scan('a','探清横梁后的水势'),tow('h','接上待检空驳船'),gate('b','扳开窄梁水闸',2),scan('d','确认另一侧安全航道'),dock('把驳船拖过闸口交接')]},
    {...story('海图外的水窗','逆潮洄道 · 第五夜','浮屋守窗人','别拔岸上那颗钉！我家的窗跟着潮水漂，可不是谁私改了航标。','三段飘忽的回电终于拼全了：下游潜伏的「潮核」把所有求救信号都当成了过载故障，谁一亮灯它就扑上去熄灯。'),
      fog:true,pressure:2,map:chart({islets:[[6,2,10,5],[12,8,17,10],[19,3,22,7],[2,10,6,12]],points:[[2,5,'@'],[5,6,'a'],[7,6,'>'],[9,6,'>'],[11,7,'b'],[12,7,'<'],[14,7,'v'],[16,7,'<'],[17,6,'c'],[16,5,'m'],[17,4,'p'],[12,3,'+'],[21,11,'X']]}),
      tasks:[scan('a','在岸钉边收第一段信号'),scan('b','横渡回流收第二段信号'),scan('c','追上浮窗收第三段信号'),clear('击退截断信号的潮影'),dock('凭三段灯号靠泊放行')]},
    {...story('决战潮核','双灯旧站 · 第六夜','前引航员 岑姐','是我一直在回电！岸上每亮一盏灯，那头怪物就朝我扑过来！','潮核终于沉寂，低处的暗灯一盏接一盏亮起了回应。天快亮了，双灯的第一班怎么排，由你定夺。'),
      fog:true,pressure:3,map:chart({wall:[10,8,0],islets:[[4,2,6,5],[12,2,14,4],[17,9,20,12],[2,10,6,12]],points:[[2,8,'@'],[4,8,'a'],[7,7,'b'],[9,8,'c'],[12,8,'+'],[13,7,'m'],[15,6,'p'],[19,6,'Z'],[21,4,'X']]}),
      tasks:[tune('a','校准旧站潮尺',tide===2?3:2),scan('b','定位跨接灯标'),gate('c','断开旧站供电闸',0),clear('躲开涌浪，趁潮核破盾时反击','红色锁区亮起就立刻驶离！等涌浪扑空，潮核护盾会敞开两拍，马上按空格轰击。'),dock('回港交接双灯信号')],
      fork:{question:'明早双灯怎么排第一班？',options:[{name:'给浮屋留专属灯位',detail:'终航走东水道接浮屋小艇，让浮屋的名字正式写进守灯簿。'},{name:'先恢复全港公渡',detail:'终航走西水道接公渡，公开整套航路表让所有人照图通行。'}]}},
    {...story('学徒单飞夜','侧湾接驳 · 第七夜','接班学徒 冬航','师傅，上回过闸后你还敲过哪扇窗？今晚让我自己跑一趟试试！','冬航在航志里记下了自己摸索出的停船点。就算明天没有你领航，他也已经敢一个人开进雾海了。'),
      fog:false,pressure:2,map:chart({wall:[14,7,1],islets:[[3,3,6,6],[8,9,11,12],[17,3,20,5],[15,9,20,10]],points:[[2,8,'@'],[5,8,'a'],[8,7,'h'],[10,7,'b'],[13,7,'c'],[15,7,'='],[16,7,'~'],[17,7,'>'],[18,7,'d'],[19,8,'p'],[21,7,'X']]}),
      tasks:[scan('a','听冬航报出接驳号'),tow('h','带学徒的小艇入缆'),tune('b','报出侧湾实时水位',tide),gate('c','过闸后通知合闸',1),scan('d','在第二报码点复核'),dock('带学徒完成最后一程交班')]},
    {...story('双灯晨港','双窗港 · 第八夜','晨班 小满','晨班接船啦！昨夜留下的两个名字，我都工工整整抄进灯簿了。','两座灯塔隔着晨雾遥遥相望，再也不必彼此遮挡。退潮前，你脱下值夜服叠好，轻轻放在了亮着晨光的窗边。'),
      fog:true,pressure:3,map:chart({wall:[12,7,2],islets:[[6,2,9,4],[5,10,9,12],[14,3,17,4],[17,9,20,10]],points:[[2,7,'@'],[4,7,'a'],[7,6,'i'],[7,8,'h'],[9,7,'b'],[11,7,'c'],[13,7,'='],[14,7,'~'],[15,7,'>'],[16,6,'p'],[18,7,'d'],[19,5,'m'],[21,7,'X']]}),
      tasks:[scan('a','让双灯确认晨班呼号'),tow('h','接上浮屋船尾缆'),tune('b','校准末航双水位',tide),gate('c','打开晨港双窗闸',2),clear('清掉残余的潮影'),scan('d','点亮两座守望灯位'),dock('平安靠泊，交给晨班')]},
  ];
  return {...base,family:'adventure',chapters:sections.map(c=>({...c,location:`${district} · ${c.location.split(' · ')[0]}`})),endings:[
    {name:'窗边两个落款',detail:'浮屋稳稳泊进了东灯水道，回执一份留在港册，一份挂在了窗边。天亮以后船仍吃水、窗仍随潮漂，但再也不会有人迷失在雾里。'},
    {name:'明早按图开船',detail:'晨班公渡鸣笛穿过双灯，新版班表把浮窗正式画进了随潮停靠点。冬航照着你的手绘潮图拉响汽笛，接过了下一班的舵轮。'},
  ]};
}
