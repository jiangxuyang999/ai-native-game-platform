export function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

export function httpOrigin(name: string): string {
  const raw = required(name);
  const url = new URL(raw);
  if (!['http:', 'https:'].includes(url.protocol) || raw !== url.origin) {
    throw new Error(`${name} must be an HTTP(S) origin without a trailing slash or credentials`);
  }
  return url.origin;
}

export function httpStatus(error: unknown): number | undefined {
  const meta = (error as { $metadata?: { httpStatusCode?: number } } | null)?.$metadata;
  return meta?.httpStatusCode;
}

export function log(service: string, event: string, fields: Record<string, unknown> = {}): void {
  console.log(JSON.stringify({ ts: new Date().toISOString(), service, event, ...fields }));
}
