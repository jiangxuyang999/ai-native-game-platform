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
const move = 'WASD / 方向键';
const sailAction: Record<SailTask['op'], string> = {
  scan: '开到亮起的航标旁，按 Q 打探照灯。',
  tow: '贴近漂流小艇，按 E 抛缆拖带。',
  tune: '靠近测深柱，调齐潮尺后按 E。',
  take: '贴近电池架，按 E 拆下电池。',
  work: '靠近闸台，按 E 通电开闸。',
  clear: '靠近射程，按空格用波束轰退敌影。',
  dock: '开进亮灯泊位，按 E 靠岸。',
};
const rogueScene = {
  lunar: { place: '月背接驳坪', role: '最后留守的回收员', hook: '撤离船已经亮灯降落，可坪上的失控机群把气闸堵死了。杀出一条路，活着登船！' },
  glass: { place: '封存温室', role: '温室守夜人', hook: '失控巡检机把温室里所有活物都标成了污染——撑到顶窗撬开，保住最后一批种苗！' },
  yard: { place: '西侧废料场', role: '夜班回收员', hook: '半夜断电，废料场里的报废机甲自己站了起来。边打边捡废料改装，带全班杀出围墙！' },
} as const;

function openingLine(text: string) {
  const chars = Array.from(text);
  if (chars.length <= 54) return text;
  const excerpt = chars.slice(0, 54).join('');
  return excerpt.match(/^.*[。！？!?][」』”’]*/u)?.[0] ?? `${excerpt}…`;
}

// Use the verified rules and first scene, not catalog IDs or generated instructions.
// These are fresh-start briefs; Continue still belongs to the validated checkpoint.
export function billing(spec: PlaySpec): Billing {
  if (isRogue(spec)) return {
    ...rogueScene[spec.field], family: 'rogue', mark: 'NIGHT SHIFT', genre: '波次肉鸽', span: `${spec.waves.length} 波`,
    goal: `扛过 ${spec.waves.length} 波机群围攻，干掉终波监察机成功撤离。`,
    first: '武器会自动瞄准开火，你只管走位躲怪、贴近吸金色废料；险情按空格瞬间闪避。',
    controls: [key(move, '走位'), key('空格', '闪避冲刺'), ui('拖动画面', '触屏走位')],
    tip: '每过一波都能免费三选一强化，再去修配站花废料买武器、配核心，越打越爽。',
  };

  if (isCampaign(spec)) {
    const first = spec.chapters[0]!;
    if (spec.family === 'adventure') {
      const task = spec.chapters[0]!.tasks[0]!;
      return {
        place: first.location, family: spec.family, mark: 'TIDE LOG', genre: '航海探索', span: `${spec.chapters.length} 夜航程`, role: '夜班救援艇船长',
        hook: `浓雾锁港，无线电里断断续续传来求救声——「${openingLine(first.opening)}」`,
        goal: `开着探照灯在暗礁与迷雾里穿行，救船、开闸、迎战潮核，走完 ${spec.chapters.length} 夜航程。`,
        first: `第一件事「${task.title}」：${sailAction[task.op]}`,
        controls: [key(move, '掌舵'), key('Q', '探灯'), key('E', '互动/靠泊'), key('R', '收放缆'), key('空格', '发波束')],
        tip: '也能直接点海面上的亮标自动寻路；遇到潮尺调刻度按 [ / ]。',
      };
    }
    if (spec.family === 'defense') return {
      place: first.location, family: spec.family, mark: 'SWITCHYARD', genre: '双轨塔防', span: `${spec.chapters.length} 座电站`, role: '夜班双轨调度员',
      hook: `雷暴夜两道高架电轨同时告警——「${openingLine(first.opening)}」`,
      goal: '在上下双轨建塔并实时调配电力，挡住赤红雷涌，同时放行求救的友军紫环。',
      first: '先看轨边来敌预报，点地台「+」造塔，确认供电亮起后点「放行」开打！',
      controls: [ui('点地台 +', '建塔 / 升级'), ui('拨入 +1', '实时跨轨调电'), ui('放行', '开始本波')],
      tip: '看到紫色友军信号时，记得在入口放一座「应答台」先验码，别让吸波塔误伤自己人。',
    };
    const archive = spec.chapters[0]!;
    const clue = archive.clues.find(c => c.place === 0 && !c.interview && c.after.length === 0);
    return {
      place: first.location, family: spec.family, mark: 'DEAD LETTER OFFICE', genre: '物证推理', span: `${spec.chapters.length} 宗连环案`, role: '死信科调查员',
      hook: `一封反复被盖上「查无此街」的退件摆上了你的台灯桌——「${openingLine(first.opening)}」`,
      goal: '翻查卷宗原件、动手校准时钟和仪器、戳穿证词漏洞，把这封迟到的信亲手送到。',
      first: clue ? `先点桌上的「${clue.title}」翻看线索，凑齐原件后点仪器做检验。` : '先翻看桌上未封存的原件，线索会一步步把你引向真相。',
      controls: [ui('顶部标签', '切换现场'), ui('点/拖原件', '放检视灯下细看'), ui('证物台', '动手核验并结案')],
    };
  }

  if (isStage(spec)) {
    if (isDefense(spec)) {
      const room = spec.rooms[0]!;
      return {
        family: 'defense', mark: 'SIGNAL WATCH', genre: '布塔守线', span: '首章', place: room.name, role: '护运调度员',
        hook: `「${room.cargo}」正准备穿过双轨。`, goal: '守住全部波次，别让任何一条轨道护壳被打穿。',
        first: '看首波来敌，点灯座选塔布置，准备好就按空格开波。',
        controls: [key('方向键', '选槽'), key('1 / 2', '选塔'), key('Enter', '布置/撤回'), key('空格', '开波'), key('R', '换轨支援')],
      };
    }
    if (isMystery(spec)) {
      const room = spec.rooms[0]!;
      return {
        family: 'mystery', mark: 'CASE NOTES', genre: '现场调查', span: '首章', place: room.name, role: '现场调查员',
        hook: `「${room.subject}」的时间记录对不上号。`,
        goal: `收齐三件物证，查清「${room.stampLabel}」到底在「${room.departureLabel}」之前还是之后。`,
        first: '在校钟房按 F 翻开校钟签，照背面偏差拨准时钟，再按 E 记入卷宗。',
        controls: [key('1 / 2 / 3', '换现场'), key('F', '翻面'), key('方向键', '调拨盘/选行'), key('E', '记物证')],
      };
    }
    const room = spec.rooms[0]!;
    const task = {
      deliver: { goal: `把「${room.itemName}」送到「${room.exitName}」`, first: `走到补给箱旁按 E 拿起「${room.itemName}」。` },
      escort: { goal: `护送「${room.guideName}」抵达「${room.exitName}」`, first: `走到「${room.guideName}」身旁按 E 带上同行。` },
      clear: { goal: `清掉敌人后前往「${room.exitName}」`, first: '贴近敌人按空格挥击，看见蓄力就按 Shift 闪步躲开。' },
      restore: { goal: `拿回「${room.itemName}」去「${room.exitName}」修复设备`, first: `走到补给箱旁按 E 拾取「${room.itemName}」。` },
    }[room.goal];
    return {
      family: 'adventure', mark: 'FIELD NOTES', genre: '探索冒险', span: '首章', place: room.name, role: '外勤队员',
      goal: spec.rooms.length === 1 ? `${task.goal}。` : `逐区推进目标，先去${task.goal}。`,
      first: task.first, controls: [key(move, '移动'), key('E', '交互'), key('空格', '挥击'), key('Shift', '闪步'), ui('点地面', '移动')],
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
    family: 'arcade', mark: 'STARPORT ARCADE', genre: collect ? '限时收集' : '生存躲避', span: `${spec.durationSec} 秒`,
    place: '星环航道', role: '飞船驾驶员',
    hook: collect ? '星环散落着发光的星核，避开碎石把它们全部收入货舱！' : '碎石带正在合拢，稳住航向撑到倒计时归零！',
    goal: collect ? `${spec.durationSec} 秒内收齐 ${win.value} 颗星${damage ? `，别撞上${damage}` : ''}。` : `躲开${damage || '障碍'}，活着撑满 ${spec.durationSec} 秒！`,
    first: '点击画面后直接按方向键起飞。',
    controls: [key('方向键', '操控飞船'), ui('点按边缘', '触屏转向')],
  };
}
