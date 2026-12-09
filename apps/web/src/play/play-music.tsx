import { useCallback, useEffect, useRef, useState } from 'react';
import { createScore } from '../soundtrack/score.ts';
import type { GameFamily } from './billing.ts';
import type { Atmosphere } from './runner-protocol.ts';

type Mood = Atmosphere['mood'] | 'ending';
export function usePlayMusic() {
  const score = useRef<ReturnType<typeof createScore> | null>(null);
  const choice = useRef(true), holding = useRef(false), phrase = useRef<Mood>('play');
  const [enabled, setEnabled] = useState(true), [mood, setMood] = useState<Mood>('play');
  const [muted, setMuted] = useState(true), [available, setAvailable] = useState(true);
  const dispose = useCallback(() => {
    try { score.current?.dispose(); } catch { /* Audio failure never blocks a game. */ }
    score.current = null;
  }, []);
  const reflectMute = useCallback(() => {
    const quiet = !score.current || !choice.current || holding.current || document.hidden;
    setMuted(quiet);
  }, []);
  const start = useCallback((family: GameFamily) => {
    dispose(); holding.current = false; phrase.current = 'play'; setMood('play');
    try {
      score.current = createScore();
      // In the Start/Continue click stack, not after an import, render, or iframe READY.
      score.current.setMuted(!choice.current); score.current.setPaused(false);
      score.current.start(family); score.current.setMood('play'); setAvailable(true); reflectMute();
    } catch { dispose(); setAvailable(false); setMuted(true); }
  }, [dispose, reflectMute]);
  const scene = useCallback((next: Mood, paused: boolean) => {
    if (next !== phrase.current) {
      phrase.current = next; setMood(next);
      try { score.current?.setMood(next); } catch { dispose(); setAvailable(false); }
    }
    if (holding.current !== paused) {
      holding.current = paused;
      try { score.current?.setPaused(paused); } catch { dispose(); setAvailable(false); }
    }
    reflectMute();
  }, [dispose, reflectMute]);
  const stop = useCallback(() => { dispose(); setMuted(true); }, [dispose]);
  useEffect(() => {
    document.addEventListener('visibilitychange', reflectMute);
    window.addEventListener('pagehide', stop);
    return () => { document.removeEventListener('visibilitychange', reflectMute); window.removeEventListener('pagehide', stop); dispose(); };
  }, [reflectMute, stop, dispose]);
  const toggle = () => {
    choice.current = !choice.current; setEnabled(choice.current);
    try { score.current?.setMuted(!choice.current); } catch { dispose(); setAvailable(false); }
    reflectMute();
  };
  return { start, scene, stop, enabled, muted, available, mood, toggle };
}
export function MusicButton({ music }: { music: ReturnType<typeof usePlayMusic> }) {
  return <button type="button" className="play-button" data-testid="play-music" aria-label="背景音乐" aria-pressed={music.enabled && music.available}
    data-mood={music.mood} data-muted={music.muted} disabled={!music.available} onClick={music.toggle}>
    <span aria-hidden="true">♫</span> {music.available ? `配乐：${music.enabled ? '开' : '关'}` : '配乐不可用'}
  </button>;
}
