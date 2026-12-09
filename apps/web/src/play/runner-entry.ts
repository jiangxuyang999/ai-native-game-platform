import { frameControls } from './frame-controls.ts';
import { cancelGameFrame, gameFrame, gameNow } from './frame-clock.ts';
import { arcadeInput } from './arcade-input.ts';
import { startRogue } from './rogue/runner.ts';
import { isRogue } from '../../../../packages/runtime/src/rogue/spec.ts';
import { parseCheckpoint } from '../../../../packages/runtime/src/stage/checkpoint.ts';
import type { StageCheckpoint } from '../../../../packages/runtime/src/stage/checkpoint.ts';
import { startStage } from './stage-runner.ts';
import { startMystery } from './mystery-runner.ts';
import { startDefense } from './defense-runner.ts';
import { startCampaign } from './campaign/campaign-runner.ts';
import { isCampaign } from '../../../../packages/runtime/src/campaign/spec.ts';
import { parseCampaignCheckpoint } from '../../../../packages/runtime/src/campaign/journey.ts';
import type { PlayStats } from './runner-protocol.ts';
import { isDefense, isMystery, isStage, validatePlaySpec } from '../../../../packages/runtime/src/stage/spec.ts';
import { arena, createEngine, gameStats, stepMs } from '../../../../packages/runtime/src/index.ts';
import type { ActiveEntity, ArrowKey, GameState } from '../../../../packages/runtime/src/index.ts';
import { decodePng } from './png.ts';
import { loadCampaignArt, loadRogueArt } from './art/sheets.ts';
import { exact, maxImageBytes, noncePattern, publicId, runnerProtocol } from './runner-protocol.ts';
import type { Cue, Report, RunnerFailure } from './runner-protocol.ts';

const parentOrigin = document.documentElement.dataset.parentOrigin;
const canvas = document.getElementById('arcade');


function star(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  ctx.beginPath();
  for (let point = 0; point < 10; point++) {
    const angle = point * Math.PI / 5 - Math.PI / 2;
    const distance = point % 2 === 0 ? r : r * 0.46;
    const px = x + Math.cos(angle) * distance, py = y + Math.sin(angle) * distance;
    if (point === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function paintEntity(ctx: CanvasRenderingContext2D, entity: ActiveEntity, tick: number) {
  ctx.save();
  ctx.translate(entity.x, entity.y);
  if (entity.kind === 'pickup') {
    ctx.rotate(Math.sin(tick * 0.05 + entity.x) * 0.24);
    star(ctx, 0, 0, entity.radius);
    ctx.fillStyle = '#fce88a'; ctx.shadowColor = '#ffbd55'; ctx.shadowBlur = 13; ctx.fill();
  } else {
    ctx.rotate(entity.x * 0.1 + tick * 0.011);
    ctx.beginPath(); ctx.moveTo(-11, -4); ctx.lineTo(-5, -12); ctx.lineTo(8, -10); ctx.lineTo(13, 1);
    ctx.lineTo(6, 11); ctx.lineTo(-5, 12); ctx.lineTo(-13, 4); ctx.closePath();
    ctx.fillStyle = '#733e65'; ctx.fill(); ctx.strokeStyle = '#f18d98'; ctx.lineWidth = 1.6; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-5, -7); ctx.lineTo(0, -1); ctx.lineTo(7, 0); ctx.stroke();
  }
  ctx.restore();
}

function painter(ctx: CanvasRenderingContext2D, bitmap?: ImageBitmap) {
  const sky = ctx.createLinearGradient(0, 0, 360, 320);
  sky.addColorStop(0, '#101b3f'); sky.addColorStop(0.58, '#0b1430'); sky.addColorStop(1, '#0a2036');
  const stars = Array.from({ length: 60 }, (_, i) => ({ x: (i * 109 + 47) % 480, y: (i * 71 + 11) % 320, r: i % 9 === 0 ? 1.45 : 0.65 }));
  return (state: GameState) => {
    ctx.fillStyle = sky; ctx.fillRect(0, 0, arena.width, arena.height);
    for (const { x, y, r } of stars) {
      ctx.fillStyle = r > 1 ? '#7da7cf' : '#355079'; ctx.fillRect(x, y, r, r);
    }
    ctx.strokeStyle = '#46649243'; ctx.lineWidth = 1;
    ctx.strokeRect(9.5, 9.5, arena.width - 19, arena.height - 19);
    for (const e of state.active) paintEntity(ctx, e, state.tick);
    const { x, y } = state;
    ctx.save();
    ctx.translate(x, y);
    if (bitmap) {
      const scale = 30 / Math.max(bitmap.width, bitmap.height);
      const w = bitmap.width * scale, h = bitmap.height * scale;
      ctx.shadowColor = '#62dff5'; ctx.shadowBlur = 10;
      ctx.drawImage(bitmap, -w / 2, -h / 2, w, h);
    } else {
      ctx.beginPath(); ctx.moveTo(0, -15); ctx.lineTo(13, 12); ctx.lineTo(0, 7); ctx.lineTo(-13, 12); ctx.closePath();
      ctx.fillStyle = '#91e9fc'; ctx.shadowColor = '#41d4ff'; ctx.shadowBlur = 13; ctx.fill();
      ctx.shadowBlur = 0;
      ctx.beginPath(); ctx.moveTo(0, -10); ctx.lineTo(3, 5); ctx.lineTo(-3, 5); ctx.closePath();
      ctx.fillStyle = '#285fa3'; ctx.fill();
    }
    ctx.restore();
  };
}

function bind(event: MessageEvent<unknown>) {
  const data = event.data;
  if (!event.isTrusted || window.parent === window || event.source !== window.parent || event.origin !== parentOrigin ||
      !exact(data, ['kind', 'protocol', 'nonce']) || data.kind !== 'BIND' || data.protocol !== runnerProtocol ||
      typeof data.nonce !== 'string' || !noncePattern.test(data.nonce) || event.ports.length !== 1) return;
  const received = event.ports[0];
  if (!received) return;
  const port: MessagePort = received;
  window.removeEventListener('message', bind);
  const nonce = data.nonce;
  let bitmap: ImageBitmap | undefined;
  let fixedArt: {close:()=>void}|undefined;
  let stopped = false;
  let stopStage: (()=>void)|undefined;
  let controls: ReturnType<typeof frameControls> | undefined;
  let pad: ReturnType<typeof arcadeInput> | undefined;
  let frame = 0;
  function post(message: Report) { port.postMessage(message); controls?.report(message.kind,message.stats); }
  function stop() {
    if (stopped) return;
    stopped = true;
    cancelGameFrame(frame);
    pad?.dispose(); controls?.dispose();
    stopStage?.();
    bitmap?.close();
    fixedArt?.close();
    port.close();
  }
  function fail() {
    if (stopped) return;
    const report: RunnerFailure = { kind: 'FAIL', protocol: runnerProtocol, nonce };
    port.postMessage(report);
    stop();
  }
  window.addEventListener('pagehide', stop, { once: true });
  port.addEventListener('messageerror', fail);
  port.addEventListener('message', event => { void init(event); }, { once: true });
  port.start();
  window.parent.postMessage({ kind: 'BOUND', protocol: runnerProtocol, nonce }, event.origin);

  async function init(event: MessageEvent<unknown>) {
    try {
      const input = event.data;
      if (!(canvas instanceof HTMLCanvasElement) || event.ports.length !== 0 ||
          !exact(input, ['kind', 'protocol', 'nonce', 'versionId', 'spec', 'playerPng', 'checkpoint']) ||
          input.kind !== 'INIT' || input.protocol !== runnerProtocol || input.nonce !== nonce ||
          typeof input.versionId !== 'string' || !publicId.test(input.versionId)) return fail();
      const versionId = input.versionId;
      const spec = validatePlaySpec(input.spec);
      if (spec.player.imageRef) {
        if (!(input.playerPng instanceof ArrayBuffer) || !input.playerPng.byteLength || input.playerPng.byteLength > maxImageBytes) return fail();
        const decoded = await decodePng(input.playerPng);
        if (stopped) { decoded.close(); return; }
        bitmap = decoded;
      } else if (input.playerPng !== null) return fail();
      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) return fail();
      controls = frameControls(spec, state => {
        const cue: Cue = { kind: 'CUE', protocol: runnerProtocol, nonce, versionId, ...state };
        port.postMessage(cue);
      });
      port.addEventListener('message', e => {
        const d = e.data;
        if (e.ports.length || !exact(d,['kind','protocol','nonce','versionId','paused']) || d.kind !== 'HOLD' || d.protocol !== runnerProtocol ||
            d.nonce !== nonce || d.versionId !== versionId || typeof d.paused !== 'boolean') return fail();
        controls?.setPaused(d.paused);
      });

      if (isRogue(spec)) {
        if(input.checkpoint!==null)return fail();
        let seq=0;
        const art=await loadRogueArt(spec.field==='lunar');
        if(stopped){art.close();return;}
        fixedArt=art;
        stopStage=startRogue(canvas,ctx,spec,bitmap,art,(kind,stats)=>{
          const data:Report={kind,protocol:runnerProtocol,nonce,versionId,seq:seq++,stats};post(data);
        },fail);
        return;
      }
      if (isCampaign(spec)) {
        const checkpoint=input.checkpoint===null?null:parseCampaignCheckpoint(input.checkpoint,spec);
        if(checkpoint===undefined)return fail();
        let next=0;
        const art=await loadCampaignArt(spec.family);
        if(stopped){art.close();return;}
        fixedArt=art;
        stopStage=startCampaign(canvas,spec,checkpoint,bitmap,art,(kind,stats,save)=>{
          const report:Report={kind,protocol:runnerProtocol,nonce,versionId,seq:next++,stats,...(save?{checkpoint:save}:{})};
          post(report);
        },fail);
        return;
      }
      if (isStage(spec)) {
        const checkpoint=input.checkpoint===null?null:parseCheckpoint(input.checkpoint,spec);
        if(checkpoint===undefined)return fail();
        let next=0;
        const stageReport=(kind:Report['kind'],stats:PlayStats,save?:StageCheckpoint)=>{
          const report:Report={kind,protocol:runnerProtocol,nonce,versionId,seq:next++,stats,...(save?{checkpoint:save}:{})};
          post(report);
        };
        stopStage=isDefense(spec) ? startDefense(canvas,ctx,spec,bitmap,checkpoint,stageReport,fail)
          : isMystery(spec) ? startMystery(canvas,ctx,spec,bitmap,checkpoint,stageReport,fail) : startStage(canvas,ctx,spec,bitmap,checkpoint,stageReport,fail);
        return;
      }
      if(input.checkpoint!==null)return fail();
      const engine = createEngine(spec);
      let state = engine.initial();
      let seq = 0;
      const draw = painter(ctx, bitmap);
      const pressed = new Set<ArrowKey>();
      let started = false;
      let last = 0, pending = 0, reportedAt = 0;
      function report(kind: Report['kind']) {
        const message: Report = { kind, protocol: runnerProtocol, nonce, versionId, seq: seq++, stats: gameStats(state) };
        post(message);
      }
      function loop(now: number) {
        if (stopped) return;
        try {
          pending += Math.min(now - last, 100);
          last = now;
          while (pending + 0.001 >= stepMs && state.result === 'playing') {
            state = engine.step(state, pressed);
            pending -= stepMs;
          }
          draw(state);
          if (state.result !== 'playing') { report('END'); pad?.finish(); return; }
          if (state.tick && now - reportedAt >= 110) { report('STATE'); reportedAt = now; }
          frame = gameFrame(loop);
        } catch { fail(); }
      }
      pad = arcadeInput(canvas, pressed, () => {
        if (!started && state.result === 'playing') {
          started = true; reportedAt = last = gameNow(); frame = gameFrame(loop);
        }
      });
      draw(state);
      report('READY');
    } catch { fail(); }
  }
}

window.addEventListener('message', bind);
