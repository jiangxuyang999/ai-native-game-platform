import { createRoot } from 'react-dom/client';
import { AuthGate, LogoutButton, useAuth } from './auth/index.ts';
import { CreateWorkspace } from './create/CreateWorkspace.tsx';
import { Home } from './Home.tsx';
import { PlayView } from './play/PlayView.tsx';
import { StorageProbe } from './StorageProbe.tsx';
import './style.css';

const pathname = window.location.pathname.replace(/\/$/u, '') || '/';
const gameId = /^\/games\/([A-Za-z0-9_-]{1,80})$/u.exec(pathname)?.[1];
const exitPlay = () => window.location.assign('/#game-catalog');

function Brand() {
  return <a className="brand" href="/" aria-label="星港游戏工坊首页">
    <span className="brand-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="23" height="23" fill="none">
      <circle cx="12" cy="12" r="5" stroke="currentColor" strokeWidth="1.45"/>
      <ellipse cx="12" cy="12" rx="10" ry="3" stroke="currentColor" strokeWidth="1.35" transform="rotate(-31 12 12)"/>
      <circle cx="18.5" cy="7.5" r="1.35" fill="#a4f4df"/>
    </svg></span>
    <span>星港游戏工坊</span>
  </a>;
}

function App() {
  const auth = useAuth();
  const isHome = pathname === '/';
  const isCreate = pathname === '/create';
  const isLogin = pathname === '/account';
  return <>
    <header className={`app-header${gameId ? ' app-header--play' : ''}`}><div className="app-header-inner">
      <Brand />
      {!gameId && <nav className="app-nav" aria-label="主要导航"><a href="/" aria-current={isHome ? 'page' : undefined}>游戏广场</a>
        <a href="/create" aria-current={isCreate ? 'page' : undefined}>创作台</a></nav>}
      <div className="account-nav">
        {auth.state.status === 'authenticated' ? <>
          <span className="account-name" data-testid="current-user">{auth.state.user.displayName}</span>
          <LogoutButton onLogout={auth.logout} />
        </> : <a href="/account" className="button button-secondary">登录 / 注册</a>}
      </div>
    </div></header>
    <main className={`app-main${gameId ? ' app-main--play' : ''}`} id="main">
      {isHome ? <Home /> : gameId ? <PlayView gameId={gameId} onExit={exitPlay} progressPending={auth.state.status === 'loading'}
        progressOwner={auth.state.status === 'authenticated' ? auth.state.user.id : auth.state.status === 'anonymous' ? 'anonymous' : null} /> : pathname === '/diagnostics' ?
        <StorageProbe /> : isCreate && auth.state.status === 'authenticated' ? <AuthGate auth={auth}>
          <CreateWorkspace key={auth.state.user.id} userId={auth.state.user.id} onSessionExpired={auth.refresh} />
        </AuthGate> : isCreate || isLogin ? <section className="route-panel">
          <p className="eyebrow">{isCreate ? '星港工坊' : '星港会员'}</p>
          <h1>{isCreate ? '创作台' : '我的星港账号'}</h1>
          <AuthGate auth={auth}>{!isCreate && auth.state.status === 'authenticated' && <>
            <p>已登录为 <strong>{auth.state.user.displayName}</strong>。</p>
            <a className="button" href="/create">打开创作台</a>
          </>}</AuthGate>
        </section> : <section className="route-panel"><h1>没有找到星港页面</h1><p>这个地址可能已变更。</p><a className="button" href="/">回游戏广场</a></section>}
    </main>
    {!gameId && <footer className="app-footer"><div className="app-footer-inner"><span>星港游戏工坊 · STARPORT ARCADE</span>
      </div></footer>}
  </>;
}

createRoot(document.getElementById('root')!).render(<App />);
