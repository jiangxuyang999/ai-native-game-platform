import type { GridChapter, GridSpec, Wave } from '../../../../../packages/runtime/src/campaign/spec.ts';

type GridBase = Omit<GridSpec, 'family' | 'chapters' | 'endings'>;
type Flavor = { feature: 0 | 1; setting: string; canonical: boolean };
const w = (hostile: Wave['hostile'], armor: Wave['armor'], signal: Wave['signal'], reverse: number, power: number): Wave =>
  ({ hostile, armor, signal, reverse, power });

// Each row is a hand-authored pair of tracks: surges / plated surges / civilian calls / reverse mask / watt delta.
function expeditions(): GridChapter[] {
  return [
    {
      name: '分线口', location: '河背巷外 · 三岔电轨', speaker: '学徒 禾灯',
      opening: '对面病房的灯还亮着！雷涌压过来了，死活别让线断掉！',
      closing: '病房那排窗一格格亮稳了。原来我们守的不是冰冷的护壳数字，是黑夜里喘着气的人。配电箱里还剩两套装备，挑一件带走。',
      slots: [[3, 8, 14], [4, 9, 15]], credits: 7, hull: [3, 3], losses: [1, 1], watts: 5,
      waves: [
        w([3, 2], [0, 0], [0, 0], 0, 0),
        w([5, 0], [1, 0], [0, 0], 0, -1),
        w([1, 5], [0, 1], [0, 0], 0, 0),
        w([4, 3], [1, 1], [0, 0], 0, 1),
      ],
      fork: { question: '出发去断桥前，随车带走哪箱器材？', options: [
        { name: '联供继电器', detail: '后续每波总供电 +1 W，电压骤降时也能多撑一座塔。' },
        { name: '护壳套件', detail: '常规轨道的护壳上限与容损额度 +1（零损红线不变）。' },
      ] },
    },
    {
      name: '断桥诊所', location: '悬桥东堤 · 临时病房', speaker: '值夜护士 周檐',
      opening: '窗底那根细线连着呼吸泵——电只要闪一下，人就没了！',
      closing: '呼吸泵稳稳响到天亮。周檐往车尾系了枚铜铃：「夜里先听见铃，才知道谁在等电。」她顺手塞给你一张夜市旧线图。',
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
      name: '铜铃夜市', location: '铃棚底下 · 沿街电槽', speaker: '卖铃的 阿绫',
      opening: '别乱开火！轨上飘来的紫环不是雷涌，是对面棚子发来的求救台呼！',
      closing: '每一波尾声都飘来同一句「借个道」。阿绫说井底下压着能拉远射程的宽频镜芯，可反接线会让下轨敌波掉头。',
      slots: [[2, 5, 10, 13, 17], [1, 6, 9, 13, 16]], credits: 13, hull: [5, 5], losses: [1, 2], watts: 8,
      waves: [
        w([4, 2], [1, 0], [0, 0], 0, 0),
        w([3, 3], [1, 0], [1, 0], 0, -1),
        w([2, 4], [0, 1], [0, 2], 0, -1),
        w([4, 3], [2, 1], [1, 1], 0, 0),
        w([5, 4], [1, 2], [1, 2], 0, 1),
      ],
      fork: { question: '折返闸封路了，绕哪条支线？', options: [
        { name: '下回声井 · 装宽频镜芯', detail: '应答台射程 +1 格；代价是后三站下轨的敌波方向全部反接。' },
        { name: '走维修栈 · 拿备用电荷', detail: '后三站开局电荷 +2，敌波入口保持原样。' },
      ] },
    },
    {
      name: '折返线', location: '回声井口 · 双头折返闸', speaker: '检修员 石榫',
      opening: '小心背后！闸门另一头也炸响了，今晚的雷会倒着杀回来！',
      closing: '风暴倒灌，那个倔强的呼号却还在喊「河背巷七号」。你划掉了旧手册上的「杂波干扰」——以前根本没人听过他们的声音。',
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
      name: '那是呼救声', location: '废中继所 · 七号窗旁线', speaker: '七号窗报话员',
      opening: '这里是七号窗！地图上早就把我们划掉了……求你借条线，让我们说句话！',
      closing: '七号窗终于听见了回音。现在摆着两张协议：港务厅想收归统一频道，邻站想各自独立应答。总闸前，你来拍板。',
      slots: [[1, 5, 8, 12, 16], [3, 6, 10, 14, 17]], credits: 16, hull: [6, 6], losses: [0, 2], watts: 10,
      waves: [
        w([3, 3], [1, 0], [1, 1], 0, -1),
        w([2, 3], [2, 1], [2, 1], 1, 0),
        w([4, 4], [1, 1], [1, 2], 2, 0),
        w([3, 1], [2, 0], [2, 2], 3, -2),
        w([4, 5], [2, 1], [2, 1], 0, 1),
        w([5, 4], [2, 2], [2, 2], 3, 0),
      ],
      fork: { question: '合上末站总闸前，把应答权交给谁？', options: [
        { name: '港务厅中央同频', detail: '末站所有友军台呼汇入上轨，末波供电 +2 W——必须死守上轨！' },
        { name: '两窗分站自治', detail: '两轨各守各的台呼、各保底 2 W；末波上轨敌波方向反转。' },
      ] },
    },
    {
      name: '双站交班', location: '潮门末站 · 两窗一厅', speaker: '老值守 佟辛',
      opening: '总闸交给你了。风暴再猛，只要听见有人喊，就让那束信号穿过去！',
      closing: '最后一串台呼冲破雷幕抵达终点。佟师傅没有关窗，只是笑着抹掉夜班表上自己的名字，把笔留在了暖灯底下。',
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
    if (part === 1) chapter.opening = chapter.opening.replace('窗底那根细线连着呼吸泵', main === 0 ? '上轨接的是呼吸泵' : '下轨接的是呼吸泵');
    if (setting) chapter.location = `${setting} · ${chapter.name}`;
    chapter.opening = `紧急指令：${main === 0 ? '上轨' : '下轨'}绝不能漏电！${chapter.opening}`;
    return chapter;
  });
  return { ...base, family: 'defense', chapters, endings: [
    { name: '一盏公频灯', detail: '最后一声台呼平安抵达港务厅，「借道」终于成了全港公开的应急频道。七号窗不再被当成杂波拦截，只是今夜之后，频道仍由厅里掌灯审核。' },
    { name: '两扇接班的窗', detail: '上下双轨稳稳交出了各自的回执。七号窗与断桥诊所学会了轮流验码，再也不用苦等港务厅点名——雷暴夜里，灯由彼此点亮。' },
  ] };
}
