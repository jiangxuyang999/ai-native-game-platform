// Shared, deliberately small public vocabulary. Nothing from a terminal or browser address bar is evidence.
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, realpath } from 'node:fs/promises';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export class Check extends Error {}
export function check(ok, reason) { if (!ok) throw new Check(reason); }
export const ROOT = await realpath(fileURLToPath(new URL('../', import.meta.url)));
export const LOCAL = join(ROOT, '.local');
export const WIDTH = 1440, HEIGHT = 900, FPS = 24;
export const FORMAT = 'starport.submission-r3/1';
export const DEFAULT_VIDEO = 'submission-r3.mp4';
export const TITLE = '雨栈回邮案';
export const PROMPT = `「${TITLE}」：做一部雨水邮局推理游戏：机戳 02:17，夜船 02:16 离栈，分拣钟快四分钟。`;
export const FILES = ['cover.png', 'game.json', 'manifest.json'];
export const FAMILIES = { adventure: '雾海八夜', defense: '借道的雷', mystery: '查无此街', rogue: '余烬回收班' };
export const isId = v => typeof v === 'string' && /^[A-Za-z0-9_-]{1,80}$/u.test(v);
export const isDigest = v => typeof v === 'string' && /^[0-9a-f]{64}$/u.test(v);
export const isIso = v => typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/u.test(v);
export const videoName = v => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,90}\.mp4$/u.test(v) && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])\./iu.test(v);
export const sha = b => createHash('sha256').update(b).digest('hex');
export async function hashFile(file) { const h = createHash('sha256'); for await (const b of createReadStream(file)) h.update(b); return h.digest('hex'); }
export function inside(parent, child) {
  const p = relative(parent, child); return p !== '' && p !== '..' && !p.startsWith('../') && !p.startsWith('..\\') && !isAbsolute(p);
}
export async function runDirectory(input) {
  check(typeof input === 'string' && !!input, 'a project-local run directory is required');
  const dir = resolve(ROOT, input);
  check(inside(LOCAL, dir) && await realpath(LOCAL) === LOCAL && await realpath(dir) === dir && (await lstat(dir)).isDirectory(),
    'use an existing, non-linked subdirectory of project .local');
  return dir;
}
export async function plainFile(parent, path, limit) {
  check(inside(parent, path) && await realpath(path) === path, 'refusing an external or linked input');
  const s = await lstat(path); check(s.isFile() && s.size > 0 && s.size <= limit, 'missing, empty or oversized input'); return s;
}
export function flagsFrom(argv, valued, switches = []) {
  const flags = new Map();
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]; check(!flags.has(flag), 'duplicate option; try --help');
    if (switches.includes(flag)) { flags.set(flag, true); continue; }
    check(valued.includes(flag) && argv[i + 1] && !argv[i + 1].startsWith('--'), 'invalid option; try --help');
    flags.set(flag, argv[++i]);
  }
  return flags;
}
// This tests display text, not HTML attributes (private image src/href values must never be extracted into a card).
export const privateText = t => /https?:\/\/|file:\/\/|(?:[a-z]:[\\/]|\/(?:home|Users|mnt|Volumes)\/)|X-Amz-(?:Signature|Credential|Security-Token)|[?&](?:sig(?:nature)?|token|key|secret|credential)=|-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:Bearer\s+|(?:set-cookie|cookie|password|pgpassword|authorization|api[_-]?key)\s*[:=]\s*)\S{5,}|[\w.+-]+@(?!example\.test\b)[\w.-]+\.[A-Za-z]{2,}/iu.test(t);
export function childEnv(tmp) {
  const allowed = /^(?:SYSTEMROOT|WINDIR|COMSPEC|PATH|PATHEXT|OS|USERPROFILE|APPDATA|LOCALAPPDATA|PROGRAMFILES(?:\(X86\))?|HOME|DISPLAY|LANG|LC_ALL|XDG_RUNTIME_DIR|FONTCONFIG_(?:FILE|PATH))$/iu;
  return { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => allowed.test(k))),
    ...(process.platform === 'win32' && !process.env.APPDATA && process.env.USERPROFILE ? { APPDATA: join(process.env.USERPROFILE, 'AppData', 'Roaming') } : {}),
    TEMP: tmp, TMP: tmp, TMPDIR: tmp, PYTHONDONTWRITEBYTECODE: '1' };
}
export const story = withFamilies => [
  ['intro', '录制说明', 'card', ['intro']],
  ['auth', '一次性账号注册、退出和登录', 'browser', ['registered', 'login']],
  ['input', '普通创作台输入', 'browser', ['prompt']],
  ['stream', '实际 SSE 制作记录与交接（可含追读）', 'browser', ['timeline', 'handoff']],
  ['preview', '作者私有标题和开始', 'browser', ['private-title', 'private-start', 'private-muted', 'back-to-draft']],
  ['publish', '显式发布同一版本', 'browser', ['publish-button', 'public-link']],
  ['catalog', '匿名广场挑选刚发布的卡', 'browser', ['own-card']],
  ['play', '同标题开始、验物、过第一案', 'browser', ['public-title', 'public-start', 'first-case', 'second-case']],
  ...(withFamilies ? Object.entries(FAMILIES).map(([family, title]) => [family, `广场样例短切 · ${title}`, 'browser', ['title', 'interaction']]) : []),
  ['db', '同任务 PostgreSQL 行', 'card', ['db']], ['client', '两端浏览器 Console 摘录', 'card', ['client']], ['api', 'API 与 Worker 摘录', 'card', ['api']],
];
export function segmentLayout(segments, frames, families, needHashes = true) {
  const plan = story(families); let n = 0;
  check(Array.isArray(segments) && segments.length === plan.length, 'missing or extra film segments');
  for (const [i, [id, , kind, keys]] of plan.entries()) {
    const s = segments[i]; check(s.id === id && s.kind === kind && s.startFrame === n && Number.isInteger(s.frames) && s.frames >= FPS &&
      Number.isInteger(s.sourceFrames) && s.sourceFrames >= (kind === 'card' ? 1 : 2) && s.sourceFrames <= s.frames, `missing viewport frames: ${id}`);
    check(Array.isArray(s.marks) && s.marks.length === keys.length && s.marks.every((m, j) => m.id === keys[j] && Number.isInteger(m.frame) &&
      m.frame >= n && m.frame < n + s.frames && (!j || m.frame > s.marks[j - 1].frame) && (!needHashes || isDigest(m.decodedSha256))), `missing frame evidence: ${id}`);
    n += s.frames;
  }
  check(n === frames && n >= FPS * 35 && n <= FPS * 300, 'the verified edit must be between 35 and 300 seconds');
}
export const receiptName = video => basename(video, '.mp4') + '-receipt.json';
