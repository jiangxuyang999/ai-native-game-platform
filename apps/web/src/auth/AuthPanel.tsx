import { useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { AuthRequestError } from './useAuth.ts';
import type { AuthController, AuthMode } from './useAuth.ts';

export interface AuthPanelProps {
  onSubmit: AuthController['authenticate'];
  initialMode?: AuthMode;
}

export function AuthPanel({ onSubmit, initialMode = 'login' }: AuthPanelProps) {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const register = mode === 'register';
  const action = register ? '注册' : '登录';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      await onSubmit(mode, { email, password });
      setPassword('');
    } catch (error) {
      setMessage(error instanceof AuthRequestError ? error.message : '操作未成功，请重试。');
    } finally {
      setBusy(false);
    }
  }

  return <section className="auth-panel" aria-label={`邮箱${action}`}>
    <h2>邮箱{action}</h2>
    <form method="post" onSubmit={submit} aria-busy={busy}>
      <p><label>邮箱 <input type="email" name="email" autoComplete="email" maxLength={254}
        value={email} required onChange={(event) => setEmail(event.target.value)} /></label></p>
      <p><label>密码 <input type="password" name="password" autoComplete={register ? 'new-password' : 'current-password'}
        maxLength={128} value={password} required onChange={(event) => setPassword(event.target.value)} /></label></p>
      {register && <p>至少 12 个字符，UTF-8 编码最多 128 字节。</p>}
      {message && <p role="alert">{message}</p>}
      <button type="submit" disabled={busy}>{busy ? '请稍候…' : action}</button>
    </form>
    <p><button type="button" disabled={busy} onClick={() => {
      setMode(register ? 'login' : 'register');
      setPassword('');
      setMessage('');
    }}>{register ? '已有账号？登录' : '没有账号？注册'}</button></p>
  </section>;
}

export interface AuthGateProps { auth: AuthController; children: ReactNode }

/** Wrap protected UI only; it is not a substitute for requireUser on the API. */
export function AuthGate({ auth, children }: AuthGateProps) {
  switch (auth.state.status) {
    case 'loading': return <p role="status">正在确认登录状态…</p>;
    case 'error': return <section aria-label="登录状态">
      <p role="alert">{auth.state.message}</p>
      <button type="button" onClick={() => void auth.refresh()}>重试</button>
    </section>;
    case 'anonymous': return <AuthPanel onSubmit={auth.authenticate} />;
    case 'authenticated': return <>{children}</>;
  }
}

export interface LogoutButtonProps { onLogout: AuthController['logout'] }

export function LogoutButton({ onLogout }: LogoutButtonProps) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function submit() {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      await onLogout();
    } catch (error) {
      setMessage(error instanceof AuthRequestError ? error.message : '退出失败，请重试。');
    } finally {
      setBusy(false);
    }
  }
  return <>
    <button type="button" disabled={busy} onClick={() => void submit()}>{busy ? '退出中…' : '退出登录'}</button>
    {message && <span role="alert">{message}</span>}
  </>;
}
