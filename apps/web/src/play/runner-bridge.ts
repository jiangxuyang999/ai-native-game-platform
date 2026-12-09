import { freshRogue, rogueStats } from '../../../../packages/runtime/src/rogue/engine.ts';
import { isRogue } from '../../../../packages/runtime/src/rogue/spec.ts';
import { runnerScript, runnerScriptHash, runnerStyle, runnerStyleHash } from 'virtual:starport-runner';
import { arena, gameStats, initialGameState } from '../../../../packages/runtime/src/index.ts';
import { stageStep } from '../../../../packages/runtime/src/stage/adventure.ts';
import { expectedStageStart } from '../../../../packages/runtime/src/stage/checkpoint.ts';
import { parsePlayCheckpoint } from './play-checkpoint.ts';
import type { PlayCheckpoint } from './play-checkpoint.ts';
import { isCampaign } from '../../../../packages/runtime/src/campaign/spec.ts';
import { advanceJourney, campaignStats, clearJourney, launchJourney } from '../../../../packages/runtime/src/campaign/journey.ts';
import type { CampaignCheckpoint } from '../../../../packages/runtime/src/campaign/journey.ts';
import { isDefense, isStage } from '../../../../packages/runtime/src/stage/spec.ts';
import type { PlayArtifact } from './load-artifact.ts';
import { exact, runnerProtocol, validStats } from './runner-protocol.ts';
import type { Atmosphere, Hold, Init, PlayStats } from './runner-protocol.ts';

const csp = [
  "default-src 'none'", `script-src 'sha256-${runnerScriptHash}'`, "script-src-attr 'none'",
  `style-src 'sha256-${runnerStyleHash}'`, "style-src-attr 'none'", "img-src 'none'", "connect-src 'none'", "worker-src 'none'",
  "frame-src 'none'", "object-src 'none'", "base-uri 'none'", "form-action 'none'",
].join('; ');

function frameDocument(parentOrigin: string): string {
  // The only interpolations are build-time constants and the real, escaped host
  // origin. Spec values and downloaded bytes never enter the HTML document.
  const origin = parentOrigin.replace(/[&<>"']/gu, ch => `&#${ch.charCodeAt(0)};`);
  return `<!doctype html><html lang="zh-CN" data-parent-origin="${origin}"><head><meta charset="utf-8">` +
    `<meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="referrer" content="no-referrer">` +
    `<style>${runnerStyle}</style></head><body><canvas id="arcade" width="${arena.width}" height="${arena.height}" ` +
    `tabindex="0" aria-label="游戏画布，方向键移动"></canvas><script>${runnerScript}</script></body></html>`;
}

function sameStats(a:unknown,b:unknown):boolean {
  if(a===b)return true;
  if(!a||!b||typeof a!=='object'||typeof b!=='object')return false;
  if(Array.isArray(a)||Array.isArray(b))return Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((v,i)=>sameStats(v,b[i]));
  const values=b as Record<string,unknown>,keys=Object.keys(a);
  return keys.length===Object.keys(values).length && keys.every(k=>Object.hasOwn(values,k)&&sameStats((a as Record<string,unknown>)[k],values[k]));
}

type Phase = 'frame' | 'binding' | 'init' | 'ready' | 'ended' | 'closed';
export function mountRunner(container: HTMLElement, artifact: PlayArtifact, callbacks: {
  onReport: (kind: 'READY' | 'STATE' | 'END', stats: PlayStats) => void;
  onAtmosphere: (cue: Atmosphere) => void;
  onFailure: () => void;
  initialCheckpoint:PlayCheckpoint|null;
  onCheckpoint: (save:PlayCheckpoint)=>void;
}) {
  const frame = document.createElement('iframe');
  frame.title = '游戏画面';
  frame.dataset.testid = 'play-runner';
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.setAttribute('referrerpolicy', 'no-referrer');
  frame.setAttribute('allow', "camera 'none'; microphone 'none'; geolocation 'none'; payment 'none'; fullscreen 'none'");
  const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
  const { port1, port2 } = new MessageChannel();
  let transferred = false;
  let phase: Phase = 'frame';
  let seq = -1;
  let elapsed = 0;
  let lastChapter = 0;
  const beginning=callbacks.initialCheckpoint;
  let journey:CampaignCheckpoint=beginning?.kind==='campaign'?beginning:launchJourney();
  const timer = window.setTimeout(fail, 8_000);

  function destroy() {
    if (phase === 'closed') return;
    phase = 'closed';
    clearTimeout(timer);
    frame.removeEventListener('load', loaded);
    window.removeEventListener('message', bound);
    port1.removeEventListener('message', report);
    port1.removeEventListener('messageerror', fail);
    port1.close();
    if (!transferred) port2.close();
    frame.remove();
  }

  function fail() {
    if (phase === 'closed') return;
    destroy();
    callbacks.onFailure();
  }

  function loaded() {
    if (phase !== 'frame' || !frame.contentWindow) return fail();
    phase = 'binding';
    try {
      // The iframe element can keep focus across srcdoc navigation while its
      // newly loaded browsing context has not yet received keyboard focus.
      if (document.activeElement === frame) frame.contentWindow.focus();
      // Opaque srcdoc cannot be addressed by an origin string; this first
      // message has no game data and targets only this exact WindowProxy.
      frame.contentWindow.postMessage({ kind: 'BIND', protocol: runnerProtocol, nonce }, '*', [port2]);
      transferred = true;
    } catch { fail(); }
  }

  function bound(event: MessageEvent<unknown>) {
    const data = event.data;
    if (phase !== 'binding' || !event.isTrusted || event.source !== frame.contentWindow || event.origin !== 'null' || event.ports.length ||
        !exact(data, ['kind', 'protocol', 'nonce']) || data.kind !== 'BOUND' || data.protocol !== runnerProtocol || data.nonce !== nonce) return;
    window.removeEventListener('message', bound);
    phase = 'init';
    try {
      // Keep our verified copy so restarting never reuses a detached buffer.
      const playerPng = artifact.playerPng?.slice(0) ?? null;
      const message: Init = { kind: 'INIT', protocol: runnerProtocol, nonce, versionId: artifact.versionId, spec: artifact.spec, playerPng, checkpoint:callbacks.initialCheckpoint };
      port1.postMessage(message, playerPng === null ? [] : [playerPng]);
    } catch { fail(); }
  }

  function report(event: MessageEvent<unknown>) {
    if (phase !== 'init' && phase !== 'ready') return;
    const data = event.data;
    if (exact(data, ['kind', 'protocol', 'nonce']) && data.kind === 'FAIL' && data.protocol === runnerProtocol && data.nonce === nonce) return fail();
    const base=['kind','protocol','nonce','versionId','seq','stats'];
    if (exact(data, ['kind', 'protocol', 'nonce', 'versionId', 'paused', 'mood']) && data.kind === 'CUE') {
      if (phase !== 'ready' || event.ports.length || data.protocol !== runnerProtocol || data.nonce !== nonce || data.versionId !== artifact.versionId ||
          typeof data.paused !== 'boolean' || (data.mood !== 'play' && data.mood !== 'rest' && data.mood !== 'danger')) return fail();
      callbacks.onAtmosphere({ paused: data.paused, mood: data.mood }); return;
    }
    const hasSave=!!data&&typeof data==='object'&&Object.hasOwn(data,'checkpoint');
    if (event.ports.length || !exact(data,hasSave?[...base,'checkpoint']:base) ||
        data.protocol !== runnerProtocol || data.nonce !== nonce || data.versionId !== artifact.versionId || data.seq !== seq + 1 ||
        !validStats(data.stats, artifact.spec) || data.stats.elapsedMs < elapsed) return fail();
    const stats=data.stats,spec=artifact.spec;
    let checkpoint:PlayCheckpoint|undefined;
    if(isCampaign(spec)&&phase==='ready'&&!hasSave)return fail();
    if(hasSave&&isCampaign(spec)){
      if(phase!=='ready')return fail();
      checkpoint=parsePlayCheckpoint(data.checkpoint,spec);
      if(checkpoint?.kind!=='campaign'||!sameStats(stats,campaignStats(spec,checkpoint)))return fail();
      const next=journey.phase==='chapter'?clearJourney(spec,journey):advanceJourney(spec,journey,
        spec.chapters[journey.part]?.fork?checkpoint.choices.at(-1):undefined);
      if(next===journey||!sameStats(checkpoint,next)||data.kind!==(next.phase==='ending'?'END':'STATE'))return fail();
      journey=checkpoint;
    }else if(hasSave){
      if(phase!=='ready'||data.kind!=='STATE'||!isStage(spec)||!('chapter' in stats))return fail();
      checkpoint=parsePlayCheckpoint(data.checkpoint,spec);
      if(!checkpoint||checkpoint.kind==='campaign'||checkpoint.part+1!==stats.chapter||Math.round(checkpoint.tick*stageStep)>stats.elapsedMs)return fail();
      const checkpointElapsed=Math.round(checkpoint.tick*stageStep);
      if(checkpoint.kind==='adventure'&&(stats.chapter!==lastChapter+1||stats.event!=='start'||stats.elapsedMs-checkpointElapsed>67))return fail();
      if(checkpoint.kind==='defense') {
        if(!isDefense(spec)||!('defense' in stats)||checkpointElapsed!==stats.elapsedMs)return fail();
        const room=spec.rooms[checkpoint.part]!, {lane,bay}=checkpoint.selected;
        if(checkpoint.wave+1!==stats.defense.wave||checkpoint.phase!==stats.defense.phase||checkpoint.credits!==stats.defense.credits||
          checkpoint.score!==stats.score||checkpoint.relay!==stats.defense.relay||checkpoint.leaks.some((n,i)=>n!==stats.defense.leaks[i])||
          checkpoint.towers.length!==stats.defense.towers||stats.x!==room.bays[lane][bay]||stats.y!==room.laneRows[lane])return fail();
      }
      if(checkpoint.kind==='mystery'&&(!('mystery' in stats)||checkpointElapsed!==stats.elapsedMs||checkpoint.place!==stats.mystery.place||
          checkpoint.clockPinned!==stats.mystery.clockPinned||checkpoint.stampPinned!==stats.mystery.stampPinned||
          checkpoint.drawerOpen!==stats.mystery.drawerOpen||checkpoint.journalPinned!==stats.mystery.journalPinned||
          checkpoint.resolved!==(stats.mystery.phase==='resolved')))return fail();
    }
    if (phase === 'init') {
      const initial=isRogue(spec)?rogueStats(freshRogue(spec)):isCampaign(spec)?campaignStats(spec,journey):isStage(spec) ? expectedStageStart(spec,beginning?.kind==='campaign'?null:beginning) : gameStats(initialGameState(spec));
      if(data.kind!=='READY'||!sameStats(stats,initial))return fail();
      phase = isCampaign(spec)&&journey.phase==='ending'?'ended':'ready';
      clearTimeout(timer);
    } else {
      if (stats.elapsedMs <= elapsed || (data.kind === 'STATE' ? stats.result !== 'playing' : data.kind !== 'END' || stats.result === 'playing')) return fail();
      if (data.kind === 'END') phase = 'ended';
    }
    seq++;
    elapsed = stats.elapsedMs;
    if('chapter' in stats)lastChapter=stats.chapter;
    if(checkpoint)callbacks.onCheckpoint(checkpoint);
    callbacks.onReport(data.kind as 'READY' | 'STATE' | 'END', stats);
  }

  try {
    frame.addEventListener('load', loaded);
    window.addEventListener('message', bound);
    port1.addEventListener('message', report);
    port1.addEventListener('messageerror', fail);
    port1.start();
    frame.srcdoc = frameDocument(window.location.origin);
    container.append(frame);
    frame.focus({ preventScroll: true });
  } catch { fail(); }
  return { destroy, setPaused(paused: boolean) {
    if (phase !== 'ready') return;
    const command: Hold = { kind: 'HOLD', protocol: runnerProtocol, nonce, versionId: artifact.versionId, paused };
    try { port1.postMessage(command); } catch { fail(); }
  } };
}
