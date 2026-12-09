import {
  archiveAccess, archiveActionTestId, archiveClueBlock, archiveDispatchTimes, archiveSlots, archiveTime, startArchive, stepArchive,
} from '../../../../../packages/runtime/src/campaign/archive.ts';
import type { ArchiveAction, ArchiveSlot } from '../../../../../packages/runtime/src/campaign/archive.ts';
import type { Vote } from '../../../../../packages/runtime/src/campaign/journey.ts';
import type { ArchiveSpec, Clue } from '../../../../../packages/runtime/src/campaign/spec.ts';
import type { Sheet } from '../art/sheets.ts';
import { archiveKit, createDeskInput } from './archive-input.ts';
import { instrumentBench, instruments } from './archive-bench.ts';
import { briefingExcerpt, chapterBriefing } from './chapter-briefing.ts';

const serial = (i: number) => String(i + 1).padStart(2,'0');
type Desk = 'objects' | 'bench' | 'verdict';
const caseObjectives: Record<ArchiveSpec['chapters'][number]['instrument'], string> = {
  clock: '把封袋与离栈记在同一只钟上，查清时间先后。',
  overlay: '用两张潮图定位可投递的窗口，不把门牌当坐标。',
  weight: '核对袋重与交接签，查清原袋经过哪里。',
  lineage: '追查抄件出处，用独立旁证核对被抄写的结论。',
  imprint: '比对断墨与登记线，核验哪块印片能留下原印。',
  dispatch: '核准末班邮路，把原信送到收件窗并带回手签回执。',
};
function stock(clue: Clue) {
  if (clue.interview) return 'witness';
  if (/图|拓片|描片|玻片|素描/u.test(clue.title)) return 'tracing';
  if (/簿|册|表|名录|账|格|记录/u.test(clue.title)) return 'ledger';
  if (/袋|信|封/u.test(clue.title)) return 'sealed';
  return 'ticket';
}

export function mountArchive(parent: HTMLElement, spec: ArchiveSpec, part: number, choices: readonly Vote[], onClear: () => void, art?: Sheet): () => void {
  const votes = [...choices], room = spec.chapters[part]!, access = archiveAccess(room, votes), instrument = instruments[room.instrument];
  const originals = access.visible.filter(i => !room.clues[i]!.interview), required = [...new Set([...originals, ...room.core, ...access.required])];
  const doc = parent.ownerDocument, kit = archiveKit(doc, art), { el, press, prop } = kit;
  let state = startArchive(spec, part), closed = false, selected: number | undefined, notebookPage: number | undefined;
  let manual: Desk | undefined, verifiedNote = '', rejected: ArchiveSlot | undefined, showReport = false, introduced = false;
  const root = el('section','case-archive',undefined,'archive'); root.setAttribute('aria-label',`案卷 ${serial(part)}：${room.name}`);
  root.dataset.instrument = room.instrument; parent.append(root);
  const header = el('header','case-mast'), mast = el('div','case-mast__line'), phase = el('strong','case-phase'), count = el('span','case-count','', 'archive-count');
  mast.append(el('small','case-engrave',`案卷 ${serial(part)}`),phase,count);
  const nav = el('nav','case-tabs'); nav.setAttribute('aria-label','前往现场');
  function button(a: ArchiveAction, title: string, cls?: string) { return press(archiveActionTestId(a), title, () => act(a), cls); }
  const sites = archiveSlots.map(place => button({type:'visit',place},room.places[place],'case-site')); nav.append(...sites); header.append(mast,nav);
  const report = el('p','case-report','','archive-feedback'); report.setAttribute('role','status'); report.setAttribute('aria-atomic','true');
  header.append(report);
  const scroll = el('div','case-scroll'), workspace = el('div','case-workspace');
  const briefing = el('details','case-assignment',undefined,'archive-help'), briefTitle = el('summary','','调查员 · 委托与取证');
  const briefingState = chapterBriefing(briefing,briefTitle);
  briefing.append(briefTitle,
    el('strong','case-assignment__mission',caseObjectives[room.instrument],'archive-mission'),
    el('p','case-assignment__voice',`${room.speaker}　${briefingExcerpt(room.opening)}`),
    el('p','case-assignment__help','点开原件，或拖到检视灯下。入卷的纸可在随身卷夹重读。'),
    el('p','case-assignment__help',`原件齐了，到${room.places[0]}用${instrument.name}核验，再带检验签去复问、裁决。`));
  const lesson = el('p','case-margin',undefined,'archive-guide'); lesson.setAttribute('role','status');
  const folio = el('details','case-folio',undefined,'archive-notebook'), summary = el('summary'), pages = el('div','case-folio__pages'); folio.append(summary,pages);
  const footer = el('footer','case-footer'), hint = button({type:'hint'},'问个方向','case-link'), reset = el('details','case-reset');
  reset.append(el('summary','','重开本案…'),el('p','','仅清空本案原件和读数。'),button({type:'reset-case'},'确认重开','case-link')); footer.append(hint,reset);
  scroll.append(briefing,lesson,workspace,folio,footer); root.append(header,scroll); const input = createDeskInput(root,kit);
  const missingOriginal = () => originals.some(i=>!state.filed.includes(i));
  const readyVerdict = () => state.verified && required.every(i=>state.filed.includes(i));
  function desk(): Desk {
    if (manual) return manual;
    if (state.place===0 && !missingOriginal() && !state.verified) return 'bench';
    if (state.place===2 && readyVerdict()) return 'verdict';
    return 'objects';
  }
  function lead() {
    if (state.phase==='fact-locked' && state.handoff<3) { const place=state.handoff as ArchiveSlot; return {place,stage:'交接',line:`把原信送到${room.places[place]}。`}; }
    if (state.phase==='delivered'||state.phase==='cleared') return {place:state.place,stage:'回执',line:'核对手签回执，收入案卷。'};
    if (readyVerdict()) return {place:2 as const,stage:'裁决',line:state.place===2?'哪一项经得起原件和证词的对照？':`带检验签去${room.places[2]}裁决。`};
    if (!missingOriginal() && !state.verified) return {place:0 as const,stage:'对照',line:state.place===0?`把原件送上${instrument.name}。`:`带原件回${room.places[0]}。`};
    const ids=access.visible.filter(i=>!state.filed.includes(i)&&!archiveClueBlock(room,state,i));
    const next=ids.find(i=>room.clues[i]!.place===state.place)??ids[0];
    if(next===undefined) return {place:state.place,stage:'寻证',line:'翻查桌上的原件。'};
    const clue=room.clues[next]!, here=clue.place===state.place;
    return {place:clue.place,stage:clue.interview?'复问':'寻证',line:!here?`去${room.places[clue.place]}${clue.interview?'复问':'找原件'}。`:clue.interview?'出示检验签，听证人怎么说。':`翻查「${clue.title}」。`};
  }
  function act(value: ArchiveAction | readonly ArchiveAction[]) {
    if (closed) return;
    const actions: readonly ArchiveAction[] = Array.isArray(value) ? value : [value as ArchiveAction]; if (!actions.length) return;
    input.cancel();
    const active=doc.activeElement instanceof HTMLElement && root.contains(doc.activeElement)?doc.activeElement.dataset.testid:undefined;
    const before=state, oldDesk=desk();
    for (const a of actions) state=stepArchive(spec,part,votes,state,a);
    const a=actions.at(-1)!;
    rejected=undefined; showReport=state.feedback.kind==='gap'||state.feedback.kind==='contradiction'||a.type==='hint'||a.type==='verify'||a.type==='handoff'||a.type==='file-receipt';
    if (a.type==='visit') { selected=undefined; manual=undefined; scroll.scrollTop=0; }
    else if (a.type==='reset-case') {
      manual=undefined; selected=notebookPage=undefined; verifiedNote=''; reset.open=folio.open=false; scroll.scrollTop=0;
      introduced=false; briefingState.reset();
    } else if (a.type==='examine' && state.filed.includes(a.clue)) { selected=notebookPage=a.clue; manual=undefined; }
    else if (a.type==='reset-instrument') { verifiedNote=''; manual='bench'; selected=undefined; }
    else if (a.type==='verify' && state.verified && state.feedback.kind==='record') { verifiedNote=state.feedback.text; manual=undefined; selected=undefined; }
    else if (a.type==='submit') { if(state.feedback.kind==='contradiction') rejected=a.claim; if(state.feedback.kind==='gap') manual='objects'; }
    else if (a.type!=='hint') selected=undefined;
    if(!introduced && (state.filed.length>before.filed.length||state.verified&&!before.verified||state.phase!==before.phase)) {
      introduced=true; briefingState.advance();
    }
    render();
    if (desk()!==oldDesk || state.phase!==before.phase) scroll.scrollTop=0;
    if(active && (!doc.activeElement || doc.activeElement===doc.body)) {
      const again=root.querySelector<HTMLElement>(`[data-testid="${active}"]:not(:disabled):not([aria-disabled=true])`);
      (again && again.getClientRects().length ? again : sites[state.place])?.focus({preventScroll:true});
    }
    if (before.phase!=='cleared' && state.phase==='cleared') onClear();
  }
  function arrange(mode: Desk) { input.cancel(); manual=mode; selected=undefined; rejected=undefined; showReport=false; render(); scroll.scrollTop=0; }
  function putDown() { input.cancel(); selected=undefined; render(); }
  function sheet(id: number, fromNotebook=false) {
    const clue=room.clues[id]!, slip=el('article','case-reading',undefined,fromNotebook?undefined:'archive-reading'); slip.dataset.witness=String(clue.interview);
    const head=el('header','case-reading__head'); head.append(el('small','case-inktag',`${clue.interview?'证词':'原件'} ${serial(id)}`),el('strong','',clue.title));
    if(!fromNotebook) head.append(press('archive-put-down','放回',putDown,'case-link'));
    slip.append(head,el('p','',clue.note));return slip;
  }
  function ledger() {
    const pageIds=access.visible.filter(i=>state.filed.includes(i)); folio.hidden=!pageIds.length;
    summary.textContent=`随身卷夹　${pageIds.length} 件`; if(!folio.open)return;
    const current=notebookPage!==undefined&&pageIds.includes(notebookPage)?notebookPage:pageIds.at(-1);
    const tabs=el('div','case-page-tabs'); tabs.setAttribute('aria-label','翻到原件');
    for(const i of pageIds){const b=press(`archive-paper-${i}`,`${serial(i)} ${room.clues[i]!.title}`,()=>{notebookPage=i;ledger();pages.querySelector<HTMLElement>(`[data-testid="archive-paper-${i}"]`)?.focus({preventScroll:true});},'case-page');b.setAttribute('aria-pressed',String(i===current));tabs.append(b);}
    pages.replaceChildren(tabs);if(current!==undefined)pages.append(sheet(current,true)); if(verifiedNote)pages.append(el('p','case-lab-slip',verifiedNote));
  }
  folio.addEventListener('toggle',ledger);
  function proofSlip() { const slip=el('aside','case-lab-slip'); slip.append(el('strong','','检验签　'),doc.createTextNode(verifiedNote)); return slip; }
  function objects() {
    const table=el('section','case-table');
    if (art?.backdrop) {
      const bg=el('canvas','case-table__bg'); bg.width=art.backdrop.width; bg.height=art.backdrop.height; bg.setAttribute('aria-hidden','true');
      bg.getContext('2d')?.drawImage(art.backdrop,0,0);
      table.append(bg);
    }
    const light=el('div','case-inspection',undefined,'archive-inspection-mat');light.dataset.drop='inspect';light.setAttribute('aria-label','检视灯，放入原件以翻查');
    if(selected!==undefined && state.filed.includes(selected)) light.append(sheet(selected));
    else { light.append(el('span','case-loupe','',undefined),el('strong','','检视灯'),el('small','','把原件移到光下')); }
    table.append(light);
    const shelf=el('div','case-objects');shelf.setAttribute('role','group');shelf.setAttribute('aria-label',`${room.places[state.place]}的物证`);
    for(const i of access.visible.filter(i=>room.clues[i]!.place===state.place)) {
      const clue=room.clues[i]!, filed=state.filed.includes(i), block=archiveClueBlock(room,state,i), skin=stock(clue);
      const b=button({type:'examine',clue:i},'','case-object');b.dataset.stock=skin;b.dataset.sealed=String(!!block);b.dataset.filed=String(filed);
      b.setAttribute('aria-pressed',String(selected===i));b.setAttribute('aria-label',`${clue.interview?'出示原件复问':'翻查原件'}：${clue.title}${filed?'（已入卷）':block?'（封存，可询问缘由）':''}`);
      const item=el('span','case-object__shape');item.setAttribute('aria-hidden','true');
      if(skin==='sealed')item.append(prop(1,'case-envelope')); else if(skin==='witness')item.append(el('span','case-quotation','“')); else item.append(el('i','case-object__lines'));
      const ticket=el('span','case-object__label');ticket.append(el('small','',`${serial(i)}　${filed?'已入卷':block?'封存':clue.interview?'待复问':'原件'}`),el('strong','',clue.title));b.append(item,ticket);
      input.movable(b,clue.title,d=>d==='inspect',()=>act({type:'examine',clue:i}));shelf.append(b);
    }
    if(state.place===0) {
      const stand=el('div','case-station',undefined,'archive-instrument');
      const open=press('archive-open-instrument','',()=>{if(missingOriginal())act({type:'verify'});else arrange('bench');},'case-machine');
      open.setAttribute('aria-label',`操作${instrument.name}${missingOriginal()?'，查看缺少的原件':''}`);open.append(prop(instrument.tile,'case-machine__prop','archive-prop'),el('strong','case-machine__plate',instrument.name));stand.append(open);shelf.append(stand);
    }
    if(state.place===2) {
      const docket=press('archive-open-verdict','',()=>arrange('verdict'),'case-machine');docket.append(prop(3,'case-machine__prop'),el('strong','case-machine__plate','裁决卷夹'));shelf.append(docket);
    }
    table.append(shelf);return table;
  }
  function verdict() {
    const file=el('section','case-verdict',undefined,'archive-conclusions'), head=el('div','case-verdict__head');
    head.append(el('small','case-inktag','裁决页'),el('h3','','可以入卷的事实'),press('archive-put-away','回到桌面',()=>arrange('objects'),'case-link'));file.append(head);
    if(selected!==undefined)file.append(sheet(selected));
    if(verifiedNote)file.append(proofSlip());
    const claims=el('div','case-claims');for(const claim of archiveSlots) {
      const a:ArchiveAction={type:'submit',claim}, b=button(a,'','case-claim');b.dataset.rejected=String(rejected===claim);
      b.append(el('small','case-claim__mark',rejected===claim?'反证':['甲','乙','丙'][claim]),el('strong','',room.claims[claim]));
      input.movable(b,room.claims[claim],d=>d==='verdict',()=>act(a));claims.append(b);
    }
    const stamp=el('div','case-seal-slot','裁定印位 · 放入事实条', 'archive-verdict-seal');stamp.dataset.drop='verdict';file.append(claims,stamp);return file;
  }
  function dispatch() {
    const complete = state.phase === 'delivered' || state.phase === 'cleared';
    const tool = state.instrument;
    const panel = el('section', 'case-delivery', undefined, complete ? 'archive-receipt' : 'archive-delivery');
    if (tool.kind !== 'dispatch' || tool.slot === null) return panel;

    const { departure, arrival } = archiveDispatchTimes(room, tool.slot);
    const scope = votes[2] === 1 ? '路线 + 收件人本人授权的署名证词' : '仅公开路线，住户与证词留白';
    const heading = el('header', 'case-verdict__head');
    heading.append(
      el('small', 'case-inktag', complete ? '签收回执' : '末班邮路'),
      el('h3', '', complete ? '原信已抵窗' : '沿核准路线交接'),
    );
    panel.append(heading);
    panel.setAttribute('aria-label', complete ? '末案签收回执' : '末案邮路交接');

    const times = el('p', 'case-post-times', `${archiveTime(departure)} 发班 · ${archiveTime(arrival)} 抵窗 · ${scope}`, 'archive-handoff-read');
    panel.append(times);

    const route = el('div', 'case-post-route', undefined, 'archive-mail-route');
    route.dataset.handoff = String(state.handoff);
    route.dataset.phase = state.phase;
    route.setAttribute('role', 'group');
    route.setAttribute('aria-label', '死信科、浮桥岗、七号窗的实时邮路');

    const carryOn = () => {
      const next = state.handoff as ArchiveSlot;
      act([{ type: 'visit', place: next }, { type: 'handoff' }]);
    };
    const parcel = () => {
      const piece = press('archive-handoff', '', carryOn, 'case-post-parcel');
      piece.setAttribute('aria-label', '移动未拆原信到下一站');
      piece.append(el('span', 'case-post-envelope'), el('strong', '', '原信'));
      input.movable(piece, '蓝袋原信', target => target === 'delivery', carryOn);
      return piece;
    };

    if (!complete && state.handoff === 0) {
      const source = el('div', 'case-post-source');
      source.append(el('span', 'case-post-source__label', '案卷柜'), parcel());
      route.append(source);
    }

    for (const place of archiveSlots) {
      if (place > 0) {
        const leg = el('span', 'case-post-leg');
        leg.dataset.traveled = String(place <= state.handoff);
        route.append(leg);
      }

      const stop = el('div', 'case-post-stop');
      const reached = complete || place < state.handoff;
      const next = !complete && place === state.handoff;
      stop.dataset.filled = String(reached);
      stop.dataset.next = String(next);
      stop.setAttribute('aria-label', `${room.places[place]}${next ? '，原信下一交接站' : reached ? '，已完成' : ''}`);
      if (next) stop.dataset.drop = 'delivery';
      stop.append(
        el('span', 'case-post-marker', reached ? '✓' : String(place + 1)),
        el('strong', 'case-post-stop__name', room.places[place]),
      );
      if (!complete && state.handoff === place + 1) stop.append(parcel());
      if (next) stop.append(el('small', 'case-post-drop-hint', '接下一程'));
      if (complete && place === 2) stop.append(el('small', 'case-post-window', '收件窗已签收'));
      route.append(stop);
    }
    panel.append(route);

    if (state.phase === 'delivered') {
      const filing = el('div', 'case-post-filing');
      const signed = press('archive-file-receipt', '', () => act({ type: 'file-receipt' }), 'case-post-signed');
      signed.setAttribute('aria-label', '把七号窗手签回执放入案卷夹');
      signed.append(el('span', 'case-post-signed__stamp', '已签'), el('strong', '', '手签回执'));
      input.movable(signed, '手签回执', target => target === 'receipt', () => act({ type: 'file-receipt' }));
      const folder = el('div', 'case-post-folder', '案卷夹');
      folder.dataset.drop = 'receipt';
      filing.append(signed, folder);
      panel.append(filing);
    } else if (state.phase === 'cleared') {
      const filed = el('p', 'case-post-filed', '✓　签收回执已收入卷夹');
      filed.dataset.filed = 'true';
      panel.append(filed);
    }

    return panel;
  }
  function guidance(view: Desk): { step: string; line: string } | undefined {
    if (state.phase==='cleared') return;
    if (state.phase==='delivered') return {step:'receipt',line:'原信已签收。点手签回执，或拖入案卷夹；有了回执，这封信才算有去处。'};
    if (state.phase==='fact-locked') return {step:'handoff',line:`邮路核准 · ${state.handoff}/3 站。点原信，或拖到标出的下一站；不用拆封。`};
    if (view==='verdict') return {step:'verdict',line:readyVerdict()?'把检验签和证词放在一起读。点选或拖入一项事实：它不能比证据多说一步。':'裁决前先补齐原件、检验签与必要证词；材料不够，可以回现场。'};
    if (view==='bench') return; // The instrument itself names the next manipulation.
    if (!state.filed.length) return {step:'inspect',line:'先点桌上未封存的原件，或把它拖进检视灯。翻查后会自动入卷。'};
    if (state.verified && !readyVerdict()) return {step:'interview',line:'检验签已入卷。回访还没入卷的证人和旁证，用原件核对他们记得的事。'};
  }
  function render() {
    const guide=lead(), view=desk();root.dataset.phase=state.phase;root.dataset.desk=view;
    const step=guidance(view);lesson.hidden=!step;lesson.dataset.step=step?.step??'done';
    if(step&&lesson.textContent!==step.line)lesson.textContent=step.line;
    phase.textContent=guide.stage;count.textContent=`入卷 ${state.filed.length}/${access.visible.length}`;
    for(const [place,b] of sites.entries()){b.setAttribute('aria-pressed',String(place===state.place));b.dataset.next=String(place!==state.place&&place===guide.place);b.disabled=state.phase==='delivered'||state.phase==='cleared';}
    report.dataset.kind=state.feedback.kind;report.hidden=!showReport;report.textContent=state.feedback.text;
    const at=el('header','case-location'), label=el('h3','',room.places[state.place],'archive-location');
    at.append(label);if(state.phase==='investigate'&&view==='objects'||state.phase==='fact-locked') {
      if(guide.place!==state.place)at.append(press('archive-follow',`${guide.line.replace(/。$/u,'')}　›`,()=>act({type:'visit',place:guide.place}),'case-route-link'));
      else at.append(el('span','case-objective',guide.line));
    }
    workspace.replaceChildren(at);
    if(state.phase==='investigate') {
      if(access.note&&view==='objects'&&access.required.some(i=>room.clues[i]?.place===state.place&&!state.filed.includes(i)))workspace.append(el('p','case-branch',access.note,'archive-branch'));
      if(view==='bench') { if(selected!==undefined)workspace.append(sheet(selected));workspace.append(instrumentBench(kit,input,room,state,act,()=>arrange('objects'))); }
      else if(view==='verdict')workspace.append(verdict());else workspace.append(objects());
    } else if(room.instrument==='dispatch') workspace.append(dispatch()); else workspace.append(el('p','case-reading',room.closing));
    ledger();hint.hidden=state.phase!=='investigate';reset.hidden=state.phase==='delivered'||state.phase==='cleared';
  }
  render();return ()=>{if(!closed){closed=true;input.cancel();root.remove();}};
}
