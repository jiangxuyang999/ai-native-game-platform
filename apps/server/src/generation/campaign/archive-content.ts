import type { ArchiveChapter, ArchiveSpec, Clue } from '../../../../../packages/runtime/src/campaign/spec.ts';
import { archiveTime } from '../../../../../packages/runtime/src/campaign/archive.ts';

const document = (place: Clue['place'], title: string, note: string, after: number[] = []): Clue => ({ place, title, note, after, interview: false });
const interview = (place: Clue['place'], title: string, note: string, after: number[]): Clue => ({ place, title, note, after, interview: true });

export function buildArchiveCampaign(
  base: Omit<ArchiveSpec, 'family' | 'chapters' | 'endings'>,
  flavor: { feature: 0 | 1; setting: string; canonical: boolean; clock?: readonly [number, number, number, number] },
): ArchiveSpec {
  const entered = flavor.setting.replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, '').trim().slice(0, 18).replace(/\p{Cs}$/u, '').trim();
  const district = (flavor.canonical ? '星港' : entered) || '星港';
  const variant = flavor.feature === 1;
  const clock = flavor.clock ? [...flavor.clock] : [129, 133, 137, 136];
  const stampedBefore = clock[2]!-(clock[1]!-clock[0]!) < clock[3]!;
  const overlay = variant ? [1, 3, 2] : [2, 1, 3];
  const weight = variant ? [31, 55, 24, 14, 29] : [32, 52, 12, 20, 27];
  const notice = variant ? 22 : 17, log = variant ? 31 : 23;
  const lineage = [notice, notice, notice, ...(variant ? [log, notice, notice] : [notice, log, notice])];
  const imprint = variant ? [5, 5, 2, 3] : [2, 4, 2, 6];
  const dispatch = variant ? [138, 154, 145, 135, 150, 7] : [130, 145, 125, 135, 141, 6];
  const batches = ['甲', '乙', '丙'] as const;
  const imprintLabels = batches.map((name, i) => `${name}片 · 缺口在第 ${imprint[i + 1]} 槽`).join('；');
  const chapters: ArchiveChapter[] = [
    {
      name: '邮戳和两只钟', location: `${district} · 死信科`, speaker: '值夜员 许砚',
      opening: '退件上冷冰冰盖着「查无此街」——可七号窗的信，我师傅当年亲手送过。',
      closing: !stampedBefore
        ? '对完表才看明白：封袋确实晚于夜船离栈，但这还说明不了袋子落在了谁手里。好在转接票 B-17 留下了去向——下一站，河背水道。'
        : '两只钟一校准，封袋其实早于夜船离栈！误班的锅甩不到分拣台头上，可登船格还空着——顺着转接票 B-17，去查七号窗。',
      places: ['钟房证物台', '夜栈船台', '签收窗口'], instrument: 'clock', readings: clock,
      clues: [
        document(0, '校时黄签', `夜铃响的那一刻：港钟指着 ${archiveTime(clock[0]!) }，分拣钟却是 ${archiveTime(clock[1]!) }。两只钟根本没走在一起。`),
        document(1, '蓝袋封条原戳', `批号 B-17，封袋机戳 ${archiveTime(clock[2]!) }——这是按分拣钟打的，上面没有船员签字。`),
        document(1, 'B-17 离栈簿', `夜船离栈时间记的是港钟 ${archiveTime(clock[3]!) }。这页只记开船，不管货舱装了啥。`),
        document(2, '夜栈收件格', 'B-17 的「登船签收」栏一片空白，没打勾也没打叉——谁都没拍板这袋信上了船。', [2]),
        document(0, '蓝袋转接票背号', '顺着封条翻出的留底，写着「B-17 随下一潮转运」。它只是排班留号，不是交接完的回执。', [1]),
        interview(2, '老邮差 · 对表后再问', '「B-17 我认得，七号窗我也跑过。那晚我只看着它封了袋，没亲眼见它上船——这空格我可不敢乱补签。」', [2, 3, 4]),
      ],
      core: [0, 1, 2, 4, 5], leads: ['港钟 · 基准时间', '分拣钟 · 可拨校时', '封袋戳与离栈簿'],
      claims: ['折算回港钟，封袋早于夜船离栈；但没证据证明装上了船。', '折算回港钟，封袋晚于夜船离栈；蓝袋去向仍不明。', '有了封袋戳，就说明蓝袋已经装上夜船了。'],
      contradiction: '离栈簿只记开船，封条只记封袋。登船栏空着、老邮差也没见装船，可不能硬把两码事混成一件事。',
    },
    {
      name: '两个七号窗', location: `${district} · 河背水道`, speaker: '绘图员 唐禾',
      opening: '全港有两个「七号窗」——一个钉死在老楼墙上，另一个跟着潮水漂。',
      closing: '真相清楚了：七号窗是浮桥上跟着潮位挪动的小木窗，根本不是拆空的旧门牌。图角那条滑轨线，正指向背巷。',
      places: ['低图测绘室', '浮桥图架', '镇册窗口'], instrument: 'overlay', readings: overlay,
      clues: [
        document(0, '低潮岸钉素描', `石岸上凿死的基准钉就在低潮图 B${overlay[0]} 格。涨潮再高，石头也不会跑。`),
        document(1, '满潮透明描片', `描片画着另一套格线：岸钉落在 B${overlay[1]}，标着「七号窗」的窗口在 B${overlay[2]}。`),
        document(1, '浮桥系缆路线图', '低潮和满潮各有一条进桥线，都连到带铰链的木架；满潮线尽头多画了一条卸袋滑轨。'),
        document(2, '镇册门牌索引', '「七号门」是岸上空楼的死门牌，早就停用了——镇册压根没把浮桥上的流动窗算进来。'),
        document(0, '木框背面铰链刻线', '铰链磨出两道深痕，刚好对上低潮、满潮两条缆线。B-17 挂牌的箭头直接指向滑轨。', [1, 2]),
        interview(2, '绘图员 · 叠完图再问', '「我画的是浮桥木窗，不是岸上那扇空门！别盯着门牌表死磕了，顺着木架后的滑轨去找蓝袋吧。」', [2, 3, 4]),
      ],
      core: [0, 1, 3, 4, 5], leads: ['低潮底图', '满潮透明片', '七号窗图钉'],
      claims: ['七号窗就是镇册上停用的七号门。', '七号窗跟着浮桥漂，拿死门牌去找当然找不到。', '镇册里没登记门牌，说明这窗口早就没了。'],
      contradiction: '把两张图的石岸基准钉一对齐就知道：七号窗一直在浮桥上，跟岸上停用的老门牌不是一回事。',
      fork: { question: '前面发现了胡乱转抄的假证词，接下来怎么调原件？', options: [
        { name: '答应匿名借阅', detail: '只公开查证结果，不写证人真名——船务房答应把封存的原始航簿借给你。' },
        { name: '只用可公开的实证', detail: '绝不拿未授权的口述入卷，去旧渡口找两联带编号的原封互相印证。' },
      ] },
    },
    {
      name: '蓝邮袋没有上岸', location: `${district} · 背巷滑轨`, speaker: '取袋员 罗生',
      opening: '那袋蓝邮袋压根没进岸柜！不信？吊槽底下还夹着当晚的磅单呢。',
      closing: '差重和背拓全都对上了：蓝袋从船边吊槽直接滑进了背巷，绕过了岸柜。可滑轨岗留下的三份抄件，字迹怪得很。',
      places: ['秤房证物台', '船边吊槽', '背巷取袋点'], instrument: 'weight', readings: weight,
      clues: [
        document(0, '同秤两联秤条', `B-17 空袋重 ${weight[0]}，封袋后同一把秤称出 ${weight[1]}——中间多出的就是内胆净重。`),
        document(0, '三件无牌内胆', `从左到右：${batches.map((name, i) => `${name}胆重 ${weight[i + 2]}`).join('、')}。布面全染蓝了，只有上秤才能认出是谁。`),
        document(1, '装袋台交接联', '第一行写着「封装交出」，下面签的是船边吊槽钩号，封线完好——这不是岸柜的签收单。'),
        document(2, '岸柜缺号页', '岸柜登记从 B-16 直接跳到了 B-18，中间缺了 B-17——但没进岸柜，不等于袋子原地消失。'),
        document(0, '取袋条背面拓印', '正面被雨水泡糊了，翻到背面能看清压印：「船边吊槽 → 背巷滑轨」，末尾还画着拉闸记号。', [2, 3]),
        interview(2, '取袋员 · 带着磅单再问', '「我接手时袋子封得好好的，压根没拆开看。后来有人来抄过我的走件条，可卷边那张通知绝对不是我签的！」', [2, 3, 4]),
      ],
      core: [0, 2, 3, 4, 5], leads: ['甲胆砝码', '乙胆砝码', '丙胆砝码'],
      claims: ['岸柜没签收，说明 B-17 根本没离开装袋台。', '重量对上了，说明信当晚就已经亲手交给了住户。', 'B-17 从吊槽进了背巷滑轨，但袋里的信还没人签收。'],
      contradiction: '背面压印明明写着吊槽转滑轨，袋子肯定挪过窝；可封线完好只证明袋子到了，不能说明信已交到本人手里。',
    },
    {
      name: '三个目击人，一张通稿', location: `${district} · 走件底账`, speaker: '夜簿员 岑婆婆',
      opening: '嘴上喊着看见「七号仓」的有三个人——你真问谁亲眼见着船了，全指着同一张报纸。',
      closing: '三份所谓「目击」，全是照着同一张印错字的通知抄的！真正靠谱的独立底账指向浮桥滑轨。岑婆婆点头放行，去核退件章吧。',
      places: ['抄件室', '船务房', '旧渡口'], instrument: 'lineage', readings: lineage,
      clues: [
        document(0, '报社剪样的窄边', `大标题写着「目击：七号仓」，纸边却印着小字来源 ${notice}，采访栏空空如也。`),
        document(1, '护桥值班摘录', `抬头虽是护桥人自己写的，正文照抄了那个错字「仓」，压线角上同样挂着来源 ${notice}。`),
        document(2, '船务公告抄联', `公告煞有介事地说「第三人目击入仓」，收件号换了，可来源栏还是 ${notice}。`),
        document(0, '转发底单反面', `破案线索：来源 ${notice} 的排字工手抖把「窗」排成了「仓」——三份证词全是从这张错单抄出去的！`, [0, 1, 2]),
        document(1, '匿名借阅的原始航簿', `真正的随船底账（来源 ${log}）：吃水线记在浮桥外侧，蓝袋是在背巷滑轨卸的，根本没进七号仓。`, [3]),
        document(2, '渡口 B-17 原封 · 前联', `封号 B-17/28，地点船边吊槽，背面注明「下联 29」，归属独立来源 ${log}。`, [3]),
        document(2, '渡口 B-17 原封 · 后联', `封号 B-17/29，回指前联 28，去向写得明明白白：背巷滑轨，同样来自独立底账 ${log}。`, [5]),
        interview(2, '夜簿员 · 摊开来源树再问', '「老身只认底账和印模，谁爱抄谁的名字不算数。退件封套还在馆藏锁着，去把真章拿来比比吧。」', [3]),
      ],
      core: [0, 1, 2, 3, 7], leads: ['底账夹甲', '底账夹乙', '底账夹丙'],
      claims: ['三份证词全是同源转抄；独立底账证明蓝袋去了背巷滑轨。', '三份不同抬头的记录足以证明有三名目击者看到船进七号仓。', '把「仓」改回「窗」，就能反推出船根本没靠过七号窗。'],
      contradiction: '三份记录页边全是同一个通知编号，压根不是三个目击者；船到底靠哪，还得看独立航簿或前后两联原封。',
      fork: { question: '要去馆藏比对退件章，怎么处理原模？', options: [
        { name: '桌边借阅玻片，原模不动', detail: '在印蜡台核对原模玻片，绝不带走原模，也不公开私人证词。' },
        { name: '拼合馆藏双拓片', detail: '借出带编号的馆藏拓片与留档拼合，连原模封缄都不用拆。' },
      ] },
    },
    {
      name: '谁改了退件章', location: `${district} · 退件用章室`, speaker: '保管员 程沅',
      opening: '章确实是师傅刻的——可盖在那封信上的，未必是师傅当年用的那一枚。',
      closing: '真相大白：退件只是因为七号窗退出了夜间营业名录，整条街和住户根本没消失！现在，只剩把这封迟到的信亲手送到。',
      places: ['印蜡证物台', '用章馆藏', '夜班登记窗'], instrument: 'imprint', readings: imprint,
      clues: [
        document(0, '退件封套原印', `红点朝上对准登记线：外圈第 ${imprint[0]} 槽有一道断墨，角落记着「第十二日夜班」。`),
        document(1, '三片印蜡与试刻轮廓', `正向对齐登记线：${imprintLabels}。其中一片只是没发出去的试刻，光看字面真假难辨。`),
        document(1, '第十二日启用告示', `第 ${imprint[0]} 槽带缺口的新章，正是第十二日夜班才启用。退件理由写的是「未列入夜间营业名录」，从没说过住户搬走了。`),
        document(2, '换班调岗原表', '刻章的老师傅第十日就调去修桥了；第十二日夜班管章签字的是程沅。'),
        document(0, '封存原模玻片', '核对封缄号后在台面借阅的玻片：红点与断墨槽清清楚楚，不用动原模。', [2]),
        document(1, '馆藏编号拓片 · 左半', '留档「拓 12」的左半张，窗名压在缺口边，右上角露出半个定位红点。', [2]),
        document(0, '台上登记拓片 · 双拓拼合', '左右两半沿「拓 12」红点严丝合缝接上，断墨槽位置铁证如山。', [5]),
        interview(2, '保管员 · 拿出印模再问', '「第十二日是我照夜间名录盖的退件，别冤枉老师傅。夜班窗口是关了，可浮桥上的人还一直住那儿呢。」', [0, 2, 3]),
      ],
      core: [0, 1, 2, 3, 7], leads: ['甲片', '乙片', '丙片'],
      claims: ['章是师傅刻的，所以这枚退件章肯定是师傅盖的。', '是程沅照夜间名录盖的退件；营业窗停了，但住户还在。', '只要换过新退件章，就代表这条街已经彻底注销了。'],
      contradiction: '调岗表清清楚楚写着老师傅第十日就调走了，第十二日的新章是程沅盖的；停掉夜间营业更不等于整条街没了人。',
      fork: { question: '邮路已经打通，最后这份回执要公开到什么程度？', options: [
        { name: '只公开邮路，住户姓名留白', detail: '告诉后人怎么把信送到七号窗，但保护住户与口述者的隐私。' },
        { name: '征得本人同意，附署名证词', detail: '当面拿到收件人的亲笔许可，把证词和回执一起归档公开。' },
      ] },
    },
    {
      name: '给不存在的街投一次信', location: `${district} · 末班夜邮`, speaker: '七号窗收件人',
      opening: '信压了这么久，里头的人大概都等睡了……求你，别再把它退回去了。',
      closing: '七号窗推开了一道缝，原信稳稳落进收件人手里。把这张还带着墨温的手签回执归入案卷——这一趟，终于送到家了。',
      places: ['死信科', '浮桥岗', '七号窗'], instrument: 'dispatch', readings: dispatch,
      clues: [
        document(0, '未拆原信的防潮护封', '收件栏写着《河背巷七号窗》。查了一整夜，就是为了把这封没拆封的原信送到本人手里。'),
        document(1, '潮位闸牌', `浮桥 ${archiveTime(dispatch[0]!)} 放行、${archiveTime(dispatch[1]!)} 收桥。出发和到达都得卡在这个窗口里，错一分钟就过不去。`),
        document(0, '末班三枚发班牌', batches.map((name, i) => `${name}班 ${archiveTime(dispatch[i + 2]!)} 发车`).join('；') + '。记住，这只是出发时间！'),
        document(1, '试绳计程原卡', `从死信科出发，经浮桥岗验绳再到七号窗，全程整整 ${dispatch[5]} 分钟。必须走浮桥线，老楼抄不了近路。`, [1]),
        document(2, '七号浮窗旗', '随风飘着的短旗和描片上的窄窗一模一样，窗外侧正挂着一只等信的铜夹子。'),
        document(1, '浮桥接驳图', '投递顺序：死信科出发 → 浮桥岗验绳放行 → 七号窗亲手交收。浮桥岗只验绳，不代收原信。', [4]),
        interview(2, '窗内验信 · 敲窗对话', '「你念对的不是死门牌，是我家的浮窗。把信递进来吧，我立刻给你签一张带准确时刻的回执。」', [0, 4, 5]),
        interview(2, '收件人 · 路线公开许可', '「路怎么走可以写进夜邮表，好让以后送得到；但邻居和我的名字就别公开了，回执里帮我注清。」', [6]),
        interview(2, '收件人 · 署名证词许可', '「我叫江泊。这条街一直有人住，我同意把亲笔署名证词和回执一起公开——只是别牵扯隔壁邻居。」', [6]),
      ],
      core: [0, 1, 2, 3, 6], leads: ['甲班发牌', '乙班发牌', '丙班发牌'],
      claims: ['选甲班走浮桥线，准时送达七号窗。', '选乙班走浮桥线，准时送达七号窗。', '选丙班走浮桥线，准时送达七号窗。'],
      contradiction: '别忘了把出发时间加上路程分钟数！出发和抵达两端都必须落在浮桥开放时段内。',
    },
  ];
  return { ...base, family: 'mystery', chapters, endings: [
    { name: '回执：窗号公开，姓名留白', detail: '你亲手把那封盖着「查无此街」的信交进了七号窗。新的夜邮表恢复了潮窗、班次与窗号，以后每班都能送到，而窗后的人依然安稳藏在灯火里。' },
    { name: '回执：本人签字，证词入卷', detail: '你亲手把信交进了七号窗。江泊提笔签下名字，把证词与回执并入公开案卷——从此再也没人能一句「查无此街」，抹掉浮桥上的万家灯火。' },
  ] };
}
