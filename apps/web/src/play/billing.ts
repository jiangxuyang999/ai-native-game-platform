import { isCampaign } from '../../../../packages/runtime/src/campaign/spec.ts';
import type { SailTask } from '../../../../packages/runtime/src/campaign/spec.ts';
import { isRogue } from '../../../../packages/runtime/src/rogue/spec.ts';
import { isDefense, isMystery, isStage } from '../../../../packages/runtime/src/stage/spec.ts';
import type { PlaySpec } from '../../../../packages/runtime/src/stage/spec.ts';

export type GameFamily = 'adventure' | 'defense' | 'mystery' | 'rogue' | 'arcade';
type Control = { input: string; action: string; keyboard?: true };
export type Billing = {
  family: GameFamily; mark: string; genre: string; span: string; place: string;
  role: string; hook?: string; goal: string; first: string; controls: readonly Control[]; tip?: string;
};

const key = (input: string, action: string): Control => ({ input, action, keyboard: true });
const ui = (input: string, action: string): Control => ({ input, action });
const move = '方向键 / WASD';
const sailAction: Record<SailTask['op'], string> = {
  scan: '驶近亮起的航标，按 Q 或点「探灯」。',
  tow: '驶近待援小艇，按 E 或点「接缆」。',
  tune: '驶近测深柱，把潮尺调到标柱刻度，再按 E 或点「校尺」。',
  take: '驶近电池架，按 E 或点「取电池」。',
  work: '驶近闸台，按 E 或点「送电」。',
  clear: '驶入射程，按空格或点「波束」驱离敌船。',
  dock: '驶入接收圈，按 E 或点「靠泊」。',
};
const rogueScene = {
  lunar: { place: '月背接驳坪', role: '月背打捞员', hook: '接驳船亮起舷灯，坪上的回收机却先醒了。' },
  glass: { place: '封存温室', role: '温室值守员', hook: '玻璃顶下亮起红灯，巡检机正朝苗床转来。' },
  yard: { place: '西侧废料场', role: '夜班回收员', hook: '起重臂停了，那堆废铁却在自己往前爬。' },
} as const;

function openingLine(text: string) {
  const chars = Array.from(text);
  if (chars.length <= 48) return text;
  const excerpt = chars.slice(0, 48).join('');
  return excerpt.match(/^.*[。！？!?][」』”’]*/u)?.[0] ?? `${excerpt}…`;
}

// Use the verified rules and first scene, not catalog IDs or generated instructions.
// These are fresh-start briefs; Continue still belongs to the validated checkpoint.
export function billing(spec: PlaySpec): Billing {
  if (isRogue(spec)) return {
    ...rogueScene[spec.field], family: 'rogue', mark: 'NIGHT SHIFT', genre: '波次肉鸽', span: `${spec.waves.length} 波`,
    goal: `撑到第 ${spec.waves.length} 波，并在终波倒计时结束前击破监察机。`,
    first: '先横向走位，别迎面撞上来敌；武器自动攻击，腾出空当再靠近废料拾取。',
    controls: [key(move, '走位'), key('空格', '闪避'), ui('拖动画布 / 闪避按钮', '触屏操作')],
    tip: '每次过波后，先从三项免费强化中选一项，再进修配站用废料买装备，最后点「出闸」进入下一波。',
  };

  if (isCampaign(spec)) {
    const first = spec.chapters[0]!;
    const scene = { place: first.location, hook: openingLine(first.opening) };
    if (spec.family === 'adventure') {
      const task = spec.chapters[0]!.tasks[0]!;
      return {
        ...scene, family: spec.family, mark: 'TIDE LOG', genre: '航海冒险', span: `${spec.chapters.length} 航`, role: '救援船船长',
        goal: `沿航标逐项完成航令，每航安全靠泊，走完 ${spec.chapters.length} 航。`,
        first: `首条航令「${task.title}」：${sailAction[task.op]}`,
        controls: [key(move, '掌舵'), key('Q', '探灯'), key('E', '应答'), key('[ / ]', '调潮尺'), key('R', '收放缆'), key('空格', '发波束')],
        tip: '也可轻点航标靠近；触屏的潮尺、缆绳和波束在「⋯」船具里。',
      };
    }
    if (spec.family === 'defense') return {
      ...scene, family: spec.family, mark: 'SWITCHYARD', genre: '双轨塔防', span: `${spec.chapters.length} 站`, role: '双轨调度员',
      goal: '守完每站所有波次，两轨漏敌不能超限；遇到友军台呼，须验码后安全放行。',
      first: '看两轨的入闸预报，点轨旁「＋」选地台，装好塔并确认有电，再点「放行第 1 波」。',
      controls: [ui('点地台', '造塔 / 强化'), ui('拨入 +1', '把电拨给该轨'), ui('放行', '启动来波')],
      tip: '有友军台呼时，把应答台接在入口一侧，让友军先验码，再经过火力塔。',
    };
    const archive = spec.chapters[0]!;
    const clue = archive.clues.find(c => c.place === 0 && !c.interview && c.after.length === 0);
    return {
      ...scene, family: spec.family, mark: 'DEAD LETTER OFFICE', genre: '物证推理', span: `${spec.chapters.length} 案`, role: '档案调查员',
      goal: '逐案核验原件并提交有证据的结论；终案送达原信、归档回执才通关。',
      first: clue ? `在「${archive.places[0]}」点开「${clue.title}」，读完再沿线索找下一件原件。` : '从现场未封存的原件查起；封存件会告诉你缺什么。',
      controls: [ui('点现场标签', '换现场'), ui('点原件 / 拖到检视灯', '翻查入卷'), ui('证物台 → 裁决卷夹', '核验后提交')],
    };
  }

  if (isStage(spec)) {
    if (isDefense(spec)) {
      const room = spec.rooms[0]!;
      return {
        family: 'defense', mark: 'SIGNAL WATCH', genre: '布塔守线', span: '首章', place: room.name, role: '护运调度员',
        hook: `「${room.cargo}」要从双轨过站。`, goal: '守完各防区的波次，两轨的护壳都不能耗尽。',
        first: '看首波两轨的来敌数，点一个需要守的灯座，选塔后点「布置」，再启动波次。',
        controls: [key('方向键', '选槽'), key('1 / 2', '选塔'), key('Enter', '布置 / 撤回'), key('空格', '开波 / 下一防区'), key('R', '支援换轨')],
      };
    }
    if (isMystery(spec)) {
      const room = spec.rooms[0]!;
      return {
        family: 'mystery', mark: 'CASE NOTES', genre: '现场调查', span: '首章', place: room.name, role: '现场调查员',
        hook: `「${room.subject}」的机戳不能直接和${room.journal}对时。`,
        goal: `每案记齐三件物证，核实「${room.stampLabel}」在「${room.departureLabel}」之前还是之后。`,
        first: '在校钟房按 F 或点校钟签翻面，照背面的快慢调拨盘，再记录校钟签。',
        controls: [key('1 / 2 / 3', '换现场'), key('F', '翻面'), key('方向键', '调偏差 / 选行'), key('E', '记录物证')],
      };
    }
    const room = spec.rooms[0]!;
    const task = {
      deliver: { goal: `带「${room.itemName}」到「${room.exitName}」交接`, first: `走到标记的补给箱旁，按 E 或点「交互」拾取「${room.itemName}」。` },
      escort: { goal: `护送「${room.guideName}」到「${room.exitName}」`, first: `先走到「${room.guideName}」身边，按 E 或点「交互」让对方跟随。` },
      clear: { goal: `清除本区敌人，再到「${room.exitName}」交互`, first: '先靠近一名敌人，按空格或点「挥击」；看到蓄力就闪步躲开。' },
      restore: { goal: `取回「${room.itemName}」，到「${room.exitName}」交互恢复设备`, first: `先靠近标记的补给箱，按 E 或点「交互」拾取「${room.itemName}」。` },
    }[room.goal];
    return {
      family: 'adventure', mark: 'FIELD NOTES', genre: '探索冒险', span: '首章', place: room.name, role: '外勤队员',
      goal: spec.rooms.length === 1 ? `${task.goal}。` : `逐区完成任务并在出口交互。第一处要${task.goal}。`,
      first: task.first, controls: [key(move, '移动'), key('E', '近处交互'), key('空格', '挥击'), key('Shift', '闪步'), ui('点地面', '移动')],
    };
  }

  const { entities, onTouch, win } = spec;
  const collect = win.when === 'scoreAtLeast';
  function touchShapes(op: 'score' | 'damage') {
    const kinds = new Set(entities.filter(e => onTouch.some(r => r.op === op && e.id === r.entity)).map(e => e.kind));
    return [...kinds].map(kind => kind === 'pickup' ? '金色星星' : '紫色碎片').join('或');
  }
  const damage = touchShapes('damage');
  return {
    family: 'arcade', mark: collect ? 'STAR RUN' : 'NIGHT FLIGHT', genre: collect ? '街机收集' : '街机生存', span: `${spec.durationSec} 秒`,
    place: collect ? '拾光航线' : '穿越航线', role: '飞船驾驶员',
    goal: win.when === 'scoreAtLeast' ? `${spec.durationSec} 秒内拿到 ${win.value} 分即胜。` : `撑到 ${spec.durationSec} 秒倒计时结束即胜。`,
    first: collect ? `按方向键启动计时，移向落下的${touchShapes('score')}来得分。`
      : `按方向键起飞，${damage ? `看准落下的${damage}，先移到另一侧避开` : '等倒计时走完'}。`,
    controls: [key('方向键', '移动'), ui('拖动画布 / 按住屏幕方向键', '触屏移动')],
  };
}
