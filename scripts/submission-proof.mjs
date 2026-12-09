// Strict public receipt schema. A copied raw log, extra JSON property, private path, old movie,
// silent track or inconsistent run cannot hitch a ride into the delivery as a "receipt".
import { musicTitles } from '../apps/web/src/soundtrack/score.ts';
import { FORMAT, WIDTH, HEIGHT, FPS, PROMPT, FILES, FAMILIES, check, isDigest, isIso, videoName, privateText, segmentLayout } from './submission-common.mjs';
const uuid = v => typeof v === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(v);
const int = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
function keys(o, names) {
  check(o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).sort().join(' ') === names.split(' ').sort().join(' '), 'unexpected or missing public receipt fields');
}
const same = (a, b) => Array.isArray(a) && a.length === b.length && a.every((v, i) => v === b[i]);
export function verifyReceipt(r) {
  keys(r, 'format runId sourceSha256 prompt auth job before events stream handoff preview publicPlay database client services showcases scores audio segments video');
  check(!privateText(JSON.stringify(r)) && r.format === FORMAT && uuid(r.runId) && r.prompt === PROMPT && isDigest(r.sourceSha256), 'not a redacted R3 recording receipt');
  const v = r.video; keys(v, 'file width height fps frames seconds bytes sha256');
  check(videoName(v.file) && v.width === WIDTH && v.height === HEIGHT && v.fps === FPS && int(v.frames, 35 * FPS, 300 * FPS) && Number.isFinite(v.seconds) &&
    v.seconds <= 300 && Math.abs(v.seconds - v.frames / FPS) <= .011 && int(v.bytes, 80001, 200_000_000) && isDigest(v.sha256), 'invalid certified MP4 facts');
  keys(r.auth, 'register logout login'); keys(r.before, 'anonymous preview stream play'); keys(r.job, 'jobId gameId versionId');
  check(r.auth.register === 201 && r.auth.logout === 204 && r.auth.login === 200 && r.before.anonymous === 401 && r.before.preview === 401 &&
    r.before.stream === 401 && r.before.play === 404 && Object.values(r.job).every(uuid), 'invalid auth/draft boundary');
  const job = r.job;
  check(Array.isArray(r.events) && int(r.events.length, 8, 256), 'invalid persisted event count');
  for (const [i, e] of r.events.entries()) {
    keys(e, 'seq stage role outcome elapsedMs payloadSha256');
    check(e.seq === i + 1 && ['plan','build','validate','repair','store','done'].includes(e.stage) && ['planner','artdirector','builder','reviewer','system','worker'].includes(e.role.toLowerCase()) &&
      ['started','ok','queued','error','rejected','repaired'].includes(e.outcome) && int(e.elapsedMs, 0, 86400000) && isDigest(e.payloadSha256), 'invalid event projection');
  }
  const se = r.stream; keys(se, 'transport eventName contentType status connections batches deliveredSeqs terminalCursor');
  check(se.transport === 'EventSource' && se.eventName === 'job' && se.contentType === 'text/event-stream' && se.status === 200 && int(se.connections, 1, 16) &&
    int(se.batches, 1, 4096) && se.terminalCursor === r.events.length && Array.isArray(se.deliveredSeqs) && se.deliveredSeqs.every((n, i) => int(n, 1, se.terminalCursor) && (!i || se.deliveredSeqs[i-1] < n)) &&
    ['build','validate','store'].every(stage => r.events.some(e => e.stage === stage && e.outcome === 'ok' && se.deliveredSeqs.includes(e.seq))), 'missing same-job wire evidence');
  keys(r.handoff, 'fromSeq toSeq artSeq scoreCue'); const { fromSeq, toSeq } = r.handoff;
  check(toSeq === fromSeq + 1 && se.deliveredSeqs.includes(fromSeq) && se.deliveredSeqs.includes(toSeq) && r.events[fromSeq - 1].role === 'builder' &&
    r.events[toSeq - 1].role === 'reviewer' && r.events.some(e => e.seq === r.handoff.artSeq && e.role === 'artdirector' && e.outcome === 'ok') && r.handoff.scoreCue === musicTitles.mystery, 'missing real handoff or art-direction event');
  keys(r.preview, 'specSha256 manifestSha256'); keys(r.publicPlay, 'specSha256 manifestSha256 files actions reachedCase');
  check(Object.values(r.preview).every(isDigest) && r.publicPlay.specSha256 === r.preview.specSha256 && r.publicPlay.manifestSha256 === r.preview.manifestSha256 &&
    same(r.publicPlay.files, FILES) && int(r.publicPlay.actions, 1, 34) && r.publicPlay.reachedCase === 2, 'private and published game evidence differs');
  keys(r.database, 'draft published');
  for (const [phase, d] of Object.entries(r.database)) {
    keys(d, 'jobId status stage mode gameId versionId sourceKind manifestSha256 objectIds publishedVersionId publishedAt eventCount');
    check(d.jobId === job.jobId && d.gameId === job.gameId && d.versionId === job.versionId && d.sourceKind === 'create' && d.mode === 'demo' && d.stage === 'done' && d.status === 'succeeded' &&
      same(d.objectIds, ['cover','manifest','spec']) && d.eventCount === r.events.length && d.manifestSha256 === r.preview.manifestSha256 &&
      (phase === 'draft' ? d.publishedVersionId === null && d.publishedAt === null : d.publishedVersionId === job.versionId && isIso(d.publishedAt)), 'database/version mismatch');
  }
  check(Array.isArray(r.client) && r.client.length === 4, 'missing browser client logs');
  for (const [i, c] of r.client.entries()) {
    const ready = i % 2 === 1; keys(c, 'event loadAttemptId scope elapsedMs' + (ready ? ' gameId versionId' : ''));
    check(c.scope === (i < 2 ? 'preview' : 'play') && c.event === (ready ? 'play.ready' : 'play.requested') &&
      (uuid(c.loadAttemptId) || /^local-\d{1,6}$/u.test(c.loadAttemptId)) && int(c.elapsedMs, 0, 86400000) && (!ready || c.loadAttemptId === r.client[i-1].loadAttemptId && c.gameId === job.gameId && c.versionId === job.versionId), 'unmatched browser trace');
  }
  keys(r.services, 'api worker'); check(Array.isArray(r.services.api) && r.services.api.length === 3 && Array.isArray(r.services.worker) && r.services.worker.length === 2, 'missing service records');
  for (const event of ['job_enqueued','preview_issued','version_published']) {
    const a = r.services.api.find(a => a.event === event); keys(a, 'event ts requestId ' + (event === 'job_enqueued' ? 'jobId mode' : 'versionId'));
    check(isIso(a.ts) && (/^req-[a-z0-9]{1,14}$/u.test(a.requestId) || uuid(a.requestId)) && (event === 'job_enqueued' ? a.jobId === job.jobId && a.mode === 'demo' : a.versionId === job.versionId), 'API log not bound to this take');
  }
  for (const event of ['job_claimed','job_succeeded']) {
    const a = r.services.worker.find(a => a.event === event); keys(a, 'event ts jobId ' + (event === 'job_claimed' ? 'attempt' : 'versionId'));
    check(isIso(a.ts) && a.jobId === job.jobId && (event === 'job_claimed' ? int(a.attempt, 1, 100) : a.versionId === job.versionId), 'Worker log not bound to this take');
  }
  check(Array.isArray(r.showcases) && [0,4].includes(r.showcases.length), 'incomplete optional four-family cut');
  for (const [i, c] of r.showcases.entries()) {
    keys(c, 'family title gameId versionId specSha256'); check(c.family === Object.keys(FAMILIES)[i] && c.title === FAMILIES[c.family] && uuid(c.gameId) && uuid(c.versionId) &&
      c.gameId !== job.gameId && isDigest(c.specSha256), 'invalid seeded title provenance');
  }
  check(new Set(r.showcases.map(s => s.gameId)).size === r.showcases.length, 'reused showcase game');
  const sounds = ['preview','play',...r.showcases.map(s => s.family)];
  check(Array.isArray(r.scores) && r.scores.length === sounds.length && Array.isArray(r.audio) && r.audio.length === sounds.length, 'missing score/source segment');
  for (const [i, id] of sounds.entries()) {
    const a = r.audio[i], m = r.scores[i]; keys(m, 'family mood scheduledLoops bedSha256 pulseSha256 cue');
    check(m.family === (i < 2 ? 'mystery' : id) && m.cue === musicTitles[m.family] && ['play','rest','danger','ending'].includes(m.mood) && int(m.scheduledLoops, 2, 30) &&
      isDigest(m.bedSha256) && isDigest(m.pulseSha256) && m.bedSha256 !== m.pulseSha256, 'BGM not bound to loaded and scheduled score stems');
    keys(a, 'id tracks hostActiveMs maxDriftMs decisionSample decodedActiveMs' + (i === 0 ? ' muteStartSample muteEndSample exitStartSample exitEndSample' : ''));
    check(a.id === id && int(a.tracks,1,24) && int(a.hostActiveMs,1500,300000) && int(a.decodedActiveMs,1500,300000) && int(a.maxDriftMs,0,299) &&
      int(a.decisionSample,0,v.frames*2000) && (i || int(a.muteStartSample,a.decisionSample,v.frames*2000) && int(a.muteEndSample,a.muteStartSample+40800,v.frames*2000) && int(a.exitStartSample,a.muteEndSample+1,v.frames*2000) && int(a.exitEndSample,a.exitStartSample+40800,v.frames*2000)), 'incomplete decoded game-audio proof');
  }
  segmentLayout(r.segments, v.frames, Boolean(r.showcases.length));
  for (const s of r.segments) { keys(s, 'id kind startFrame frames sourceFrames marks'); for (const m of s.marks) keys(m, 'id frame decodedSha256'); }
  return r;
}
