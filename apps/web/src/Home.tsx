import { useEffect, useMemo, useRef, useState } from 'react';
import type { GameCard } from '@starport/contracts';
import { catalogTags, filterCatalog } from './catalog-search.ts';

const dateFormat = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' });

function OrbitIllustration() {
  return <svg viewBox="0 0 490 260" className="hero-orbit" aria-hidden="true" fill="none">
    <defs>
      <radialGradient id="orbit-glow"><stop stopColor="#6547c6" stopOpacity=".44"/><stop offset="1" stopColor="#222044" stopOpacity="0"/></radialGradient>
      <linearGradient id="orbit-planet" x1="0" x2="1" y1="0" y2="1" gradientUnits="objectBoundingBox"><stop stopColor="#cef6ff"/><stop offset=".45" stopColor="#8c7af9"/><stop offset="1" stopColor="#292052"/></linearGradient>
      <pattern id="orbit-grid" width="24" height="24" patternUnits="userSpaceOnUse"><path d="M 0 24 V 0 H 24" stroke="#8970aa" opacity=".2"/></pattern>
    </defs>
    <path d="M77 21h391v220H77z" fill="url(#orbit-grid)" />
    <ellipse cx="317" cy="130" rx="170" ry="128" fill="url(#orbit-glow)"/>
    <path d="M469 45V21h-24 M101 21H77v24 M77 217v24h24 M445 241h24v-24" stroke="#a390d7" opacity=".65"/>
    <circle cx="326" cy="126" r="87" stroke="#9a89c9" strokeOpacity=".35" strokeDasharray="2 7"/>
    <ellipse cx="326" cy="126" rx="126" ry="43" transform="rotate(-28 326 126)" stroke="#aa92ff" strokeOpacity=".55"/>
    <circle cx="326" cy="126" r="48" fill="url(#orbit-planet)"/>
    <path d="M222 174c30 14 103-7 168-47 29-18 46-36 49-45" stroke="#dac9ff" strokeWidth="2" strokeLinecap="round"/>
    <circle cx="394" cy="124" r="4" fill="#edddff"/>
    <path d="M224 77v22m-11-11h22M433 196v14m-7-7h14M192 165v12m-6-6h12" stroke="#cab6ff" strokeLinecap="round"/>
    <circle cx="270" cy="55" r="2" fill="#f0dfff"/><circle cx="445" cy="58" r="2" fill="#f0dfff"/><circle cx="300" cy="207" r="2" fill="#f0dfff"/>
    <text x="96" y="223" fill="#c5b5ef" fontFamily="monospace" fontSize="9" letterSpacing="2">STARPORT / ARCADE</text>
  </svg>;
}

const isCampaign=(game:GameCard)=>game.tags.includes('完整战役');
const isChapter=(game:GameCard)=>game.tags.includes('可试玩首章');

function CatalogCard({ game, refreshCover }: { game: GameCard; refreshCover: () => void }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [game.coverUrl]);
  return <article className="game-card" data-testid="game-card">
    <div className="card-art">
      {!failed ? <img src={game.coverUrl} alt="" width="640" height="320" loading="lazy" referrerPolicy="no-referrer"
        onError={() => { setFailed(true); refreshCover(); }} /> : <span className="art-unavailable">封面暂不可用</span>}
      <span className="card-badge"><span aria-hidden="true">◆</span> {isCampaign(game)?'完整战役':isChapter(game)?'首章试玩':'街机短局'}</span>
    </div>
    <div className="card-body">
      <div className="card-tags" aria-label="标签">{game.tags.filter(tag => !['完整战役','可试玩首章'].includes(tag)).map(tag => <span key={tag}>{tag}</span>)}</div>
      <h3>{game.title}</h3>
      <p>{game.summary}</p>
      <div className="card-meta"><span>{game.author}</span><time dateTime={game.publishedAt}>{dateFormat.format(new Date(game.publishedAt))}</time></div>
      <a className="button button-secondary play-link" href={`/games/${encodeURIComponent(game.gameId)}`} data-testid="play-link" aria-label={`游玩 ${game.title}`}>
        开始游戏 <span aria-hidden="true">↗</span>
      </a>
    </div>
  </article>;
}

export function Home() {
  const [games, setGames] = useState<GameCard[]>();
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [coverRefreshAt, setCoverRefreshAt] = useState(0);
  const [query, setQuery] = useState('');
  const [activeTag, setActiveTag] = useState('');
  const searchInput = useRef<HTMLInputElement>(null);
  const tagSelect = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    const abort = new AbortController();
    void (async () => {
      try {
        const response = await fetch('/api/games', { signal: AbortSignal.any([abort.signal, AbortSignal.timeout(12000)]), cache: 'no-store' });
        if (!response.ok) throw new Error('Catalog unavailable');
        const result = await response.json() as { items: GameCard[] };
        if (!Array.isArray(result.items)) throw new Error('Catalog invalid');
        if (!abort.signal.aborted) { setGames(result.items); setFailed(false); }
      } catch {
        if (!abort.signal.aborted) setFailed(true);
      }
    })();
    return () => abort.abort();
  }, [reload]);
  // Operational labels are not genres. The API list still determines publication and order.
  const playerCatalog = useMemo(() => (games ?? []).map(game => ({ ...game, tags: game.tags.filter(tag => !['本地演示', '回归'].includes(tag)) })), [games]);
  const tags = useMemo(() => catalogTags(playerCatalog), [playerCatalog]);
  const visibleGames = filterCatalog(playerCatalog, query, activeTag);
  const filtersActive = query.trim() !== '' || activeTag !== '';
  const campaigns = visibleGames.filter(isCampaign);
  const chapters = visibleGames.filter(isChapter);
  const quick = visibleGames.filter(game => !isChapter(game) && !isCampaign(game));
  const card=(game:GameCard)=><CatalogCard key={game.gameId} game={game} refreshCover={()=>{
    if(Date.now()-coverRefreshAt>20_000){setCoverRefreshAt(Date.now());setReload(n=>n+1);}
  }} />;
  return <>
    <section className="hero" aria-labelledby="home-heading">
      <OrbitIllustration />
      <div className="hero-content">
        <p className="eyebrow"><span className="signal"/> STARPORT GAME WORKSHOP</p>
        <h1 id="home-heading">点开就能玩，<br />也能<span>自己造一局。</span></h1>
        <p className="hero-copy">挑一款现成的小游戏直接开局，或者去创作台写几句话，做一款只属于你的 2D 游戏。</p>
        <div className="hero-actions"><a className="button" href="#game-catalog">挑一款开玩 <span aria-hidden="true">↓</span></a></div>
      </div>
    </section>
    <section id="game-catalog" className="catalog" aria-labelledby="catalog-heading">
      <div className="section-heading"><div><p className="eyebrow">01 / GAME COLLECTION</p><h2 id="catalog-heading">作品广场</h2></div>
        {games && <span className="count-label" data-testid="game-count" role="status">
          {filtersActive && games.length > 0 ? `显示 ${visibleGames.length} / ${games.length} 款` : `${games.length} 款已发布`}
        </span>}</div>
      {failed && <div className="notice" role="alert"><span>未能获取游戏列表。</span><button className="button button-secondary" onClick={() => { setFailed(false); setReload(n => n + 1); }}>重试</button></div>}
      {!failed && !games && <p role="status" className="notice">正在打开广场…</p>}
      {games && games.length > 0 && <div className="home-catalog__filters" role="search" aria-label="已发布作品">
        <div className="home-catalog__field">
          <label htmlFor="home-catalog-query">搜索作品</label>
          <input ref={searchInput} id="home-catalog-query" className="home-catalog__control" type="search"
            placeholder="标题、简介、作者或标签" aria-describedby="home-catalog-search-help"
            value={query} onChange={event => setQuery(event.target.value)} />
        </div>
        <div className="home-catalog__field">
          <label htmlFor="home-catalog-tag">按标签筛选</label>
          <div className="home-catalog__tag-controls">
            <select ref={tagSelect} id="home-catalog-tag" className="home-catalog__control"
              value={activeTag} onChange={event => setActiveTag(event.target.value)}>
              <option value="">全部标签</option>
              {activeTag && !tags.includes(activeTag) && <option value={activeTag}>{activeTag}（当前列表无此标签）</option>}
              {tags.map(tag => <option key={tag} value={tag}>{tag}</option>)}
            </select>
            <button type="button" className="button button-secondary" disabled={!activeTag}
              onClick={() => { setActiveTag(''); tagSelect.current?.focus(); }}>清除标签</button>
          </div>
        </div>
        <p id="home-catalog-search-help" className="home-catalog__hint">用关键词或玩法标签找一局想玩的游戏。</p>
      </div>}
      {games?.length === 0 && <div className="notice home-catalog__empty">
        <div><h3>还没有发布的游戏。</h3><p>你可以在创作台制作并发布新作品。</p></div>
        <a className="button button-secondary" href="/create">去创作台</a>
      </div>}
      {games && games.length > 0 && visibleGames.length === 0 && <div className="notice home-catalog__empty">
        <div><h3>当前列表没有符合条件的作品。</h3><p>试试换个关键词，或清空筛选。</p></div>
        <button type="button" className="button button-secondary"
          onClick={() => { setQuery(''); setActiveTag(''); searchInput.current?.focus(); }}>清空筛选</button>
      </div>}
      {campaigns.length>0 && <section className="catalog-group" data-testid="catalog-campaigns" aria-labelledby="campaign-heading">
        <div className="catalog-group__intro"><h3 id="campaign-heading">完整战役</h3><p>四款玩法完全不同的完整作品，不用登录，点开直接玩。</p></div>
        <div className="game-grid">{campaigns.map(card)}</div>
      </section>}
      {chapters.length>0 && <section className="catalog-group" data-testid="catalog-chapters" aria-labelledby="chapter-heading">
        <div className="catalog-group__intro"><h3 id="chapter-heading">首章试玩</h3><p>从第一处现场出发，玩到本章终点。</p></div>
        <div className="game-grid">{chapters.map(card)}</div>
      </section>}
      {quick.length>0 && <section className="catalog-group" data-testid="catalog-short" aria-labelledby="short-heading">
        <div className="catalog-group__intro"><h3 id="short-heading">街机短局</h3></div><div className="game-grid">{quick.map(card)}</div>
      </section>}
    </section>
  </>;
}
