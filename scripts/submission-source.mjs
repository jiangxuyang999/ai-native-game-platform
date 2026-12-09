// Only Git objects reachable from one commit may leave this project. Do not use --all, glob the
// worktree, or copy .git, .local, logs, profiles or old delivery directories. Never print Git stderr.
import { spawnSync } from 'node:child_process';
import { lstat, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { ROOT, check, inside, sha } from './submission-common.mjs';
const hex = s => /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(s);
export function git(args, input = undefined, binary = false) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(?:PATH|PATHEXT|SYSTEMROOT|WINDIR|HOME|USERPROFILE|LANG|TMP|TEMP|TMPDIR)$/iu.test(k)));
  const r = spawnSync('git', ['--no-replace-objects', ...args], { cwd: ROOT, env: { ...env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1' }, input,
    windowsHide: true, timeout: 120000, maxBuffer: 96 * 1024 * 1024 });
  check(r.status === 0, `local git ${args[0]} failed (details withheld)`); return binary ? r.stdout : r.stdout.toString('utf8');
}
export function headId() { const head = git(['rev-parse', '--verify', 'HEAD^{commit}']).trim(); check(hex(head), 'invalid HEAD'); return head; }
const split0 = text => text.split('\0').filter(Boolean);
const runtime = /^(?:(?:apps|packages|infra)\/|scripts\/compose-music\.py$|scripts\/(?:record-submission|submission-[\w-]+)\.mjs$|(?:Dockerfile|compose\.yaml|package(?:-lock)?\.json|tsconfig\.json|\.npmrc)$)/u;
const runtimeSource = p => runtime.test(p) && !/(?:^|\/)\.r3-[^/]*(?:\/|$)/u.test(p);
function tree(rev) {
  return split0(git(['ls-tree', '-r', '-z', '--full-tree', rev])).map(s => {
    const m = /^(100644|100755) blob ([0-9a-f]+)\t([^\x00-\x1f\x7f]+)$/u.exec(s);
    check(m && hex(m[2]), 'linked, embedded or malformed tree entry; refusing export'); return [m[3], m[2]];
  });
}
const fingerprint = rows => sha(JSON.stringify(rows.sort(([a], [b]) => Buffer.compare(Buffer.from(a), Buffer.from(b)))));
export const headFingerprint = rev => fingerprint(tree(rev).filter(([p]) => runtimeSource(p)));
export async function workingFingerprint() {
  const names = [...new Set(split0(git(['ls-files', '--cached', '--others', '--exclude-standard', '-z'])).filter(p => runtimeSource(p)))];
  const paths = [];
  for (const p of names) {
    const file = join(ROOT, p); check(inside(ROOT, file) && !/[\x00-\x1f"\\]/u.test(p), 'unsafe runtime source path');
    const stat = await lstat(file).catch(e => { if (e.code === 'ENOENT') return null; throw e; });
    if (!stat) continue; // A deleted tracked source is absent from the actual run.
    check(stat.isFile() && await realpath(file) === file, 'linked runtime source is not supported'); paths.push(p);
  }
  const ids = git(['hash-object', '--stdin-paths'], paths.join('\n') + '\n').trim().split('\n');
  check(paths.length > 0 && ids.length === paths.length && ids.every(hex), 'could not fingerprint the source being recorded');
  return fingerprint(paths.map((p, i) => [p, ids[i]]));
}
const publicRoots = /^(?:(?:apps|packages|infra|tests|docs|scripts)\/|(?:\.dockerignore|\.env\.example|\.gitattributes|\.gitignore|\.npmrc|AGENTS\.md|Dockerfile|README\.md|compose\.yaml|package(?:-lock)?\.json|tsconfig\.json)$)/u;
const privateName = /(?:^|\/)(?:\.\.|\.git|\.local(?:-evidence)?|\.r3-[^/]*|\.env(?:\..*)?|\.ssh|\.aws|\.codex|node_modules|dist|coverage|test-results|playwright-report|pgdata|browser-profile|credentials?(?:\..*)?|secrets?(?:\..*)?|id_(?:rsa|ed25519)(?:\..*)?|笔试要求(?:\..*)?|.*(?:飞书题面|原始题面).*|delivery-[^/]*)(?:\/|$)|\.(?:dpapi|pem|key|p12|pfx|kdbx|har|log|dump|sqlite3?|db|mp4|webm|zip|bundle|bak|tmp|tgz|gz|tar|exe|dll)$/iu;
export const allowedPath = p => publicRoots.test(p) && !/[\\:\x00-\x1f\x7f]/u.test(p) && !p.includes('//') && (p === '.env.example' || !privateName.test(p));
// Match credential values, not references to env vars or security tests containing only parameter names/placeholders.
export const likelySecret = s => /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----\s+[A-Za-z0-9+/=]{16}|[?&]X-Amz-(?:Signature=[a-f0-9]{48,}|Credential=[A-Za-z0-9]{14,}(?:%2[fF]|\/))|\b(?:AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9_]{30,}|github_pat_[A-Za-z0-9_]{40,}|sk-(?:proj-)?[A-Za-z0-9_-]{32,})\b|(?:postgres(?:ql)?|mysql):\/\/[^\s:@/]+:[^\s$<{@/]{6,}@|(?:[a-z]:[\\/]+Users[\\/]+|\/(?:home|Users)\/)[A-Za-z0-9_.-]+[\\/]|^(?:PGPASSWORD|POSTGRES_PASSWORD|MODEL_API_KEY|OBJECT_(?:ACCESS|SECRET)_KEY|AWS_SECRET_ACCESS_KEY)\s*=\s*["']?[a-zA-Z0-9_+/=-]{8,}["']?\s*$/imu.test(s);
export function auditHead(rev) {
  check(hex(rev) && git(['rev-parse', '--is-shallow-repository']).trim() === 'false', 'a full local HEAD history is required for the bundle');
  const commits = git(['rev-list', rev]).trim().split('\n'); check(commits.length <= 1500 && commits.every(hex), 'history exceeds audit budget');
  const blobs = new Set();
  for (const commit of commits) for (const [p, id] of tree(commit)) {
    check(allowedPath(p), `private/unapproved path in reachable commit ${commit.slice(0, 12)}; no archive or bundle created`); blobs.add(id);
  }
  const ids = [...blobs, ...commits], input = ids.join('\n') + '\n';
  const sizes = git(['cat-file', '--batch-check=%(objectsize)'], input).trim().split('\n').map(Number);
  check(sizes.length === ids.length && sizes.every(n => Number.isInteger(n) && n >= 0 && n < 20_000_000) && sizes.reduce((a, b) => a + b, 0) < 88_000_000,
    'history blobs exceed inspection budget');
  const data = git(['cat-file', '--batch'], input, true); let position = 0;
  for (const [i, id] of ids.entries()) {
    const end = data.indexOf(10, position), header = data.subarray(position, end).toString('ascii');
    check(end >= position && header === `${id} ${i < blobs.size ? 'blob' : 'commit'} ${sizes[i]}`, 'Git object audit was incomplete');
    const bytes = data.subarray(end + 1, end + 1 + sizes[i]); position = end + 2 + sizes[i];
    check(!likelySecret(bytes.toString('latin1')), `credential or machine-path pattern in reachable object ${id.slice(0, 12)}; no delivery created`);
  }
  check(position === data.length, 'unaccounted history bytes');
  return { commits: commits.length, blobs: blobs.size, files: tree(rev).length };
}
