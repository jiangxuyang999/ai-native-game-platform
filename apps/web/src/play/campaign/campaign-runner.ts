import { advanceJourney, campaignStats, clearJourney, endingOf, launchJourney } from '../../../../../packages/runtime/src/campaign/journey.ts';
import type { CampaignCheckpoint, CampaignStats, Vote } from '../../../../../packages/runtime/src/campaign/journey.ts';
import type { CampaignSpec } from '../../../../../packages/runtime/src/campaign/spec.ts';
import { mountArchive } from './archive-view.ts';
import { mountGrid } from './grid-view.ts';
import { mountSail } from './sail-view.ts';
import type { Sheet } from '../art/sheets.ts';

export function startCampaign(canvas:HTMLCanvasElement,spec:CampaignSpec,initial:CampaignCheckpoint|null,bitmap:ImageBitmap|undefined,art:Sheet,
    report:(kind:'READY'|'STATE'|'END',stats:CampaignStats,checkpoint?:CampaignCheckpoint)=>void,fail:()=>void) {
  const doc=canvas.ownerDocument;
  doc.body.classList.add('campaign-frame');canvas.hidden=true;
  const make=<K extends keyof HTMLElementTagNameMap>(tag:K,cls:string,text?:string,id?:string)=>{
    const el=doc.createElement(tag);el.className=cls;if(text!==undefined)el.textContent=text;if(id)el.dataset.testid=id;return el;
  };
  const root=make('section','campaign-scene',undefined,'campaign-runner');root.dataset.family=spec.family;root.dataset.palette=spec.palette;root.dataset.art=spec.family==='adventure'?'harbor-v1':spec.family==='defense'?'rail-v1':'archive-v1';doc.body.append(root);
  let position=initial??launchJourney(), unmount:(()=>void)|undefined,token=0,closed=false;
  const dispatch=(p:CampaignCheckpoint)=>{
    if(p===position||closed)return;
    position=p;
    try { render();report(p.phase==='ending'?'END':'STATE',campaignStats(spec,p),p); } catch { fail(); }
  };
  function render() {
    const active=++token;
    unmount?.();unmount=undefined;
    const {part,phase,choices}=position, room=spec.chapters[part]!;
    root.dataset.phase=phase;root.dataset.part=String(part+1);
    const head=make('header','campaign-scene__head'), label=make('div','campaign-scene__label',
      `${spec.family==='adventure'?'航海日志':spec.family==='defense'?'调度工单':'死信卷宗'} · ${String(part+1).padStart(2,'0')} / ${String(spec.chapters.length).padStart(2,'0')}`,'campaign-chapter');
    if(bitmap&&spec.family!=='adventure'){
      const badge=make('canvas','campaign-scene__badge',undefined,'campaign-emblem');badge.width=32;badge.height=32;
      badge.setAttribute('aria-label',spec.family==='defense'?'玩家的调度徽记':'玩家的调查员徽记');
      const factor=30/Math.max(bitmap.width,bitmap.height),w=bitmap.width*factor,h=bitmap.height*factor;
      badge.getContext('2d')?.drawImage(bitmap,(32-w)/2,(32-h)/2,w,h);label.prepend(badge);
    }
    const title=make('h2','campaign-scene__title',room.name,'campaign-chapter-title');
    head.append(label,title,make('p','campaign-scene__where',`${room.location} / ${room.speaker}`));
    const body=make('section','campaign-scene__body');root.replaceChildren(head,body);
    if(phase==='chapter'){
      head.append(make('p','campaign-scene__story',room.opening));
      const clear=()=>{if(active===token)dispatch(clearJourney(spec,position));};
      unmount=spec.family==='adventure'?mountSail(body,spec,part,choices,clear,bitmap,art):
        spec.family==='defense'?mountGrid(body,spec,part,choices,clear,art):mountArchive(body,spec,part,choices,clear,art);
      return;
    }
    const pane=make('div','campaign-scene__resolution');body.append(pane);
    if(phase==='ending'){
      const index=endingOf(spec,choices), end=spec.endings[index]!;
      const card=make('article','campaign-scene__ending',undefined,'campaign-ending');card.dataset.ending=String(index);
      card.append(make('div','campaign-scene__label','战役完成 · TERMINUS'),make('h3','campaign-scene__title',end.name),
        make('p','campaign-scene__story',room.closing),make('p','campaign-scene__story',end.detail));pane.append(card);return;
    }
    pane.append(make('div','campaign-scene__label','本章完成 · 章间交接','campaign-interlude'),make('p','campaign-scene__story',room.closing));
    function next(vote?:Vote){if(active===token)dispatch(advanceJourney(spec,position,vote));}
    if(room.fork){
      pane.append(make('h3','campaign-scene__title',room.fork.question));
      const options=make('div','campaign-scene__choices');pane.append(options);
      for(const vote of [0,1] as const){
        const option=room.fork.options[vote], b=make('button','campaign-command',undefined,`campaign-choice-${vote}`);b.type='button';
        b.append(make('strong','',option.name),make('span','',option.detail));b.onclick=()=>next(vote);options.append(b);
      }
    }else{
      const b=make('button','campaign-command','前往下一章','campaign-next');b.type='button';b.onclick=()=>next();pane.append(b);
    }
  }
  render();report('READY',campaignStats(spec,position));
  return ()=>{closed=true;unmount?.();root.remove();};
}
