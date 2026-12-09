import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { Billing } from './billing.ts';
import type { PlayArtifact } from './load-artifact.ts';

function Cover({ blob }: { blob: Blob }) {
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    const url = URL.createObjectURL(blob);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  // No second signed GET and no locally substituted cover, including on older editions.
  return src ? <img className="title-screen__cover" data-testid="play-cover" src={src} alt="" draggable={false} /> : null;
}

function TitleHelp({ bill }: { bill: Billing }) {
  return <details className="title-help">
    <summary><span className="title-help__chevron" aria-hidden="true"/>怎么玩</summary>
    <div className="title-help__body">
      <p><strong>新局第一步</strong> {bill.first}</p>
      <ul className="title-help__controls" aria-label="操作图例">
        {bill.controls.map(({ input, action, keyboard }) => <li key={input}>
          {keyboard ? <kbd>{input}</kbd> : <b>{input}</b>} {action}
        </li>)}
      </ul>
      {bill.tip && <p>{bill.tip}</p>}
    </div>
  </details>;
}

export function TitleScreen({ artifact, bill, onStart, onResume, progress }: {
  artifact: PlayArtifact; bill: Billing; onStart: () => void; onResume?: () => void; progress?: ReactNode;
}) {
  const start = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (document.activeElement === document.body) start.current?.focus({ preventScroll: true }); }, []);
  return <header className="title-screen" data-testid="play-title" aria-labelledby="play-game-title">
    <div className="title-screen__painting"><Cover blob={artifact.cover}/></div>
    <div className="title-screen__mast">
      <span className="title-screen__series"><i aria-hidden="true"/>{bill.mark}</span>
      <span data-testid="play-status" data-state="title">{bill.genre}<b aria-hidden="true"> / </b>{bill.span}</span>
    </div>
    <div className="title-screen__body">
      <div className="title-screen__locator"><i className="play-emblem" aria-hidden="true"/>{bill.place}</div>
      <h1 id="play-game-title">{artifact.spec.title}</h1>
      <div className="title-screen__brief">
        <p className="title-screen__hook"><strong>你是{bill.role}。</strong>{bill.hook}</p>
        <p className="title-screen__goal"><strong>目标</strong> {bill.goal}</p>
      </div>
      <div className="title-screen__menu">
        <button type="button" ref={start} className="play-button play-button--primary" data-testid="play-start" onClick={onStart}>
          <span aria-hidden="true">▶</span> {onResume ? '从头开始' : '开始游戏'}
        </button>
        {onResume && <button type="button" className="play-button play-button--glass" data-testid="play-resume" onClick={onResume}>
          <span data-testid="play-continue"><span aria-hidden="true">↶</span> 继续游戏</span>
        </button>}
      </div>
      {progress}
      <TitleHelp bill={bill}/>
    </div>
    <i className="title-screen__corner" aria-hidden="true"/>
  </header>;
}
