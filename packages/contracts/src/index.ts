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
  runtime: typeof canvasRuntime;
  entry: 'spec';
  files: ArtifactFile[];
}
