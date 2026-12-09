import { advanceJourney, campaignStats, clearJourney, endingOf, launchJourney } from '../../../../../packages/runtime/src/campaign/journey.ts';
import type { CampaignCheckpoint, CampaignStats, Vote } from '../../../../../packages/runtime/src/campaign/journey.ts';
import type { CampaignSpec } from '../../../../../packages/runtime/src/campaign/spec.ts';
import { mountArchive } from './archive-view.ts';
import { mountGrid } from './grid-view.ts';
import { mountSail } from './sail-view.ts';
import { artCell } from '../art/sheets.ts';
import type { Sheet } from '../art/sheets.ts';

const routes = {
  adventure: { unit: '航', log: '随船电台', reach: '靠岸', departure: '解缆，驶往', seal: '航海印记', next: '下一处泊位', memory: '带上船的选择', epilogue: '灯塔回信', index: 0 },
  defense: { unit: '站', log: '沿线电讯', reach: '抵站', departure: '接通', seal: '通车印记', next: '下一座中继站', memory: '一路接通的线路', epilogue: '末班来电', index: 2 },
  mystery: { unit: '案', log: '调查手记', reach: '结案', departure: '翻开', seal: '归档印记', next: '下一宗卷宗', memory: '写进卷宗的决定', epilogue: '最后一封信', index: 1 },
} as const;

export function startCampaign(canvas: HTMLCanvasElement, spec: CampaignSpec, initial: CampaignCheckpoint | null, bitmap: ImageBitmap | undefined, art: Sheet,
  report: (kind:'READY'|'STATE'|'END', stats:CampaignStats, checkpoint?:CampaignCheckpoint) => void, fail: () => void) {
  const doc = canvas.ownerDocument, route = routes[spec.family];
  doc.body.classList.add('campaign-frame'); canvas.hidden = true;
  const make = <K extends keyof HTMLElementTagNameMap>(tag:K, cls:string, text?:string, id?:string) => {
    const el = doc.createElement(tag); el.className = cls;
    if (text !== undefined) el.textContent = text;
    if (id) el.dataset.testid = id;
    return el;
  };
  const root = make('section', 'campaign-scene', undefined, 'campaign-runner');
  root.dataset.family = spec.family; root.dataset.palette = spec.palette;
  root.dataset.art = { adventure:'harbor-v1', defense:'rail-v1', mystery:'archive-v1' }[spec.family]; doc.body.append(root);
  let position = initial ?? launchJourney(), unmount: (() => void) | undefined, token = 0, closed = false;
  function dispatch(next: CampaignCheckpoint) {
    if (next === position || closed) return;
    position = next;
    try { render(true); report(next.phase === 'ending' ? 'END' : 'STATE', campaignStats(spec, next), next); } catch { fail(); }
  }
  function collected() {
    const taken = spec.chapters.slice(0, position.part).flatMap(ch => ch.fork ? [ch.fork] : []);
    return position.choices.map((vote, i) => taken[i]!.options[vote].name);
  }
  function routeList(choices: string[]) {
    const list = make('ul', 'campaign-scene__keepsakes', undefined, 'campaign-keepsakes');
    list.setAttribute('aria-label', route.memory);
    for (const name of choices) list.append(make('li', '', name));
    return list;
  }
  function stamp() {
    const seal = make('canvas', 'campaign-scene__seal'); seal.width = seal.height = 116; seal.setAttribute('aria-hidden','true');
    const c = seal.getContext('2d');
    if (c) {
      c.strokeStyle = '#d1b782'; c.lineWidth = 1.5; c.setLineDash([2,5]);
      c.beginPath(); c.arc(58,58,53,0,Math.PI*2); c.stroke(); c.setLineDash([]);
      artCell(c, art, route.index, 58, 58, 80);
    }
    return seal;
  }
  function render(moveFocus: boolean) {
    const active = ++token;
    unmount?.(); unmount = undefined;
    const {part, phase, choices} = position, room = spec.chapters[part]!;
    root.dataset.phase = phase; root.dataset.part = String(part + 1);
    const head = make('header','campaign-scene__head');
    const label = make('span','campaign-scene__label', `${route.unit} ${String(part + 1).padStart(2,'0')} / ${String(spec.chapters.length).padStart(2,'0')}`, 'campaign-chapter');
    if (bitmap && spec.family !== 'adventure') {
      const badge = make('canvas','campaign-scene__badge',undefined,'campaign-emblem'); badge.width = badge.height = 32;
      badge.setAttribute('aria-label', spec.family === 'defense' ? '玩家的调度徽记' : '玩家的调查员徽记');
      const k = 30/Math.max(bitmap.width,bitmap.height), w = bitmap.width*k, h = bitmap.height*k;
      badge.getContext('2d')?.drawImage(bitmap,(32-w)/2,(32-h)/2,w,h); label.prepend(badge);
    }
    const title = make('h2','campaign-scene__title',room.name,'campaign-chapter-title');
    const log = make('details','campaign-scene__log',undefined,'campaign-log');
    log.append(make('summary','',route.log),make('div','campaign-scene__where',`${room.location} · ${room.speaker}`),make('p','campaign-scene__story',room.opening));
    if (choices.length && phase !== 'ending') log.append(routeList(collected()));
    head.append(label,title,log);
    const body = make('section','campaign-scene__body'); root.replaceChildren(head,body);
    if (phase === 'chapter') {
      const clear = () => { if (active === token) dispatch(clearJourney(spec,position)); };
      unmount = spec.family === 'adventure' ? mountSail(body,spec,part,choices,clear,bitmap,art) :
        spec.family === 'defense' ? mountGrid(body,spec,part,choices,clear,art) : mountArchive(body,spec,part,choices,clear,art);
      const curtain = make('aside','campaign-scene__curtain'); curtain.setAttribute('aria-hidden','true');
      curtain.append(
        make('small','',`第 ${String(part + 1).padStart(2,'0')} ${route.unit} · ${room.location}`),
        make('strong','',room.name),
        make('p','',`${room.speaker}：「${room.opening}」`),
      );
      body.append(curtain);
      if (moveFocus) body.querySelector<HTMLElement>('canvas[tabindex],button:not(:disabled)')?.focus({preventScroll:true});
      return;
    }
    const pane = make('div','campaign-scene__resolution'); body.append(pane);
    const letter = make('article',phase === 'ending' ? 'campaign-scene__ending' : 'campaign-scene__letter'); pane.append(letter);
    letter.append(stamp());
    if (phase === 'ending') {
      const index = endingOf(spec,choices), end = spec.endings[index]!;
      letter.dataset.testid = 'campaign-ending'; letter.dataset.ending = String(index);
      const name = make('h3','campaign-scene__headline',end.name); name.tabIndex = -1;
      letter.append(make('div','campaign-scene__label',`${route.epilogue} · 终章`),name,make('p','campaign-scene__letter-text',end.detail));
      const last = make('details','campaign-scene__memories'); last.append(make('summary','',route.memory),make('p','campaign-scene__story',room.closing),routeList(collected()));
      letter.append(last); if (moveFocus) name.focus({preventScroll:true}); return;
    }
    const next = spec.chapters[part+1]!;
    letter.append(make('div','campaign-scene__label',`${route.reach} · 第 ${part+1} ${route.unit}`,'campaign-interlude'),
      make('h3','campaign-scene__headline',room.fork?.question ?? `${route.next}：${next.name}`),
      make('p','campaign-scene__letter-text',room.closing));
    const go = (vote?: Vote) => { if (active === token) dispatch(advanceJourney(spec,position,vote)); };
    if (room.fork) {
      const options = make('div','campaign-scene__choices'); letter.append(options);
      for (const vote of [0,1] as const) {
        const option = room.fork.options[vote], b = make('button','campaign-command',undefined,`campaign-choice-${vote}`); b.type = 'button';
        b.append(make('strong','',option.name),make('span','',option.detail)); b.onclick = () => go(vote); options.append(b);
      }
    } else {
      const b = make('button','campaign-command campaign-command--go',`${route.departure}「${next.name}」 →`,'campaign-next'); b.type = 'button'; b.onclick = () => go(); letter.append(b);
    }
    if (moveFocus) letter.querySelector('button')?.focus({preventScroll:true});
  }
  render(false); report('READY',campaignStats(spec,position));
  return () => { closed = true; unmount?.(); root.remove(); };
}
