import { useCallback, useEffect, useRef, useState } from 'react';

export interface AuthUser { id: string; email: string; displayName: string }
export interface AuthCredentials { email: string; password: string }
export type AuthMode = 'login' | 'register';
export type AuthState =
  | { status: 'loading' }
  | { status: 'anonymous' }
  | { status: 'authenticated'; user: AuthUser }
  | { status: 'error'; message: string };

export interface AuthController {
  state: AuthState;
  refresh(): Promise<void>;
  authenticate(mode: AuthMode, credentials: AuthCredentials): Promise<AuthUser>;
  logout(): Promise<void>;
}

export class AuthRequestError extends Error {}

// Nginx sets `Referrer-Policy: no-referrer`; explicitly use the same-origin policy
// for app API requests so browsers serialize the expected Origin on POSTs.
const requestOptions = {
  mode: 'same-origin', credentials: 'same-origin', cache: 'no-store',
  redirect: 'error', referrerPolicy: 'same-origin',
} as const satisfies RequestInit;

async function request(path: 'me' | 'login' | 'register' | 'logout', options?: RequestInit): Promise<Response> {
  try {
    return await fetch(`/api/auth/${path}`, { ...requestOptions, ...options });
  } catch {
    throw new AuthRequestError('无法连接服务，请重试。');
  }
}

async function responseError(response: Response): Promise<AuthRequestError> {
  const payload = await response.json().catch(() => null) as { error?: { message?: unknown } } | null;
  const message = payload?.error?.message;
  return new AuthRequestError(typeof message === 'string' && message ? message : '操作未成功，请重试。');
}

async function readUser(response: Response): Promise<AuthUser> {
  if (!response.ok) throw await responseError(response);
  const user = await response.json().catch(() => null) as Partial<AuthUser> | null;
  if (typeof user?.id !== 'string' || !user.id || typeof user.email !== 'string'
    || typeof user.displayName !== 'string') {
    throw new AuthRequestError('服务未返回有效的会话信息。');
  }
  return { id: user.id, email: user.email, displayName: user.displayName };
}

/** Call once in the app shell. Browser cookie + /me are the source of session truth. */
export function useAuth(): AuthController {
  const [state, setState] = useState<AuthState>({ status: 'loading' });
  const currentRead = useRef<AbortController | null>(null);
  const mutating = useRef(false);

  const refresh = useCallback(async () => {
    if (mutating.current) return;
    currentRead.current?.abort();
    const read = new AbortController();
    currentRead.current = read;
    setState({ status: 'loading' });
    try {
      const response = await request('me', { signal: read.signal });
      const next: AuthState = response.status === 401
        ? { status: 'anonymous' }
        : { status: 'authenticated', user: await readUser(response) };
      if (!read.signal.aborted) setState(next);
    } catch (error) {
      if (!read.signal.aborted) setState({
        status: 'error', message: error instanceof AuthRequestError ? error.message : '无法确认登录状态，请重试。',
      });
    } finally {
      if (currentRead.current === read) currentRead.current = null;
    }
  }, []);

  useEffect(() => {
    void refresh();
    return () => currentRead.current?.abort();
  }, [refresh]);

  const write = useCallback(async <T>(perform: () => Promise<T>, next: (result: T) => AuthState): Promise<T> => {
    if (mutating.current) throw new AuthRequestError('已有操作正在进行，请稍候。');
    mutating.current = true;
    try {
      const result = await perform();
      // A slower `/me` must not overwrite a completed login or logout.
      currentRead.current?.abort();
      setState(next(result));
      return result;
    } finally {
      mutating.current = false;
    }
  }, []);

  const authenticate = useCallback((mode: AuthMode, { email, password }: AuthCredentials) => write(async () => {
    const response = await request(mode, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }),
    });
    return readUser(response);
  }, (user) => ({ status: 'authenticated', user })), [write]);

  const logout = useCallback(() => write(async () => {
    const response = await request('logout', { method: 'POST' });
    if (response.status !== 204) throw await responseError(response);
  }, () => ({ status: 'anonymous' })), [write]);

  return { state, refresh, authenticate, logout };
}
