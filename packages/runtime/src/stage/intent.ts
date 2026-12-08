import type { GameGenre, GameLength, GamePreferences } from '@starport/contracts';

export type GenreDecision = { genre:GameGenre; source:'selected'|'stated'|'inferred'|'default'; length?:GameLength; error?:'conflict'|'unsupported' };
// Keep the intent vocabulary wider than the families that can actually be built and played.
export const creatableGenres: readonly GameGenre[] = ['arcade','adventure','defense','mystery','rogue'];
export const genreLabels:Record<GameGenre,string> = {arcade:'街机挑战',adventure:'俯视探索 RPG',defense:'布塔守线',mystery:'找线索破案',puzzle:'推箱解谜',rogue:'波次生存肉鸽'};
export function splitIdea(text:string) {
  const normalized=text.normalize('NFKC').trim();
  const match=normalized.match(/^[「『“"]([^」』”"\n]{1,42})[」』”"]\s*[：:]?/u);
  return {title:match?.[1]?.trim(),text:normalized.slice(match?.[0].length??0).trim()||match?.[1]||''};
}
export function proposeGenre(prompt:string,prefs:GamePreferences={}):GenreDecision {
  const {text}=splitIdea(prompt);
  const terms=text.replace(/(?:不要|不做|不是|无需|不用)(?:真\s*)?(?:3d|三维|多人|联机|战斗|塔防|布塔|RPG|街机)/giu,'');
  const requested = /完整战役|长篇|全(?:部|篇|流程)?通关|完整(?:的)?(?:推理游戏|塔防|RPG|冒险)|从.{0,6}(?:开始|开场|开局).{0,8}(?:结局|通关)|从头玩到/u.test(terms);
  const chapterRequested = /(?:只|仅)(?:要|制作|做|生成|试玩|完成)?(?:一个|一款|游戏的)?(?:首章|第一章)|先做(?:一个|游戏的)?(?:首章|第一章)|(?:首章|第一章)试玩/u.test(terms);
  const unsupported=/\b3d\b|三维|联机|多人|开放世界|赛车|大逃杀|(?:\d+|[一二两三四五六七八九十]+)\s*(?:个?小时|h\b)|平台跳跃|放置挂机|挂机游戏|增量游戏|卡牌构筑|开放经营|实时对战|(?:[5-9]|[1-9]\d+)\s*分钟/u.test(terms.toLowerCase());
  const stated=(['arcade','adventure','defense','mystery','puzzle','rogue'] as const).filter(g=>({arcade:/街机/u,
    adventure:/\bRPG\b|角色扮演|俯视探索|动作冒险/iu, defense:/塔防/u,mystery:/推理游戏|互动调查|刑侦|物证调查/u,puzzle:/推箱|仓库谜题/u,rogue:/肉鸽|幸存者玩法|[Rr]oguelite|[Rr]oguelike/u})[g].test(terms));
  const arcade=/[0-9零〇一二两三四五六七八九十]+\s*秒/u.test(terms)&&/(?:收集|集齐|拾取|捡|取|拿).{0,12}星|(?:躲|闪避|避开).{0,16}(?:碎片|陨石|障碍)|(?:坚持|生存|存活|撑过).{0,14}秒/u.test(terms);
  const mechanical:GameGenre[]=[];
  if(/布塔|防御塔|布防|怪物波次|守住两路|来波|守住.{0,6}(?:轨|线)|[二两三四五六2-6]\s*波.{0,8}(?:敌人|杂波|敌袭)/u.test(terms))mechanical.push('defense');
  if(/查案|查证物|证据|物证|推理|时刻表|口供|分拣钟|对时|校准钟|机戳|邮戳|离栈簿/u.test(terms))mechanical.push('mystery');
  if(/把.{0,8}推(?:到|进|上).{0,7}(?:标记|槽|方格|位置)/u.test(terms))mechanical.push('puzzle');
  if(arcade)mechanical.push('arcade');
  if(!mechanical.length&&/护送|运送|送货|送到|打怪|击败|恢复供电|点亮|探索|探险|俯视|桥塌/u.test(terms))mechanical.push('adventure');
  const candidates=stated.length?stated:mechanical;
  const inferred=candidates[0];
  const genre=prefs.genre??inferred??'adventure';
  const source=prefs.genre?'selected':stated.length?'stated':inferred?'inferred':'default';
  const length=prefs.length??(chapterRequested?'chapter':requested || genre==='rogue'?'campaign':undefined);
  const mismatch=!!prefs.genre&&!!inferred&&!candidates.includes(prefs.genre);
  return {genre,source,...(length?{length}:{}),...(unsupported || genre!=='rogue'&&/射击/u.test(terms) || length==='campaign'&&genre==='arcade' ? {error:'unsupported' as const}
    : mismatch || length==='chapter'&&(requested || genre==='rogue') || prefs.length==='campaign'&&chapterRequested || !prefs.genre && candidates.length > 1 ? {error:'conflict' as const}
    : !creatableGenres.includes(genre) ? {error:'unsupported' as const} : {})};
}

// Defaults for the interactive composer, not a reinterpretation of existing API jobs.
// Send the chosen length alongside the prompt so Worker and UI see the same scope.
export function prepareCreateIntent(prompt:string,prefs:GamePreferences) {
  const decision=proposeGenre(prompt,prefs);
  if(decision.error||decision.length||decision.genre==='arcade'||!prompt.trim())return {decision,preferences:prefs};
  const preferences:GamePreferences={...prefs,length:'campaign'};
  return {decision:proposeGenre(prompt,preferences),preferences};
}
