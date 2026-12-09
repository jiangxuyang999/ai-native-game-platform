"""Render our original game scores. Runtime uses the checked-in Ogg files, not Python.
Optional build deps: numpy and ffmpeg with libvorbis (or imageio-ffmpeg).
Each pair has identical loop length. Pulse stems vary with play, danger and rest.
"""
from pathlib import Path
import hashlib, json, os, shutil, subprocess
import numpy as np
ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'apps/web/src/soundtrack/audio'
SR = 32000
TAU = np.pi*2
# tempo, quarter notes/bar, tonic MIDI, progression (root offset and intervals),
# two complementary four-bar phrases (time within bar, pitch in semitones, hold).
SCORES = {
 'adventure': (80,3,50,[-0,5,10,7,0,3,5,7], [(0,7,1.4),(1.5,10,.65),(2.25,12,.65)],[(.5,14,1.45),(2,12,.85)]),
 'defense': (108,4,41,[0,0,5,3,0,8,5,7],[(.5,7,.45),(1.5,12,.7),(2.75,10,.35),(3.5,7,.35)],[(.25,3,.43),(1,10,.8),(2.5,7,.8)]),
 'mystery': (66,3,48,[0,8,5,7,3,8,5,7],[(.5,14,1.22),(2,10,.8)],[(0,7,1.45),(2.25,3,.6)]),
 'rogue': (133,4,40,[0,0,3,10,0,5,8,7],[(.25,7,.43),(1,12,.65),(2,15,.24),(2.75,14,.52)],[(0,12,.6),(1.75,7,.43),(3,10,.5),(3.6,7,.25)]),
 'arcade': (126,4,60,[0,5,9,7,0,9,5,7],[(0,4,.42),(.75,7,.5),(1.5,12,.43),(2.5,14,.55)],[(.25,7,.5),(1.5,4,.44),(2.25,9,.73)])
}

def make(fam, cfg):
    bpm,beats,root,roots,phraseA,phraseB=cfg
    beat=60/bpm; bars=len(roots); size=round(SR*beat*beats*bars)
    rng=np.random.default_rng(int(hashlib.sha256(fam.encode()).hexdigest()[:8],16))
    bed=np.zeros((size,2),np.float64); pulse=bed.copy()
    def put(dest, pos, a, pan):
        k=round(pos*beat*SR)%size; n=min(len(a),size); lr=np.array([np.sqrt((1-pan)*.5),np.sqrt((1+pan)*.5)])
        tail=min(n,size-k); dest[k:k+tail]+=a[:tail,None]*lr
        if tail<n: dest[:n-tail]+=a[tail:n,None]*lr
    def note(dest,on,midi,dur,gain,kind,pan=0):
        sustain=max(.04,dur*beat); tail={'pad':.48,'felt':.41,'glass':.63,'pluck':.22,'pulse':.06,'bass':.09}[kind]; t=np.arange(round((sustain+tail)*SR))/SR
        f=440*2**((midi-69)/12); vibrato=.018*np.sin(TAU*t*4.4)*(1-np.exp(-4*t)); phase=TAU*f*t+vibrato
        if kind=='pad':
            x=(np.sin(phase)+.37*np.sin(2*phase)+.14*np.sin(3*phase)+.54*np.sin(phase*1.0017))/2.0
            env=np.minimum(1,t/.22)*(.74+.11*np.sin(t*2.12))
        elif kind=='felt':
            x=(np.sin(phase)+.49*np.exp(-2.7*t)*np.sin(2.002*phase)+.18*np.exp(-5*t)*np.sin(3.007*phase)+.1*np.sin(phase*.999))/1.7
            env=np.minimum(1,t/.012)*np.exp(-2.2*t)
        elif kind=='glass':
            x=(np.sin(phase)+.29*np.exp(-2.4*t)*np.sin(phase*2.71)+.2*np.exp(-5*t)*np.sin(phase*4.08))/1.49
            env=np.minimum(1,t/.011)*np.exp(-1.7*t)
        elif kind=='bass':
            x=np.sin(phase)+.22*np.exp(-5*t)*np.sin(phase*2)+.09*np.sin(phase*3)
            env=np.minimum(1,t/.022)*(.5+.5*np.exp(-4*t))
        else:
            x=sum(np.sin(phase*h)*(np.exp(-t*(h-1)*6) if kind=='pluck' else 1)/(h**1.4) for h in (1,2,3,4,5)) / 1.72
            env=np.minimum(1,t/.012)*np.exp(-t*(3.3 if kind=='pluck' else 1.65))
        env*=np.where(t<sustain,1,np.maximum(0,1-(t-sustain)/tail)**2)
        put(dest,on,x*env*gain,pan)
    def hit(on,kind,gain):
        d={'kick':.22,'brush':.15,'hat':.055,'click':.09}[kind]; t=np.arange(round(SR*d))/SR
        noise=rng.normal(0,1,len(t)); hi=np.diff(noise,prepend=noise[0]);
        if kind=='kick': y=np.sin(TAU*(51*t+3.5*(1-np.exp(-28*t))))*np.exp(-17*t)
        elif kind=='brush': y=(.42*hi+.31*np.sin(TAU*178*t))*np.exp(-32*t)
        elif kind=='hat': y=.44*hi*np.exp(-71*t)
        else: y=(.5*np.sin(TAU*669*t)+.2*hi)*np.exp(-49*t)
        put(pulse,on,y*np.minimum(1,t/.003)*gain,float(rng.uniform(-.32,.32)))
    for bar,step in enumerate(roots):
        base=bar*beats; r=root+step
        major=fam=='arcade' or step in (3,8,10); iv=[0,4 if major else 3,7,14 if bar%3 else 10]
        for j,ivl in enumerate(iv): note(bed,base+.045*j,r+12+ivl,beats-.26,.091,'pad',[-.57,.35,-.25,.61][j])
        for j in range(beats*2):
            if fam=='mystery' and j not in (0,3): continue
            off=j*.5+(.065 if j%2 and fam in ('mystery','adventure') else 0)
            note(bed,base+off,r+12+iv[(j+bar%2)%4],.28 if fam=='rogue' else .53,.065 if j else .095,'felt' if fam=='mystery' else 'pluck',(-1)**j*.29)
        lead='felt' if fam=='mystery' else 'glass' if fam=='adventure' else 'pulse' if fam in ('rogue','arcade') else 'pluck'
        for off,p,d in (phraseA if bar%4<2 else phraseB):
            if bar==7 and off>1: continue
            note(bed,base+off,root+24+p+(2 if bar%4==2 else 0),d,.182,lead,-.12 if bar%2==0 else .17)
        note(bed,base,r-12,beats*.9,.233,'bass');
        for j in range(beats):
            if fam in ('rogue','arcade','defense'):
                hit(base+j,'kick' if j%2==0 else 'brush',.28 if j%2==0 else .19);hit(base+j+.5,'hat',.09)
                note(pulse,base+j+.5,r+(7 if j==3 else 0),.27,.16,'bass',0)
            elif fam=='adventure':
                hit(base+j,'kick' if j==0 else 'click',.15 if j==0 else .064);note(pulse,base+j+.5,r+19,.36,.065,'glass',.41)
            elif j==2: hit(base+2.55,'brush',.086); note(pulse,base+1,r+19,.65,.071,'felt',-.48)
    # Circular room reflections: tails from bar eight naturally feed bar one.
    for lag,gain in ((.19,.22),(.37,.12),(.71,.05)): bed+=np.roll(bed[:,::-1],round(lag*SR),axis=0)*gain
    peak=max(np.abs(bed).max(),np.abs(bed+pulse*.85).max()); scale=.79/max(peak,.66)
    ff=os.environ.get('FFMPEG_EXECUTABLE') or shutil.which('ffmpeg')
    if not ff:
        from imageio_ffmpeg import get_ffmpeg_exe
        ff=get_ffmpeg_exe()
    info={}
    for name,st in (('bed',bed),('pulse',pulse)):
        path=OUT/f'{fam}-{name}.ogg'; audio=np.clip(st*scale,-.93,.93).astype('<f4')
        subprocess.run([ff,'-y','-v','error','-f','f32le','-ar',str(SR),'-ac','2','-i','pipe:0','-c:a','libvorbis','-q:a','3',str(path)],input=audio.tobytes(),check=True)
        info[name]={'rms':round(float(np.sqrt(np.mean(audio**2))),4),'bytes':path.stat().st_size}
    return dict(bpm=bpm,bars=bars,beatsPerBar=beats,seconds=round(size/SR,3),**info)
if __name__=='__main__':
    OUT.mkdir(parents=True,exist_ok=True)
    print(json.dumps({f:make(f,c) for f,c in SCORES.items()},ensure_ascii=False,indent=2))