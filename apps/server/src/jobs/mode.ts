import type { GenerationMode } from '@starport/contracts';

// Reserved system identity. Public registration rejects its domain and the DB
// requires a null password; only the local seed process can issue its session.
export const demoSeedOwner = {
  id: '8824309a-d250-4d58-b3d1-abd710c8ad7e',
  email: 'create-starport@system.invalid',
  displayName: '星港创作台',
} as const;

export function generationMode(value = process.env.GENERATION_MODE): GenerationMode {
  if (value === undefined || value === '' || value === 'demo') return 'demo';
  if (value === 'live') return 'live';
  throw new Error('GENERATION_MODE must be demo or live');
}
