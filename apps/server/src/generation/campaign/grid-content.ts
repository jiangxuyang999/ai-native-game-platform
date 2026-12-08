import type { GridChapter, GridSpec, Wave } from '../../../../../packages/runtime/src/campaign/spec.ts';

type GridBase = Omit<GridSpec, 'family' | 'chapters' | 'endings'>;
type Flavor = { feature: 0 | 1; setting: string; canonical: boolean };
const w = (hostile: Wave['hostile'], armor: Wave['armor'], signal: Wave['signal'], reverse: number, power: number): Wave =>
  ({ hostile, armor, signal, reverse, power });

// Each row is a hand-authored pair of tracks: surges / plated surges / civilian calls / reverse mask / watt delta.
function expeditions(): GridChapter[] {
  return [
    {
      name: '分线口', location: '河背巷外 · 三岔电轨', speaker: '学徒禾灯',
      opening: '档案舱响了三遍，佟师傅却盯着另一头的病房灯。她把两截电线递给我：「先看哪条线有波。两边都响就分开布，下一拨全挤一边，再想想是加塔，还是花同样的电荷强化一座塔。强化了也得多供电。」',
      closing: '档案回执都齐了。可病房那边的窗一格格亮过来，我才知道，舱里的护壳不是表上画的方块。配电柜里只够带走一箱东西。',
      slots: [[3, 8, 14], [4, 9, 15]], credits: 7, hull: [3, 3], losses: [1, 1], watts: 5,
      waves: [
        w([3, 2], [0, 0], [0, 0], 0, 0),
        w([5, 0], [1, 0], [0, 0], 0, -1),
        w([1, 5], [0, 1], [0, 0], 0, 0),
        w([4, 3], [1, 1], [0, 0], 0, 1),
      ],
      fork: { question: '去断桥前，随车带走哪箱器材？', options: [
        { name: '联供继电器', detail: '后续远征每波总供电 +1 W。遇到主电下陷，仍能多开一个应答台。' },
        { name: '护壳套件', detail: '后续远征中，允许受损的轨道护壳与允许损伤各 +1；零损轨仍须完好。' },
      ] },
    },
    {
      name: '断桥诊所', location: '悬桥东堤 · 临时病房', speaker: '值夜护士周檐',
      opening: '桥断了，备用线路从病房窗下经过。「下轨接的是呼吸泵，不能闪一下。」护士把手伸出窗外，指的是出口，不是暴雨扑来的那一头。',
      closing: '呼吸泵没停。周檐在车尾挂上一枚铜铃：「有时候先听见铃，才知道有人等电。」她给了我夜市的旧线图。',
      slots: [[2, 7, 11, 16], [3, 6, 12, 16]], credits: 11, hull: [5, 4], losses: [2, 0], watts: 7,
      waves: [
        w([3, 3], [0, 1], [0, 0], 0, 0),
        w([3, 5], [0, 0], [0, 0], 0, -2),
        w([5, 2], [2, 0], [0, 0], 0, -1),
        w([2, 4], [0, 2], [0, 0], 0, 0),
        w([4, 4], [1, 2], [0, 0], 0, 1),
      ],
    },
    {
      name: '铜铃夜市', location: '铃棚底下 · 沿街电槽', speaker: '卖铃的阿绫',
      opening: '七号摊把铜铃敲了两遍，轨上就多了一个紫环。那不像浪涌。试试用应答台先验码；穿甲塔不会打未验码的紫环，吸波塔可认不出谁是自己人。',
      closing: '每过一波，末尾都回同一句「借个道」。阿绫说那是对面棚子的台呼。井里还压着能读更远的镜芯，原图却没画井里的反接线。',
      slots: [[2, 5, 10, 13, 17], [1, 6, 9, 13, 16]], credits: 13, hull: [5, 5], losses: [1, 2], watts: 8,
      waves: [
        w([4, 2], [1, 0], [0, 0], 0, 0),
        w([3, 3], [1, 0], [1, 0], 0, -1),
        w([2, 4], [0, 1], [0, 2], 0, -1),
        w([4, 3], [2, 1], [1, 1], 0, 0),
        w([5, 4], [1, 2], [1, 2], 0, 1),
      ],
      fork: { question: '折返闸在施工，走哪条支路？', options: [
        { name: '下回声井，装宽频镜芯', detail: '后三区应答台射程 +1 格；井线反接，下轨每波入口与旧波谱互换。' },
        { name: '走维修栈，拿备用电荷', detail: '后三区开场电荷 +2；沿用旧波谱的入口，不额外反接。' },
      ] },
    },
    {
      name: '折返线', location: '回声井口 · 双头折返闸', speaker: '检修员石榫',
      opening: '石榫指着轨道两端：「闸后没有固定的左入口。你少给一瓦，先断的塔也会随着入口换边。每波开闸前抄一遍箭头。」',
      closing: '来波倒着走，呼号还是河背巷七号。把方向抄进手册之后，我把「干扰」两个字圈了起来：旧工单从没让我们去验过那个频道。',
      slots: [[2, 6, 9, 12, 16], [2, 5, 10, 14, 17]], credits: 14, hull: [6, 6], losses: [2, 2], watts: 9,
      waves: [
        w([4, 3], [1, 1], [0, 0], 1, 0),
        w([2, 5], [1, 1], [0, 1], 2, -2),
        w([4, 4], [1, 1], [1, 1], 3, 0),
        w([5, 2], [2, 0], [1, 0], 0, -2),
        w([3, 5], [1, 2], [0, 2], 2, 0),
        w([5, 4], [2, 2], [1, 1], 3, 1),
      ],
    },
    {
      name: '承认那是呼救', location: '废中继所 · 七号窗旁线', speaker: '七号窗报话员',
      opening: '「这里不在地图上。风暴盖住了门，要借你们的轨道喊一声。」紫环要原样到应答台再出站。可别为了送呼号就放装甲波进去。',
      closing: '七号窗的人听见我们答话了。港务会愿意专设一个频道；邻站想自己接线。两边都让我签字。该由谁来认出下一声敲门？',
      slots: [[1, 5, 8, 12, 16], [3, 6, 10, 14, 17]], credits: 16, hull: [6, 6], losses: [0, 2], watts: 10,
      waves: [
        w([3, 3], [1, 0], [1, 1], 0, -1),
        w([2, 3], [2, 1], [2, 1], 1, 0),
        w([4, 4], [1, 1], [1, 2], 2, 0),
        w([3, 1], [2, 0], [2, 2], 3, -2),
        w([4, 5], [2, 1], [2, 1], 0, 1),
        w([5, 4], [2, 2], [2, 2], 3, 0),
      ],
      fork: { question: '在末站合闸前，把应答权交给谁？', options: [
        { name: '港务厅中央同频', detail: '末站台呼全部并入上轨，末波追加 2 W。一个台站接所有来信，须保住汇入的一线。' },
        { name: '由两窗分站自治', detail: '末站台呼各走原轨；两线各保底 2 W。末波为分站接班，上轨入口也会互换。' },
      ] },
    },
    {
      name: '双站交班', location: '潮门末站 · 两窗一厅', speaker: '老值守佟辛',
      opening: '佟师傅把以前误记作浪涌的三份工单翻过来，背面写着回信的办法。「看看你一路带来的布线和两窗的约定。末波过完，听一听谁来替你值班。」',
      closing: '最后一串呼号穿出风暴。佟师傅没去关窗，她把夜班表上自己的名字擦掉，把笔搁到了灯下。',
      slots: [[2, 5, 9, 13, 16], [1, 5, 8, 12, 16]], credits: 17, hull: [6, 6], losses: [1, 1], watts: 11,
      waves: [
        w([4, 4], [1, 1], [2, 1], 0, -1),
        w([5, 2], [2, 1], [1, 2], 1, 0),
        w([2, 5], [1, 2], [2, 1], 2, 0),
        w([5, 5], [1, 1], [1, 1], 3, -1),
        w([4, 3], [2, 2], [2, 2], 0, 0),
        w([3, 4], [2, 2], [2, 1], 2, -2),
        w([5, 5], [2, 2], [2, 2], 3, 0),
      ],
    },
  ];
}

export function buildGridCampaign(base: GridBase, flavor: Flavor): GridSpec {
  const setting = flavor.setting.replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, '').trim().slice(0, 20).replace(/\p{Cs}$/u, '').trim();
  const chapters = expeditions().map((chapter, part) => {
    if (base.difficulty === 'relaxed') chapter.credits += 2;
    if (flavor.canonical) return chapter;
    const main = flavor.feature, spare = main === 0 ? 1 : 0;
    chapter.losses[main] = 0;
    chapter.losses[spare] = Math.max(1, chapter.losses[spare]);
    if (part === 1 && main === 0) chapter.opening = chapter.opening.replace('下轨接的是呼吸泵', '上轨接的是呼吸泵');
    if (setting) chapter.location = `${setting} · ${chapter.name}`;
    chapter.opening = `调度单：${main === 0 ? '上轨' : '下轨'}护舱须零损。${chapter.opening}`;
    return chapter;
  });
  return { ...base, family: 'defense', chapters, endings: [
    { name: '一盏公频灯', detail: '上轨最后一声台呼抵达港务厅，「借道」被列成正式公频。七号窗的求救不再被拦；夜里谁能上这个频道，仍由厅里的下一班审核。' },
    { name: '两扇接班的窗', detail: '末波时上下两轨都交出了自己的回单。七号窗和诊所轮流验码，明晚不必等港务厅点名。佟师傅留下镜芯，把备用电池分给楼上楼下。' },
  ] };
}
