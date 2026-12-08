export const storageProbe = {
  key: 'diagnostics/m0/probe.json',
  marker: 'starport-private-s3-v1',
  ttl: 60,
} as const;

export interface StorageProbeDescriptor {
  signedUrl: string;
  unsignedUrl: string;
  expiresInSec: number;
}

export const artifactFormat = 'arcade.manifest/1';
export const canvasRuntime = 'arcade.canvas/1';
export const stageRuntime = 'arcade.stage/1';
export const campaignRuntime = 'arcade.campaign/1';
export const rogueRuntime = 'arcade.rogue/1';
export const artifactBudget = { jsonBytes: 64 * 1024, totalBytes: 8 * 1024 * 1024 } as const;

export interface GameCard {
  gameId: string;
  publishedVersionId: string;
  title: string;
  summary: string;
  author: string;
  tags: string[];
  coverUrl: string;
  publishedAt: string;
}

export interface SignedFile {
  url: string;
  bytes: number;
  sha256: string;
}

export interface PlayDescriptor {
  gameId: string;
  versionId: string;
  manifest: SignedFile;
  downloads: Record<string, SignedFile>;
  expiresAt: string;
}

export interface ArtifactFile {
  id: string;
  path: string;
  kind: 'rules' | 'image';
  mime: 'application/json' | 'image/png';
  bytes: number;
  sha256: string;
}

export interface ArtifactManifest {
  format: typeof artifactFormat;
  versionId: string;
  runtime: typeof canvasRuntime | typeof stageRuntime | typeof campaignRuntime | typeof rogueRuntime;
  entry: 'spec';
  files: ArtifactFile[];
}

export type GenerationMode = 'demo' | 'live';
export type JobStatus = 'pending' | 'running' | 'succeeded' | 'failed';
export type JobStage = 'plan' | 'build' | 'validate' | 'repair' | 'store' | 'done';
export interface JobEvent {
  seq: number;
  stage: JobStage;
  role: string;
  outcome: string;
  summary: string;
  elapsedMs: number;
  inputSummary?: Record<string, unknown>;
  outputSummary?: Record<string, unknown>;
}
export const genres = ['arcade', 'adventure', 'defense', 'mystery', 'puzzle', 'rogue'] as const;
export const styles = ['aurora', 'moss', 'ember', 'indigo'] as const;
export const difficulties = ['relaxed', 'normal', 'hard'] as const;
export type GameGenre = (typeof genres)[number];
export type GameStyle = (typeof styles)[number];
export type GameDifficulty = (typeof difficulties)[number];
export const lengths = ['chapter', 'campaign'] as const;
export type GameLength = (typeof lengths)[number];
export interface GamePreferences { genre?: GameGenre; style?: GameStyle; difficulty?: GameDifficulty; length?: GameLength }
export interface SubmitJobInput { prompt: string; assets: Array<{ id: string; slot: 'player' }>; preferences?: GamePreferences }
export interface SubmitJobResult { jobId: string; status: JobStatus }
export interface JobDetails extends SubmitJobResult {
  stage: JobStage;
  mode: GenerationMode;
  events: JobEvent[];
  gameId?: string;
  versionId?: string;
  error?: { code: string; message: string };
}
export interface PublishResult { gameId: string; versionId: string; publishedAt: string }
