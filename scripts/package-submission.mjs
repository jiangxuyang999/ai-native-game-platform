// Build a separate, exclusive local delivery. Never commit, fetch, push or copy another run directory.
import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { Check, LOCAL, DEFAULT_VIDEO, FPS, check, inside, flagsFrom, runDirectory, plainFile, receiptName, videoName, childEnv, hashFile, sha, story } from './submission-common.mjs';
import { verifyReceipt } from './submission-proof.mjs';
import { encoder, inspectVideo } from './submission-media.mjs';
import { git, headId, auditHead, headFingerprint, workingFingerprint, allowedPath } from './submission-source.mjs';
let phase = 'arguments', scratch;
const say = s => console.log(`[package-r3] ${s}`);
async function absent(p) { try { await lstat(p); return false; } catch (e) { if (e.code === 'ENOENT') return true; throw e; } }
async function checkedRun(flags) {
  const dir = await runDirectory(flags.get('--run-dir')), name = flags.get('--video') ?? DEFAULT_VIDEO;
  check(videoName(name), 'invalid --video basename'); const movie = join(dir, name), facts = join(dir, receiptName(name));
  await plainFile(dir, facts, 256000); await plainFile(dir, movie, 200_000_000);
  phase = 'R3 receipt'; const r = verifyReceipt(JSON.parse(await readFile(facts, 'utf8')));
  check(r.video.file === name && await hashFile(movie) === r.video.sha256, 'MP4 basename/hash does not match this run');
  phase = 'decode video landmarks, stereo BGM, mute and silent cuts'; const env = childEnv(dir);
  const actual = await inspectVideo(movie, encoder(env, dir), env, r.segments, r.video.frames, r.audio);
  check(Object.keys(actual).every(k => actual[k] === r.video[k]), 'decoded media facts disagree with the receipt'); return { dir, movie, r };
}
// Validate the emitted ZIP's central directory against the exact Git tree. ZIP comments are optional
// metadata and are not a source identity. The bundle and index carry the pinned commit explicitly.
function inspectZip(bytes, rev) {
  let end = bytes.length - 22;
  const firstPossibleEnd = Math.max(0, end - 65535);
  while (end >= firstPossibleEnd && bytes.readUInt32LE(end) !== 0x06054b50) end--;
  check(end >= firstPossibleEnd, 'missing ZIP end record');

  const commentLength = bytes.readUInt16LE(end + 20);
  const entriesOnDisk = bytes.readUInt16LE(end + 8);
  const entries = bytes.readUInt16LE(end + 10);
  const directorySize = bytes.readUInt32LE(end + 12);
  const directoryStart = bytes.readUInt32LE(end + 16);
  check(end + 22 + commentLength === bytes.length && bytes.readUInt16LE(end + 4) === 0 &&
    bytes.readUInt16LE(end + 6) === 0 && entriesOnDisk === entries && entries !== 0xffff &&
    directorySize !== 0xffffffff && directoryStart !== 0xffffffff && directoryStart + directorySize === end,
    'invalid or unsupported ZIP directory layout');

  const expected = new Set(git(['ls-tree', '-r', '-z', '--name-only', rev]).split('\0').filter(Boolean));
  const expectedDirectories = new Set([...expected].flatMap(path => path.split('/').slice(0, -1).map((_, i, parts) => `${parts.slice(0, i + 1).join('/')}/`)));
  const actual = new Set(), directories = new Set();
  let position = directoryStart;
  for (let index = 0; index < entries; index++) {
    check(position + 46 <= end && bytes.readUInt32LE(position) === 0x02014b50,
      'invalid ZIP central-directory entry');
    const nameLength = bytes.readUInt16LE(position + 28);
    const extraLength = bytes.readUInt16LE(position + 30);
    const entryCommentLength = bytes.readUInt16LE(position + 32);
    const disk = bytes.readUInt16LE(position + 34);
    const next = position + 46 + nameLength + extraLength + entryCommentLength;
    check(disk === 0 && next <= end, 'invalid ZIP member bounds');

    const name = bytes.subarray(position + 46, position + 46 + nameLength).toString('utf8');
    if (name.endsWith('/')) {
      check(expectedDirectories.has(name) && !directories.has(name), 'unexpected or duplicate ZIP directory');
      directories.add(name);
    } else {
      check(expected.has(name) && allowedPath(name) && !actual.has(name), 'unexpected, private or duplicate ZIP member');
      actual.add(name);
    }
    position = next;
  }
  check(position === end && actual.size === expected.size && [...expected].every(path => actual.has(path)),
    'ZIP member paths do not match the complete pinned HEAD tree');
}
function indexText(r, rev, audit, outputs, source) {
  const plan = story(r.showcases.length > 0), secs = n => (n / FPS).toFixed(2);
  return ['# 星港游戏工坊 · R3 本地交付索引', '', `源码提交：\`${rev}\`　录制批次：\`${r.runId}\``,
    `实际 MP4：**${r.video.seconds.toFixed(2)} 秒**，${r.video.width} × ${r.video.height} / ${FPS} fps，H.264 + 双声道 AAC。`,
    '自动操作的一次性 demo。仅证据页为排版摘录；不声称真人试玩、在线模型推理、上传或对外发布。', '',
    '| 文件（相对本索引） | 字节 | SHA-256 |','|---|---:|---|',...outputs.map(f => `| [${f.name}](${f.name}) | ${f.bytes} | \`${f.sha256}\` |`), '',
    `ZIP 对应 HEAD；bundle 仅含该提交可达的 ${audit.commits} 个提交。已检查这些树的路径和 ${audit.blobs} 个不同 blob 的敏感内容模式。未收集工作目录、其他 refs、浏览器资料或原始日志。`,
    `录制与打包时的工作区源码指纹：\`${r.sourceSha256}\`。当前 HEAD 源码指纹：\`${source.headSha256}\`。录制源码与 HEAD ${source.matchesHead ? '一致' : '不同'}。MP4 由上述工作区生成，ZIP 和 bundle 固定指向此 HEAD。`, '',
    '## 这次操作', '', `创意：${r.prompt}`, `job：\`${r.job.jobId}\`　game：\`${r.job.gameId}\`　version：\`${r.job.versionId}\`。`,
    `同一创作台收到 ${r.stream.batches} 批 SSE / ${r.stream.deliveredSeqs.length} 行实际事件；交接行 #${r.handoff.fromSeq} → #${r.handoff.toSeq}。快速执行可在完成后查看记录，没有人为减慢 Worker。`,
    `私有版本经按钮显式发布。匿名从同一作品卡进入、开始游戏并完成第一案（${r.publicPlay.actions} 次实际控件操作）；只证明到第二案，不冒称全篇通关。`,
    '有声段旁路录制本局 WebAudio 扬声器混音；实际时钟对齐，不拉伸或另配曲。回执分别列出浏览器获取的谱轨摘要、已开播循环数、宿主页信号和最终 AAC 非静音时长。作者预览含静音、重新开启以及退出草稿页的实际无声区间；无音乐章节也已核验。', '',
    '## 时间索引（秒）', '', '| 开始–结束 | 画面 | 实际检查帧（从 0 起） |','|---|---|---|',
    ...r.segments.map((s,i) => `| ${secs(s.startFrame)}–${secs(s.startFrame+s.frames)} | ${plan[i][1]} | ${s.marks.map(m=>`${m.id}: ${m.frame}`).join(' / ')} |`), '',
    '完整的帧摘要、发布前后 DB 行、浏览器 Console 与 API/Worker 的同次摘录见上表的 JSON 回执。没有使用历史录像、麦克风或桌面声音。',''].join('\n');
}
async function main(flags) {
  if (flags.has('--audit-head')) {
    check(flags.size === 1, 'use --audit-head alone'); phase = 'audit reachable Git history'; const rev = headId(), a = auditHead(rev);
    say(`HEAD ${rev.slice(0,12)}: ${a.commits} commits, ${a.blobs} blobs, ${a.files} current files passed path/pattern checks (no files written)`); return;
  }
  const checkOnly = flags.has('--check-run'), name = flags.get('--name');
  check(checkOnly ? !name : typeof name === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,60}$/u.test(name) && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/iu.test(name), 'supply a fresh simple --name, or use --check-run without a name');
  const dest = !checkOnly && join(LOCAL, name); if (dest) check(inside(LOCAL,dest) && await absent(dest), 'destination already exists; refusing to merge or overwrite');
  const { movie, r } = await checkedRun(flags);
  if (checkOnly) { say(`Verified ${r.video.file}: ${r.video.seconds.toFixed(2)} s, ${r.segments.length} segments, ${r.audio.length} game-audio cuts. Nothing exported.`); return; }
  phase = 'pin HEAD and confirm the recording worktree is unchanged'; const rev = headId();
  const source = { headSha256: headFingerprint(rev), workingSha256: await workingFingerprint() };
  check(source.workingSha256 === r.sourceSha256, 'runtime or recording sources changed since the take; record a fresh run before packaging');
  source.matchesHead = source.headSha256 === r.sourceSha256;
  check(source.matchesHead, 'recorded runtime and recorder must match packaged HEAD');
  phase = 'audit HEAD, including all bundle history'; const audit = auditHead(rev);
  for (const m of r.scores) for (const part of ['bed','pulse']) {
    const p = `apps/web/src/soundtrack/audio/${m.family}-${part}.ogg`;
    check(sha(git(['show',`${rev}:${p}`],undefined,true)) === m[`${part}Sha256`], 'listened-to score bytes are absent from packaged HEAD');
  }
  phase = 'create ZIP and single-HEAD bundle'; scratch = await mkdtemp(join(LOCAL,'pack-r3-'));
  const zip = `source-${rev.slice(0,12)}.zip`, bundle = `history-${rev.slice(0,12)}.bundle`;
  git(['archive','--format=zip',`--output=${join(scratch,zip)}`,rev]); inspectZip(await readFile(join(scratch,zip)),rev);
  git(['bundle','create',join(scratch,bundle),'HEAD']); git(['bundle','verify',join(scratch,bundle)]);
  check(git(['bundle','list-heads',join(scratch,bundle)]).trim() === `${rev} HEAD` && headId() === rev, 'HEAD moved or bundle includes other refs');
  phase = 'copy only certified files and publish new local index';
  await copyFile(movie, join(scratch,r.video.file),constants.COPYFILE_EXCL);
  const receipt = receiptName(r.video.file); await writeFile(join(scratch,receipt),JSON.stringify(r,null,2)+'\n',{flag:'wx'});
  const files = [];
  for (const name of [zip,bundle,r.video.file,receipt]) { const p=join(scratch,name); files.push({name,bytes:(await plainFile(scratch,p,200_000_000)).size,sha256:await hashFile(p)}); }
  check(files[2].sha256 === r.video.sha256, 'video changed while staging');
  // mkdir without recursive is the no-replace reservation, even for a preexisting empty directory.
  await mkdir(dest, {mode:0o700}); check(await realpath(dest) === dest, 'destination resolves outside the expected directory');
  for (const f of files) {
    await copyFile(join(scratch,f.name),join(dest,f.name),constants.COPYFILE_EXCL);
    check(await hashFile(join(dest,f.name)) === f.sha256, 'delivery copy hash mismatch; no complete INDEX written');
  }
  // INDEX is the completion marker. A partial directory never supersedes a previous delivery.
  await writeFile(join(dest,'INDEX.md'),indexText(r,rev,audit,files,source),{flag:'wx'});
  say(`Ready: .local/${name}/INDEX.md (local only)`);
}
if (process.argv.slice(2).includes('--help')) say(`Usage (project root):
  node scripts/package-submission.mjs --run-dir "<actual .local run directory>" --name "<unused delivery name>" [--video <custom basename.mp4>]
  node scripts/package-submission.mjs --run-dir "<actual run directory>" --check-run [--video <custom basename.mp4>]
  node scripts/package-submission.mjs --audit-head
No latest-directory heuristic. Default input: ${DEFAULT_VIDEO} + its adjacent R3 receipt. Output: project .local/<name>/INDEX.md, ZIP, bundle, MP4, JSON.
Requires local Git, local FFmpeg and an integrated HEAD matching the recorded product/recorder. Check-run does not require a commit. Never overwrites or pushes.`);
else {
  try { await main(flagsFrom(process.argv.slice(2),['--run-dir','--name','--video'],['--audit-head','--check-run'])); }
  catch(e) { console.error(`[package-r3] Failed at ${phase}: ${e instanceof Check ? e.message : e?.code === 'EEXIST' ? 'destination already exists' : 'missing/invalid local input or tool; details withheld'}`); process.exitCode = 1; }
  finally { if (scratch && inside(LOCAL,scratch) && basename(scratch).startsWith('pack-r3-') && await realpath(scratch).catch(()=>'') === scratch)
    await rm(scratch,{recursive:true,force:true,maxRetries:4,retryDelay:150}).catch(()=>{}); }
}
