import type { JobDetail, JobEvent, JobStage } from './create-api.ts';

// Art selection is a role within plan, not a new server stage. Repair is not a required step.
export const stations = {
  plan: { title: '规划玩法', brief: '游戏目标与关卡大纲', product: '玩法大纲' },
  art: { title: '选用素材', brief: '实际用到的图集、角色与封面', product: '用料清单' },
  build: { title: '实现规则', brief: '把玩法变成可操作的关卡', product: '待测试的规则' },
  validate: { title: '游戏测试', brief: '规则检查或自动试玩的结果', product: '测试记录' },
  repair: { title: '按需返修', brief: '只处理测试发现的问题', product: '返修结果' },
  store: { title: '保存草稿', brief: '存稿后由你试玩、决定是否发布', product: '存稿回执' },
} as const;
type Station = keyof typeof stations;
type Tone = 'queued' | 'working' | 'delivered' | 'issue' | 'recorded';
export const stageStation = (stage: JobStage): Station => stage === 'done' ? 'store' : stage;
function stationOf(event: JobEvent): Station {
  return event.stage === 'plan' && event.role?.toLowerCase() === 'artdirector' ? 'art' : stageStation(event.stage);
}
function roleOf(event: JobEvent) {
  switch (event.role?.toLowerCase()) {
    case 'planner': return '玩法策划';
    case 'artdirector': return '美术指导';
    case 'builder': return '规则制作员';
    case 'reviewer': return '游戏测试员';
    case 'validator': return '规则检查员';
    case 'system': return '任务接待';
    case 'worker': return event.stage === 'validate' ? '规则检查员' : stageStation(event.stage) === 'store' ? '草稿管理员' : '制作服务';
    default: return '制作组';
  }
}
function outcomeOf(value: string): { tone: Tone; label: string } {
  switch (value) {
    case 'queued': return { tone: 'queued', label: '已排队' };
    case 'started': case 'running': return { tone: 'working', label: '已开工' };
    case 'ok': case 'succeeded': case 'repaired': return { tone: 'delivered', label: '已交付' };
    case 'error': case 'failed': case 'rejected': return { tone: 'issue', label: '未通过' };
    default: return { tone: 'recorded', label: '已记录' };
  }
}

// Project only known, bounded fields from the same parsed summaries as the diagnostics.
// Never dump an unknown object, ID or a truncated JSON string into the player-facing copy.
function fields(raw?: string): Record<string, unknown> {
  if (raw) try {
    const value: unknown = JSON.parse(raw);
    if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch { /* Older/truncated summaries still have the worker's plain-language event text. */ }
  return {};
}
const text = (v: unknown) => typeof v === 'string' && v.trim() && !/^(?:[\[{]|https?:\/\/|[\da-f]{8}-[\da-f]{4}-)/iu.test(v.trim())
  ? (v.trim().length > 150 ? `${v.trim().slice(0, 149)}…` : v.trim()) : undefined;
function list(value: unknown, separator = '、') {
  if (!Array.isArray(value)) return undefined;
  const items = value.map(text).filter(Boolean);
  return (items.length > 5 ? [...items.slice(0, 3), '…', items.at(-1)] : items).join(separator);
}
const count = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const artTerms: Record<string, string> = {
  'trusted-library': '平台素材库', 'platform-library': '平台素材库', procedural: '程序绘制',
  uploaded: '上传的角色图', player: '上传的角色图', builtin: '内置素材', none: '未使用上传角色图',
};
function artText(value: unknown) {
  const label = text(value);
  return label && (Object.hasOwn(artTerms, label) ? artTerms[label] : label);
}
function receipts(event: JobEvent, station: Station, tone: Tone): string[] {
  const s = fields(tone === 'working' || tone === 'queued' ? event.inputSummary : event.outputSummary);
  const facts: string[] = [];
  const add = (label: string, value?: string) => { if (value) facts.push(`${label}：${value}`); };
  const quantities = (pairs: [string, string][]) => pairs.filter(([key]) => count(s[key])).map(([key, unit]) => `${s[key]} ${unit}`).join(' · ');
  if (tone === 'queued') {
    if (count(s.promptChars)) add('收到创意', `${s.promptChars} 字`);
  } else if (tone === 'issue' || station === 'repair') {
    const wave = count(s.adjustedWave) ? s.adjustedWave : s.wave;
    if (count(wave)) add('涉及波次', `第 ${wave} 波`);
    if (count(s.chapter)) add('涉及关卡', `第 ${s.chapter} 章`);
    if (tone === 'delivered' && count(s.from) && count(s.to) && (s.adjustedField === 'stipend' || s.adjustedField === 'pulse')) {
      add(s.adjustedField === 'stipend' ? '保底资源' : '增援间隔', `${s.from} → ${s.to}`);
    }
  } else if (station === 'art') {
    if (tone === 'delivered') {
      add('选用套件', artText(s.kitLabel)); add('原创分轨配乐', text(s.scoreCue));
      add('素材来源', artText(s.assetSource)); add('玩家角色', artText(s.playerSlot));
      const cover = artText(s.coverArt), size = count(s.coverBytes) ? `${s.coverBytes.toLocaleString('zh-CN')} 字节` : undefined;
      if (cover) add('封面', size ? `${cover}（${size}）` : cover);
      else add('封面大小', size);
    } else if (tone === 'working' && typeof s.playerSlot === 'boolean') {
      add('角色要求', s.playerSlot ? '使用上传的角色图' : '使用默认角色');
    }
  } else if (station === 'plan' || (station === 'build' && tone === 'working')) {
    const seconds = count(s.durationSec) ? `${s.durationSec} 秒` : undefined;
    const goal = text(s.endCondition) ?? (s.win === 'surviveUntilEnd' ? (seconds ? `坚持 ${seconds}` : '坚持到倒计时结束')
      : s.win === 'scoreAtLeast' ? `${seconds ? `${seconds}内` : ''}达到${count(s.target) ? ` ${s.target} 分` : '目标分数'}` : undefined);
    // These are the planner's brief, not evidence that any assets were selected or tests passed.
    if (station === 'plan' && tone === 'delivered') {
      add('玩家循环', text(s.coreLoop)); add('关卡回报（按本作玩法）', text(s.payoff));
      add('计划验收画面', text(s.testPlay)); add('拟用配乐', text(s.scoreCue));
    }
    add('胜利条件', goal);
    if (station === 'build') {
      add('接手素材', artText(s.kitLabel));
      add('要做的关卡', quantities([['chapters', '章'], ['waves', '波'], ['rooms', '个场景']]));
      return facts; // Show what changed hands, not the planner's entire brief again.
    }
    add('规模', quantities([['chapters', '章'], ['waves', '波'], ['rooms', '个场景']]));
    add('玩法顺序', list(s.beats, ' → ')); add('创作约定', list(s.constraints));
    if (count(s.tide)) add('潮尺目标', `${s.tide} 格`);
    add('拟用素材', list(s.artKit) || artText(s.kitLabel)); // A proposal is not proof of selection.
    if (s.protectedLane === 'upper' || s.protectedLane === 'lower') add('优先保护', s.protectedLane === 'upper' ? '上轨' : '下轨');
    if (typeof s.clockDelta === 'number' && Number.isSafeInteger(s.clockDelta)) add('时钟偏差', s.clockDelta === 0 ? '无偏差' : `${s.clockDelta > 0 ? '快' : '慢'} ${Math.abs(s.clockDelta)} 分钟`);
  } else if (station === 'build') {
    add('规则候选', quantities([['chapters', '章'], ['waves', '波'], ['rooms', '个场景'], ['entities', '类实体'], ['rules', '条碰撞规则'], ['clueSources', '类证据来源']]));
    add('分支与结局', quantities([['forks', '处分支'], ['endings', '种结局']]));
    if (s.finalBoss === true) add('最后一波', '有首领战');
  } else if (station === 'validate' && tone === 'delivered') {
    add('实际检查', quantities([['paths', '条路线'], ['chapters', '章'], ['rooms', '个场景'], ['waves', '波'], ['rules', '条碰撞规则']]));
    if (s.bossDefeated === true) add('回放结果', '击败了终波首领');
    if (count(s.stationaryStopsAt) && s.stationaryStopsAt > 0) add('站桩反例', `停在第 ${s.stationaryStopsAt} 波`);
    add('操作与结局', quantities([['actions', '次操作'], ['verifiedActions', '次已验证操作'], ['endings', '种结局']]));
  } else if (station === 'store' && tone === 'delivered' && count(s.files)) add('已核对', `${s.files} 个草稿文件`);
  return facts;
}

export function productionRows(events: JobEvent[]) {
  let previousRole: string | undefined;
  return events.map(event => {
    const station = stationOf(event), role = roleOf(event), outcome = outcomeOf(event.outcome);
    const from = previousRole !== role ? previousRole : undefined;
    previousRole = role;
    return { event, station, role, from, ...outcome, facts: receipts(event, station, outcome.tone) };
  });
}
export type ProductionRow = ReturnType<typeof productionRows>[number];
export function stationCards(rows: ProductionRow[], status?: JobDetail['status']) {
  const ended = status === 'succeeded' || status === 'failed';
  return (Object.keys(stations) as Station[]).map(id => {
    const last = rows.findLast(row => row.station === id);
    const label = last ? ended && last.tone === 'working' ? '未见交付' : last.label
      : id === 'repair' ? ended ? '无返修记录' : '仅在需要时' : ended ? '没有记录' : '等待记录';
    // 'done' acknowledges the draft ID. Its human receipt is the preceding store delivery.
    const receipt = last?.event.stage === 'done' ? rows.findLast(row => row.event.stage === 'store' && row.tone === 'delivered') ?? last : last;
    // Keep the work order on the board; longer outlines and constraints remain in the handoff log.
    const facts = receipt?.facts.slice(0, receipt.tone === 'delivered' ? 5 : 1) ?? [];
    return { id, ...stations[id], label, role: receipt?.role, facts, summary: facts[0] ?? last?.event.summary ?? stations[id].brief,
      tone: ended && last?.tone === 'working' ? 'recorded' : last?.tone ?? 'waiting' };
  });
}
