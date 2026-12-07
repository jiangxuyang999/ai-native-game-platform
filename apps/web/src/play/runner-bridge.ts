import { runnerScript, runnerScriptHash, runnerStyle, runnerStyleHash } from 'virtual:starport-runner';
import { arena, gameStats, initialGameState } from '../../../../packages/runtime/src/index.ts';
import { adventureStats, initialAdventure } from '../../../../packages/runtime/src/stage/adventure.ts';
import { defenseStats, initialDefense } from '../../../../packages/runtime/src/stage/defense.ts';
import { initialMystery, mysteryStats } from '../../../../packages/runtime/src/stage/mystery.ts';
import { isDefense, isMystery, isStage } from '../../../../packages/runtime/src/stage/spec.ts';
import type { PlayArtifact } from './load-artifact.ts';
import { exact, runnerProtocol, validStats } from './runner-protocol.ts';
import type { Init, PlayStats } from './runner-protocol.ts';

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

type Phase = 'frame' | 'binding' | 'init' | 'ready' | 'ended' | 'closed';
export function mountRunner(container: HTMLElement, artifact: PlayArtifact, callbacks: {
  onReport: (kind: 'READY' | 'STATE' | 'END', stats: PlayStats) => void;
  onFailure: () => void;
}): () => void {
  const frame = document.createElement('iframe');
  frame.title = '隔离游戏画布';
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
      const message: Init = { kind: 'INIT', protocol: runnerProtocol, nonce, versionId: artifact.versionId, spec: artifact.spec, playerPng };
      port1.postMessage(message, playerPng === null ? [] : [playerPng]);
    } catch { fail(); }
  }

  function report(event: MessageEvent<unknown>) {
    if (phase !== 'init' && phase !== 'ready') return;
    const data = event.data;
    if (exact(data, ['kind', 'protocol', 'nonce']) && data.kind === 'FAIL' && data.protocol === runnerProtocol && data.nonce === nonce) return fail();
    if (event.ports.length || !exact(data, ['kind', 'protocol', 'nonce', 'versionId', 'seq', 'stats']) ||
        data.protocol !== runnerProtocol || data.nonce !== nonce || data.versionId !== artifact.versionId || data.seq !== seq + 1 ||
        !validStats(data.stats, artifact.spec) || data.stats.elapsedMs < elapsed) return fail();
    const stats = data.stats;
    if (phase === 'init') {
      const spec=artifact.spec;
      const initial=isStage(spec) ? isDefense(spec) ? defenseStats(spec,initialDefense(spec))
        : isMystery(spec) ? mysteryStats(initialMystery()) : adventureStats(initialAdventure(spec))
        : gameStats(initialGameState(spec));
      if ('defense' in initial && (!('defense' in stats) || stats.defense.towers!==0 || stats.defense.wave!==1 ||
          stats.defense.phase!=='setup'||stats.defense.relay!==initial.defense.relay||stats.defense.eventLane!==null||
          stats.defense.credits!==initial.defense.credits||stats.defense.leaks.some(n=>n!==0)||stats.event!=='ready')) return fail();
      if ('mystery' in initial && (!('mystery' in stats)||stats.event!=='ready'||stats.mystery.place!=='clock'||stats.mystery.dial!==0||
          stats.mystery.row!==0||stats.mystery.tagFlipped||stats.mystery.stampFlipped||stats.mystery.lastClaim!==null||stats.mystery.phase!=='search'))return fail();
      if (data.kind !== 'READY' || stats.result !== 'playing' || stats.elapsedMs !== 0 || stats.score !== 0 ||
          ('chapter' in stats && stats.chapter !== 1) || stats.hp !== initial.hp || stats.x !== initial.x || stats.y !== initial.y) return fail();
      phase = 'ready';
      clearTimeout(timer);
    } else {
      if (stats.elapsedMs <= elapsed || (data.kind === 'STATE' ? stats.result !== 'playing' : data.kind !== 'END' || stats.result === 'playing')) return fail();
      if (data.kind === 'END') phase = 'ended';
    }
    seq++;
    elapsed = stats.elapsedMs;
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
  } catch { fail(); }
  return destroy;
}
