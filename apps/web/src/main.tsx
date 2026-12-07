import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { storageProbe } from '@starport/contracts';
import type { StorageProbeDescriptor } from '@starport/contracts';
import './style.css';

type Result = { path: string; signed: number; unsigned: string };

function App() {
  const [result, setResult] = useState<Result>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  async function probe() {
    setLoading(true);
    setError(false);
    setResult(undefined);
    try {
      const ticket = await fetch('/api/diagnostics/storage', { cache: 'no-store' });
      if (!ticket.ok) throw new Error('Missing probe descriptor');
      const desc: StorageProbeDescriptor = await ticket.json();
      const options = { credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', redirect: 'error' } as const;
      const signed = await fetch(desc.signedUrl, options);
      if (!signed.ok || (await signed.json()).marker !== storageProbe.marker) throw new Error('Invalid marker');
      const unsigned = await fetch(desc.unsignedUrl, options).then(r => String(r.status), () => '浏览器拦截，请用 Network 或验收脚本核对 HTTP 状态');
      setResult({ path: new URL(desc.unsignedUrl).pathname, signed: signed.status, unsigned });
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }
  return <main>
    <p className="eyebrow">STARPORT / 工程验证</p>
    <h1>星港游戏工坊</h1>
    <p>在浏览器里检查私有对象的短效读取。探针不是游戏，不调用模型。</p>
    <button disabled={loading} onClick={() => void probe()}>{loading ? '读取中…' : '运行对象存储探针'}</button>
    {error && <p role="alert">读取未成功。检查 API、对象存储和浏览器可达地址后重试。</p>}
    {result && <dl data-testid="probe-result" aria-live="polite">
      <dt>对象路径</dt><dd><code>{result.path}</code></dd>
      <dt>短效签名 GET</dt><dd>{result.signed} · 标记已核对</dd>
      <dt>未签名 GET</dt><dd>{result.unsigned}</dd>
    </dl>}
  </main>;
}

createRoot(document.getElementById('root')!).render(<App />);
