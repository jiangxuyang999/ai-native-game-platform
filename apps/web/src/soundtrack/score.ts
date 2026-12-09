export type MusicFamily = 'adventure'|'defense'|'mystery'|'rogue'|'arcade';
export type MusicMood = 'play'|'danger'|'rest'|'ending';
export const musicTitles: Record<MusicFamily,string> = {adventure:'两盏灯之间',defense:'断桥脉冲',mystery:'封泥未干',rogue:'回收场夜班',arcade:'碎星短跑'};
const audio:Record<MusicFamily, readonly [URL,URL]> = {
  adventure:[new URL('./audio/adventure-bed.ogg',import.meta.url),new URL('./audio/adventure-pulse.ogg',import.meta.url)],
  defense:[new URL('./audio/defense-bed.ogg',import.meta.url),new URL('./audio/defense-pulse.ogg',import.meta.url)],
  mystery:[new URL('./audio/mystery-bed.ogg',import.meta.url),new URL('./audio/mystery-pulse.ogg',import.meta.url)],
  rogue:[new URL('./audio/rogue-bed.ogg',import.meta.url),new URL('./audio/rogue-pulse.ogg',import.meta.url)],
  arcade:[new URL('./audio/arcade-bed.ogg',import.meta.url),new URL('./audio/arcade-pulse.ogg',import.meta.url)],
};
const mix:Record<MusicMood,readonly [number,number,number]>={play:[.68,.55,10000], danger:[.75,.98,14000],rest:[.61,.12,6100],ending:[.68,.05,7600]};

// Two aligned, original recordings: harmony and instruments + scored rhythm.
// These are trusted host assets; the game sandbox has no network permission.
export function createScore() {
  let ctx:AudioContext|undefined, volume:GainNode|undefined, filter:BiquadFilterNode|undefined, gains:GainNode[]=[];
  let stems:AudioBufferSourceNode[]=[], loading:AbortController|undefined, generation=0, disposed=false;
  let mood:MusicMood='play', muted=false, paused=false, subscribed=false;
  function apply() {
    if(!ctx||!volume||!filter||ctx.state==='closed')return;
    const quiet=paused||muted||document.hidden, now=ctx.currentTime, [bed,pulse,hz]=mix[mood];
    const set=(p:AudioParam,v:number)=>{p.cancelScheduledValues(now);p.setTargetAtTime(v,now,.10);};
    set(volume.gain,quiet?0:.55);set(filter.frequency,hz); if(gains[0])set(gains[0].gain,bed);if(gains[1])set(gains[1].gain,pulse);
    if((paused||document.hidden) && ctx.state==='running')void ctx.suspend().catch(()=>{});
    if(!paused&&!document.hidden&&!muted&&ctx.state==='suspended')void ctx.resume().catch(()=>{});
  }
  const visibility=()=>apply();
  function clearSources(){
    loading?.abort(); loading=undefined;
    for(const node of stems){try{node.stop();}catch{/* may not have started */}node.disconnect();}
    for(const node of gains)node.disconnect(); stems=[]; gains=[];
  }
  return {
    start(family:MusicFamily){
      if(disposed||!(family in audio))return; clearSources(); const current=++generation;
      try {
        // Called directly from the start/continue click, before awaiting any I/O.
        ctx??=new AudioContext(); if(ctx.state==='suspended'&&!document.hidden&&!paused)void ctx.resume().catch(()=>{});
        if(!volume){volume=ctx.createGain();volume.gain.value=0;filter=ctx.createBiquadFilter();filter.type='lowpass';filter.Q.value=.25;filter.connect(volume);volume.connect(ctx.destination);}
        if(!subscribed){document.addEventListener('visibilitychange',visibility);subscribed=true;}
        const ac=ctx, bus=filter!, ctrl=new AbortController();loading=ctrl; apply();
        void Promise.all(audio[family].map(async url=>{
          const r=await fetch(url,{signal:ctrl.signal,credentials:'same-origin',mode:'same-origin'});if(!r.ok)throw new Error('TRACK_UNAVAILABLE');
          return ac.decodeAudioData(await r.arrayBuffer());
        })).then(buffers=>{
          if(disposed||current!==generation||ctrl.signal.aborted)return;
          const start=ac.currentTime+.04, duration=Math.min(...buffers.map(b=>b.duration));
          for(const buffer of buffers){const source=ac.createBufferSource(), gain=ac.createGain();source.buffer=buffer;source.loop=true;source.loopEnd=duration;gain.gain.value=0;source.connect(gain);gain.connect(bus);stems.push(source);gains.push(gain);source.start(start);}
          apply();
        }).catch(()=>{/* Music is optional; a missing decoder must never stop a game. */});
      }catch{/* No Web Audio on this device. */}
    },
    setMood(next:MusicMood){if(mood!==next){mood=next;apply();}},
    setMuted(value:boolean){muted=value;apply();},setPaused(value:boolean){paused=value;apply();},
    dispose(){if(disposed)return;disposed=true;++generation;clearSources();if(subscribed)document.removeEventListener('visibilitychange',visibility);filter?.disconnect();volume?.disconnect();if(ctx&&ctx.state!=='closed')void ctx.close().catch(()=>{});},
  };
}