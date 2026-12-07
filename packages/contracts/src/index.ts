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
