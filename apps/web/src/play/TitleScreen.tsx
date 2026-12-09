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
    <summary><span className="title-help__chevron" aria-hidden="true"/>上手提示</summary>
    <div className="title-help__body">
      <p><strong>开局第一步</strong> {bill.first}</p>
      {bill.tip && <p className="title-help__tip">{bill.tip}</p>}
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
      <span data-testid="play-status" data-state="title">{bill.genre}<b aria-hidden="true"> · </b>{bill.span}</span>
    </div>
    <div className="title-screen__body">
      <div className="title-screen__locator"><i className="play-emblem" aria-hidden="true"/>{bill.place} · {bill.role}</div>
      <h1 id="play-game-title">{artifact.spec.title}</h1>
      <div className="title-screen__brief">
        {bill.hook && <p className="title-screen__hook">{bill.hook}</p>}
        <p className="title-screen__goal">{bill.goal}</p>
      </div>
      <ul className="title-screen__keys" aria-label="核心操作">
        {bill.controls.map(({ input, action, keyboard }) => <li key={input}>
          {keyboard ? <kbd>{input}</kbd> : <b>{input}</b>}<span>{action}</span>
        </li>)}
      </ul>
      <div className="title-screen__menu">
        <button type="button" ref={start} className="play-button play-button--primary" data-testid="play-start" onClick={onStart}>
          <span aria-hidden="true">▶</span> {onResume ? '重新开始' : '开始游戏'}
        </button>
        {onResume && <button type="button" className="play-button play-button--glass" data-testid="play-resume" onClick={onResume}>
          <span data-testid="play-continue"><span aria-hidden="true">↶</span> 继续上次进度</span>
        </button>}
      </div>
      {progress}
      <TitleHelp bill={bill}/>
    </div>
    <i className="title-screen__corner" aria-hidden="true"/>
  </header>;
}
