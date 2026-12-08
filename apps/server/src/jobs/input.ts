import { createHash } from 'node:crypto';
import { genres, styles, difficulties, lengths } from '@starport/contracts';
import type { GamePreferences, SubmitJobInput } from '@starport/contracts';

export const jobKeyPattern = /^[A-Za-z0-9._:-]{1,96}$/u;
const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;

function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

export function canonicalPreferences(value: unknown): GamePreferences | undefined {
  const body=object(value);
  if (!body || Object.keys(body).some(k => k !== 'genre' && k !== 'style' && k !== 'difficulty' && k !== 'length')) return undefined;
  const out:GamePreferences={};
  for (const [key,values] of [['genre',genres],['style',styles],['difficulty',difficulties],['length',lengths]] as const) {
    if (!Object.hasOwn(body,key)) continue;
    const found=values.find(value=>value===body[key]);
    if (!found) return undefined;
    Object.assign(out,{[key]:found});
  }
  return out;
}

export function canonicalJobInput(value: unknown): SubmitJobInput | undefined {
  const body = object(value);
  if (!body || Object.keys(body).some(key=>key!=='prompt' && key!=='assets' && key!=='preferences') || typeof body.prompt !== 'string' ||
      !Array.isArray(body.assets) || body.assets.length > 1) return undefined;
  const prompt = body.prompt.trim();
  if (!prompt || [...prompt].length > 1200 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\uD800-\uDFFF]/u.test(prompt)) return undefined;
  const prefs = Object.hasOwn(body,'preferences') ? canonicalPreferences(body.preferences) : {};
  if (!prefs) return undefined;
  const extras = Object.keys(prefs).length ? { preferences:prefs } : {};
  if (body.assets.length === 0) return { prompt, assets: [], ...extras };
  const asset = object(body.assets[0]);
  if (!asset || Object.keys(asset).length !== 2 || asset.slot !== 'player' || typeof asset.id !== 'string' ||
      !uuidPattern.test(asset.id)) return undefined;
  return { prompt, assets: [{ id: asset.id.toLowerCase(), slot: 'player' }], ...extras };
}

export function jobInputHash(input: SubmitJobInput): string {
  return createHash('sha256').update(JSON.stringify(input), 'utf8').digest('hex');
}
