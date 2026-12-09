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
  const imprintLabels = batches.map((name, i) => `${name}片 · 缺口 ${imprint[i + 1]}`).join('；');
  const chapters: ArchiveChapter[] = [
    {
      name: '邮戳和两只钟', location: `${district} · 死信科`, speaker: '值夜员 许砚',
      opening: '退件上盖着「查无此街」。可七号窗的信，我师傅亲手签收过。',
      closing: !stampedBefore
        ? '封袋确实晚于挂牌离栈，却不能据此认定信走丢在谁手里。转接票 B-17 把卷宗带到下一潮的七号窗。'
        : '封袋实际早于离栈。误班指控撤下，空着的登船格仍不填；下一卷用 B-17 追查七号窗。',
      places: ['钟房证物台', '夜栈船台', '签收窗口'], instrument: 'clock', readings: clock,
      clues: [
        document(0, '校时黄签', `夜铃是同一瞬间：港钟 ${archiveTime(clock[0]!) }，分拣钟 ${archiveTime(clock[1]!) }。黄签背面有两只钟各自的编号。`),
        document(1, '蓝袋封条原戳', `批号 B-17。封袋机戳 ${archiveTime(clock[2]!) }，钟源是分拣钟。印的不是船员签章。`),
        document(1, 'B-17 离栈簿', `这是夜船的离栈栏，按港钟记 ${archiveTime(clock[3]!) }。船名一致；运载明细另列。`),
        document(2, '夜栈收件格', '同批蓝袋的「登船签收」一格空着，未画勾，也未打叉。空格没有说明袋子去了哪里。', [2]),
        document(0, '蓝袋转接票背号', '凭封条去找留底，只找到 B-17「随下一潮转运」票。它是预留编号，不是完成转运的回执。', [1]),
        interview(2, '邮差师傅 · 带校时卷复问', '师傅认得 B-17 封条，也认得旧日的七号窗。那夜他只见封袋；没看见蓝袋上船，不能替登船格补签。', [2, 3, 4]),
      ],
      core: [0, 1, 2, 4, 5], leads: ['港钟 · 同时刻基准', '分拣钟 · 可转校准环', '封袋机戳与离栈登记'],
      claims: ['按港钟，封袋早于夜船离栈；未证实登船。', '按港钟，封袋晚于夜船离栈；未证实去向。', '封袋戳已经证明蓝袋被装上夜船。'],
      contradiction: '离栈簿记的是船；封条记的是袋。登船签收格空白，师傅也没看见装船。不能把一格记录当成另一格。',
    },
    {
      name: '两个七号窗', location: `${district} · 河背水道`, speaker: '绘图员 唐禾',
      opening: '这两张都是七号窗。一个在岸上，一个跟着潮水走。',
      closing: '七号是随潮挪动的窗口，不是门牌。你圈出浮窗的落点，却没有替空白的街册填上住户。路线图下角留下 B-17 的背巷滑轨。',
      places: ['低图测绘室', '浮桥图架', '镇册窗口'], instrument: 'overlay', readings: overlay,
      clues: [
        document(0, '低潮岸钉素描', `低潮图 B${overlay[0]} 格是凿在石岸上的基准钉。旧楼的实墙另画，石岸不会随涨潮移动。`),
        document(1, '满潮透明描片', `透明片用自己的格线：岸钉在 B${overlay[1]}，写「七号窗」的窗口在 B${overlay[2]}。描片没有画门牌。`),
        document(1, '浮桥系缆路线图', '两潮各画一条入桥线，都通向带铰链的投递木架；在满潮线尽头还画了卸袋滑轨。'),
        document(2, '镇册门牌索引', '七号门是旧楼里的固定编号，停用的只是旧楼登记。门牌表不收录浮桥上的临时窗口。'),
        document(0, '木框背面铰链刻线', '铰链板有两处磨痕，分别贴合低潮、满潮的系缆线。B-17 挂牌的方向与滑轨箭头相同。', [1, 2]),
        interview(2, '绘图员 · 带重合图复问', '我在透明片上描的是窗口，不是岸上房门。先别问哪户人住河背巷，顺着木架尾端的滑轨找蓝袋。', [2, 3, 4]),
      ],
      core: [0, 1, 3, 4, 5], leads: ['低潮底图', '满潮透明片', '七号窗图钉'],
      claims: ['七号窗就是镇册登记的七号门。', '七号窗随浮桥移动；固定门牌不能代替投递坐标。', '没有营业门牌，便没有可抵达的窗口。'],
      contradiction: '同一岸钉对齐后，透明片的窗口仍是浮桥线路上的记号；铰链磨痕和镇册分别记录木架与房门。',
      fork: { question: '查到抄来的证词后，下一次按什么方式调阅原件？', options: [
        { name: '先许诺匿名借阅', detail: '公众只看核实结果，不索取口述者姓名。船务房因此愿意借出封卷航簿。' },
        { name: '用可公开复核的物证', detail: '不把未获同意的口述列进公开卷。在旧渡口另找两联带号原封，不借封卷航簿。' },
      ] },
    },
    {
      name: '蓝邮袋没有上岸', location: `${district} · 背巷滑轨`, speaker: '取袋员 罗生',
      opening: '我没把蓝袋送去岸柜。不信的话，吊槽下还夹着那张磅单。',
      closing: '蓝袋从船边吊槽转进背巷滑轨，没有经过岸柜。你没给袋中那封信补写签收，带走的是滑轨岗三份去处不明的抄件。',
      places: ['秤房证物台', '船边吊槽', '背巷取袋点'], instrument: 'weight', readings: weight,
      clues: [
        document(0, '同秤两联秤条', `B-17 空袋重 ${weight[0]}，同一秤封后重 ${weight[1]}。两次秤条用的都是标准砝码。`),
        document(0, '三件无牌内胆', `从左至右是${batches.map((name, i) => `${name}胆重 ${weight[i + 2]}`).join('、')}。外布都染过蓝，须由差重识别。`),
        document(1, '装袋台交接联', '首签「封装交出」，下行是船边吊槽的钩号，封线完整。它不是岸柜的签。'),
        document(2, '岸柜缺号页', '岸柜在 B-16 后直接登记了 B-18。没有 B-17 的岸柜签收，不代表 B-17 从未交接。'),
        document(0, '取袋条背面拓印', '正面洇湿，背面的反压印可读为「船边吊槽 → 背巷滑轨」，末端有拉闸记号。', [2, 3]),
        interview(2, '取袋员 · 带秤条与拓印复问', '我接的是没破封的袋子，不知道里面还有几封信。有人抄走我这张走件条，但卷边印的通知不是我的签名。', [2, 3, 4]),
      ],
      core: [0, 2, 3, 4, 5], leads: ['甲胆砝码', '乙胆砝码', '丙胆砝码'],
      claims: ['岸柜没有签名，所以 B-17 留在装袋台。', '内胆吻合，所以这封信当夜已交到住户手中。', 'B-17 从吊槽转进滑轨，内件未见签收。'],
      contradiction: '背拓有吊槽到滑轨的转手，不能说袋没动；完好的封线只证明交的是袋，不证明这封信送到了手。',
    },
    {
      name: '三个目击人，只有一个消息来源', location: `${district} · 走件底账`, speaker: '夜簿员 岑婆婆',
      opening: '写七号仓的有三个人。问谁亲眼见过，他们却都把手指向报纸。',
      closing: '三份「七号仓」折回同一通知；独立底账支持浮桥卸袋。岑婆婆同意你核对原退件章，但看原模不等于获准公开姓名。',
      places: ['抄件室', '船务房', '旧渡口'], instrument: 'lineage', readings: lineage,
      clues: [
        document(0, '报社剪样的窄边', `大字印「目击：七号仓」，纸边却有小号来源 ${notice}。采访栏未列在场人。`),
        document(1, '护桥值班摘录', `抬头是护桥人自署；贴入的文字仍写错同一个「仓」，压线处留来源 ${notice}。`),
        document(2, '船务公告抄联', `公告说有第三人见船入仓；抄联收件号不同，来源栏仍是 ${notice}。两种号码别混读。`),
        document(0, '转发底单反面', `来源 ${notice} 的排字员把「窗」排成「仓」。三件转述都从这张底单抄出；底单本身不记船的航向。`, [0, 1, 2]),
        document(1, '匿名借阅的原始航簿', `未转录通知的随船底账，来源 ${log}。吃水差标在浮桥外侧；船在背巷滑轨卸袋，没进七号仓。`, [3]),
        document(2, '渡口 B-17 取袋原封 · 前联', `前联封号 B-17/28，地点记船边吊槽，背注「下联 29」。渡口记录来源 ${log}，两联接续才算互证。`, [3]),
        document(2, '渡口 B-17 滑轨原封 · 后联', `后联 B-17/29，逆记前联 28；收列写背巷滑轨，不是七号仓。两联同底账来源 ${log}，不依赖通知 ${notice}。`, [5]),
        interview(2, '夜簿员 · 出示来源树复问', '我认的是底账和字模。不要把抄我名字的人都算成见船的人。退件封套还在馆藏，找启用过的印模来比。', [3]),
      ],
      core: [0, 1, 2, 3, 7], leads: ['底账夹甲', '底账夹乙', '底账夹丙'],
      claims: ['三份抄件同源；独立记录将蓝袋指向背巷滑轨。', '三个不同抬头证明有三位目击者，看见船进入七号仓。', '改正「仓」的错字，就能证明船没有靠过七号窗。'],
      contradiction: '三个页边指向同一张通知。排字错误只能否掉重复转述；船的去向须由独立航簿或两联原封支持。',
      fork: { question: '比对退件章时，怎么保管原模？', options: [
        { name: '桌边借阅，原模封存', detail: '在印蜡台登记并核对原模玻片，不带走模具，也不公开私人证词。' },
        { name: '用公开可复核的双拓', detail: '借馆藏有编号的拓片，与印蜡台留档的另一半拼合；不动仍在封存的原模。' },
      ] },
    },
    {
      name: '谁改了退件章', location: `${district} · 退件用章室`, speaker: '保管员 程沅',
      opening: '刻章的是我。盖在那封信上的，可未必是我刻的第一枚。',
      closing: '盖章依据的是窗口退出夜间营业名录，并非全街搬空。你把刻章、启用、实际盖章分开入卷，可以据潮位找回能用的邮路。',
      places: ['印蜡证物台', '用章馆藏', '夜班登记窗'], instrument: 'imprint', readings: imprint,
      clues: [
        document(0, '退件封套原印', `登记线从红点向上接合。正向看，外圈第 ${imprint[0]} 槽有一处断墨；角落记「第十二日夜班」。`),
        document(1, '两代印蜡与试刻轮廓', `按登记线的正向编号：${imprintLabels}。其中一片是未交付的试刻；只看四字看不出换代。`),
        document(1, '第十二日启用告示', `正向第 ${imprint[0]} 槽缺口那枚从第十二日夜班启用。退件条件是窗口未列入夜间营业名录，告示没有宣告住户搬迁。`),
        document(2, '换班调岗原表', '刻过这组章的师傅第十日转去修桥；第十二日夜班用章栏是程沅。刻刀登记没有授权值夜盖章。'),
        document(0, '封存原模玻片', '核对封缄号后在台上借阅：玻片保留登记红点和每片缺口，不必带走原模。', [2]),
        document(1, '馆藏编号拓片 · 左半', '留档号为「拓 12」，窗名一半压在缺口边，右上留了红点的半边。', [2]),
        document(0, '台上登记拓片 · 双拓拼合', '两半接回「拓 12」同一登记线，缺口保留在朝上时的位置。用双拓可以复看，无须开原模封缄。', [5]),
        interview(2, '保管员 · 展示同缺印模复问', '第十二日是我按夜间名录盖的，不是刻章的人回来盖章。营业窗可以关闭，住户和浮桥却都还在。', [0, 2, 3]),
      ],
      core: [0, 1, 2, 3, 7], leads: ['甲片', '乙片', '丙片'],
      claims: ['师傅刻了章，所以一定是师傅盖的退件。', '程沅按夜间营业名录退件；印章不能证明全街搬迁。', '换过印章，就等于街名和住户都已注销。'],
      contradiction: '封套与启用告示对应第十二日的章；调岗表上师傅早离了夜班。名录只撤窗口营业资格，不能注销住户。',
      fork: { question: '确认可投递路线以后，最后的回执公开到哪一层？', options: [
        { name: '只公开路线，住户留白', detail: '用路线摘录权交接，向公众说明怎么把信送到，不列住户和口述者身份。' },
        { name: '经本人同意归档署名证词', detail: '仍用同一条事实链。先到七号窗取得收件人明确的署名许可，再把证词附入回执。' },
      ] },
    },
    {
      name: '给不存在的街投一次信', location: `${district} · 末班夜邮`, speaker: '七号窗的收件人',
      opening: '信留到现在，里头的人怕是睡了。别把它再退回去。',
      closing: '七号窗收了原信，纸背留下日期、时刻和确认的公开范围。把回执放入柜格，这才算一次送达。',
      places: ['死信科', '浮桥岗', '七号窗'], instrument: 'dispatch', readings: dispatch,
      clues: [
        document(0, '未拆原信的防潮护封', '《河背巷七号窗》是原地址。已封存的蓝袋编号只用于核路；没有一张旧签可以替这封原信收件。'),
        document(1, '潮位闸牌', `浮桥在 ${archiveTime(dispatch[0]!)} 开、${archiveTime(dispatch[1]!)} 收。本班从发出到到窗的整段都须落在可过桥窗口内。`),
        document(0, '末班三枚发班牌', batches.map((name, i) => `${name}班 ${archiveTime(dispatch[i + 2]!)}`).join('；') + '。牌上是发出时刻，不是抵达。'),
        document(1, '试绳计程原卡', `死信科出发，经岗验绳，到七号窗共 ${dispatch[5]} 分钟；跟的是浮桥线，不可从旧楼门抄近。`, [1]),
        document(2, '七号浮窗旗', '短旗和满潮描片上的窄窗同形。旧楼七号门无法推信，新浮窗外侧有收件夹。'),
        document(1, '浮桥接驳图', '起手在死信科；浮桥岗验绳后才放行；有短旗的七号窗最后交收。岗上不代收原信。', [4]),
        interview(2, '窗内验信 · 带试派记录复问', '你这里写的不是我的旧门牌。把原信给我时，我会回一张带实际到窗时刻的回执。', [0, 4, 5]),
        interview(2, '收件人 · 路线摘录许可', '路线可以让下一班照走；住户姓名和我的口述不进公开卷。回执上写清这个范围。', [6]),
        interview(2, '收件人 · 署名证词许可', '我叫江泊。我同意把自己的署名证词和这张回执并卷公开；邻居的名字没有授权。', [6]),
      ],
      core: [0, 1, 2, 3, 6], leads: ['甲班发牌', '乙班发牌', '丙班发牌'],
      claims: ['以甲班沿浮桥线投递，七号窗收原信。', '以乙班沿浮桥线投递，七号窗收原信。', '以丙班沿浮桥线投递，七号窗收原信。'],
      contradiction: '重看浮桥开启与收桥两端；发牌是发出时刻，还要加上试绳计程才能判断抵窗。',
    },
  ];
  return { ...base, family: 'mystery', chapters, endings: [
    { name: '回执：窗号公开，姓名留白', detail: '你亲手把信交进七号窗，拿到收件人确认的回执。新的夜邮目录只恢复潮窗、班次和窗号；住户没有被重新写进公开索引。' },
    { name: '回执：本人签字，证词入卷', detail: '你亲手把信交进七号窗。江泊明确同意后，你把她的署名证词与回执并卷，公开可走的邮路；没有附上其他住户。' },
  ] };
}
