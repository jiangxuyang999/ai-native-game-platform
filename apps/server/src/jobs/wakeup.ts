import pg from 'pg';

// One LISTEN client per API process (not one DB connection per browser).
// NOTIFY is a hint. Data is never dispatched from the channel payload.
export class JobWakeups {
  private channels = new Map<string, Set<() => void>>();
  private client?: pg.Client;
  private starting?: Promise<void>;
  private stopped = false;
  private nextAttempt = 0;

  watch(jobId: string, notify: () => void): () => void {
    const listeners = this.channels.get(jobId) ?? new Set();
    listeners.add(notify); this.channels.set(jobId, listeners);
    return () => { listeners.delete(notify); if (!listeners.size) this.channels.delete(jobId); };
  }

  async listen(): Promise<void> {
    if (this.starting) return this.starting;
    if (this.stopped || this.client || Date.now() < this.nextAttempt) return;
    const client = new pg.Client({ connectionTimeoutMillis: 2500, application_name: 'starport_event_wakeup' });
    this.client = client;
    const lost = () => { if (this.client === client) { this.client = undefined; this.nextAttempt = Date.now() + 1500; } };
    client.on('error', lost); client.on('end', lost);
    client.on('notification', msg => {
      if (msg.channel !== 'starport_job_event_v1' || !msg.payload) return;
      for (const notify of this.channels.get(msg.payload) ?? []) notify();
    });
    this.starting = (async () => {
      try { await client.connect(); await client.query('LISTEN starport_job_event_v1'); }
      catch { lost(); await client.end().catch(() => {}); } // heartbeat re-reads, then repairs LISTEN
    })();
    try { await this.starting; } finally { this.starting = undefined; }
  }

  async close(): Promise<void> {
    this.stopped = true;
    await this.starting;
    await this.client?.end().catch(() => {});
    this.channels.clear();
  }
}
