import { clamp } from '@/core/rng';
import {
  CULTURE_SOUND_KEYS,
  chestComboFrequency,
  cultureSoundIndex,
  humanize,
  panFromX,
  trophyStageProfile,
} from '@/core/audioMath';
import { prefs } from '@/core/prefs';
import { save } from '@/core/store';
import { primeHearthstoneSamples } from '@/render/hearthstoneSamples';
import { playHearthstoneSfx } from '@/render/hearthstoneSfx';

/* ---------- sound ---------- */
let AC: any=null,master: any,verbIn: any,noiseBuf: any,tearNodes: any=null;
const iosAudio=/iPad|iPhone|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
let audioRebuildAfterReturn=false;

export interface MusicAudioHandles {
  ctx: AudioContext;
  master: GainNode;
  verbIn: ConvolverNode | null;
  noiseBuf: AudioBuffer | null;
}

interface BgmHooks {
  onWake: () => void;
  onHide: () => void;
  onDuck: (targetGain: number, holdSec: number) => void;
}
let bgmHooks: BgmHooks | null = null;
export function setBgmHooks(hooks: BgmHooks): void {
  bgmHooks = hooks;
}

function anyAudioEnabled(): boolean {
  return Boolean(save.sound || prefs.music);
}

function resetAudioContext(){
  const previous=AC;
  if(tearNodes){try{tearNodes.src.stop();}catch{}try{tearNodes.humOsc?.stop();}catch{}tearNodes=null;}
  AC=null;master=null;verbIn=null;noiseBuf=null;
  voiceEnds.length=0;
  if(previous&&previous.state!=='closed'){try{previous.close().catch(()=>{});}catch{}}
}
function resumeAudioContext(){
  if(!anyAudioEnabled()||!AC||document.hidden||AC.state==='closed'||AC.state==='running')return;
  try{AC.resume().then(()=>{if(prefs.music&&!document.hidden)bgmHooks?.onWake();}).catch(()=>{});}catch{}
}
function ensureAudioContext(){
  if(!anyAudioEnabled()||document.hidden)return null;
  if(AC?.state==='closed')resetAudioContext();
  try{
    if(!AC){
      const A=window.AudioContext||(window as any).webkitAudioContext;
      if(!A)return null;
      AC=new A();
      const comp=AC.createDynamicsCompressor();
      comp.threshold.value=-16;comp.knee.value=12;comp.ratio.value=3.5;comp.attack.value=.004;comp.release.value=.2;
      master=AC.createGain();master.gain.value=.85;master.connect(comp);comp.connect(AC.destination);
      const n=AC.sampleRate*2;noiseBuf=AC.createBuffer(1,n,AC.sampleRate);
      const nd=noiseBuf.getChannelData(0);for(let i=0;i<n;i++)nd[i]=Math.random()*2-1;
      // Build stereo reverb impulse response asynchronously so first tap INP stays instantaneous.
      verbIn=AC.createConvolver();
      const wet=AC.createGain();wet.gain.value=.42;verbIn.connect(wet);wet.connect(master);
      const targetAc=AC,targetVerb=verbIn;
      const buildIr=()=>{
        if(AC!==targetAc||targetAc.state==='closed')return;
        const len=Math.floor(targetAc.sampleRate*1.9),ir=targetAc.createBuffer(2,len,targetAc.sampleRate);
        for(let c=0;c<2;c++){
          const d=ir.getChannelData(c);
          for(let i=0;i<len;i++)d[i]=(Math.random()*2-1)*Math.pow(1-i/len,2.6)*(i<320?i/320:1);
        }
        try{targetVerb.buffer=ir;}catch{}
      };
      if(typeof requestIdleCallback==='function')requestIdleCallback(buildIr,{timeout:160});
      else setTimeout(buildIr,24);
    }
    resumeAudioContext();
    if(AC&&prefs.soundTheme==='hearthstone')primeHearthstoneSamples(AC);
    return AC;
  }catch{return null;}
}
export function audio(){
  if(!save.sound||document.hidden)return null;
  return ensureAudioContext();
}
export function musicAudioContext(): MusicAudioHandles | null {
  if(!prefs.music||document.hidden)return null;
  const ctx=ensureAudioContext();
  if(!ctx||!master)return null;
  return {ctx,master,verbIn,noiseBuf};
}
let currentPan = 0;
let currentIntensity = 0;

function connectOut(node: AudioNode, panScale = 1): AudioNode {
  const pan = currentPan * panScale;
  if (Math.abs(pan) > 0.01 && typeof AC.createStereoPanner === 'function') {
    const panner = AC.createStereoPanner();
    panner.pan.value = clamp(pan, -0.85, 0.85);
    node.connect(panner);
    panner.connect(master);
    return panner;
  }
  node.connect(master);
  return node;
}

function route(node,wet){
  const out=connectOut(node,1);
  if(wet>0){const send=AC.createGain();send.gain.value=wet;out.connect(send);send.connect(verbIn);}
}
function shape(gain,t,attack,decay,volume){
  gain.gain.setValueAtTime(.0001,t);
  gain.gain.exponentialRampToValueAtTime(Math.max(.0002,volume),t+attack);
  gain.gain.exponentialRampToValueAtTime(.0001,t+attack+decay);
}
// Phones choke when hundreds of voices sound at once (UR ceremonies used to start ~670), so bells keep to a budget:
// partials above hearing or too quiet to notice are skipped, and when many voices are already ringing only the fundamental plays.
const voiceEnds: number[]=[];
function voicesAt(t){while(voiceEnds.length&&voiceEnds[0]<t)voiceEnds.shift();return voiceEnds.length;}
function addVoice(end){let i=voiceEnds.length;while(i&&voiceEnds[i-1]>end)i--;voiceEnds.splice(i,0,end);}
export interface SoundCue {
  sources: AudioScheduledSourceNode[];
  end: number;
  context?: AudioContext;
  finished: Promise<void> | null;
  visualFinished: boolean;
  waiting: boolean;
  quick?: boolean;
  unlisten?: (() => void) | null;
}

let trackedSound: SoundCue | null = null;
function trackSoundEnd(source: AudioScheduledSourceNode, end: number): void {
  const cue = trackedSound;
  if (!cue) return;
  cue.sources.push(source);
  if (end <= cue.end) return;
  cue.end = end;
  cue.context = AC;
  cue.finished = new Promise((resolve) => source.addEventListener('ended', () => resolve(), { once: true }));
}

function bell(freq,t,decay,volume,wet=.55){
  const busy=voicesAt(t);
  if(busy>=110&&volume<.06)return;
  for(const [ratio,level] of busy>=60?[[1,1]]:[[1,1],[2.76,.26],[5.4,.1]]){
    if(freq*ratio>15000||volume*level<.003)continue;
    addVoice(t+decay+.1);
    const osc=AC.createOscillator(),gain=AC.createGain();
    osc.type='sine';osc.frequency.value=freq*ratio;
    shape(gain,t,.004,decay/Math.sqrt(ratio),volume*level);
    osc.connect(gain);route(gain,wet);osc.start(t);osc.stop(t+decay+.1);trackSoundEnd(osc,t+decay+.1);
  }
}
function pad(freqs,t,duration,volume){
  const filter=AC.createBiquadFilter();filter.type='lowpass';filter.frequency.value=1500;
  const gain=AC.createGain();
  gain.gain.setValueAtTime(0,t);gain.gain.linearRampToValueAtTime(volume,t+duration*.3);gain.gain.linearRampToValueAtTime(0,t+duration);
  filter.connect(gain);route(gain,.7);
  for(const f of freqs)for(const cents of [-7,7]){
    const osc=AC.createOscillator();osc.type='triangle';osc.frequency.value=f;osc.detune.value=cents;
    osc.connect(filter);osc.start(t);osc.stop(t+duration+.05);trackSoundEnd(osc,t+duration+.05);
  }
}
function hiss(t,duration,volume,{type='bandpass',f0=2000,f1=f0,q=1,attack=.008,wet=.12}={}){
  const src=AC.createBufferSource(),filter=AC.createBiquadFilter(),gain=AC.createGain();
  src.buffer=noiseBuf;filter.type=type;filter.Q.value=q;
  filter.frequency.setValueAtTime(f0,t);filter.frequency.exponentialRampToValueAtTime(f1,t+duration);
  shape(gain,t,attack,Math.max(.01,duration-attack),volume);
  src.connect(filter);filter.connect(gain);route(gain,wet);
  const offset=Math.random()*1.2;
  src.start(t,offset,duration+.1);trackSoundEnd(src,t+Math.min(duration+.1,noiseBuf.duration-offset));
}
function thump(t,f0,f1,duration,volume){
  const osc=AC.createOscillator(),gain=AC.createGain();
  osc.type='sine';osc.frequency.setValueAtTime(f0,t);osc.frequency.exponentialRampToValueAtTime(f1,t+duration);
  shape(gain,t,.006,duration,volume);osc.connect(gain);connectOut(gain,.45);osc.start(t);osc.stop(t+duration+.1);trackSoundEnd(osc,t+duration+.1);
}
function tone(type,f0,f1,t,duration,volume,wet=.2,attack=.01){
  const osc=AC.createOscillator(),gain=AC.createGain(),filter=AC.createBiquadFilter();
  osc.type=type;osc.frequency.setValueAtTime(f0,t);osc.frequency.exponentialRampToValueAtTime(f1,t+duration);
  filter.type='lowpass';filter.frequency.setValueAtTime(Math.max(f0,f1)*3,t);
  shape(gain,t,attack,Math.max(.02,duration-attack),volume);osc.connect(filter);filter.connect(gain);route(gain,wet);osc.start(t);osc.stop(t+duration+.1);trackSoundEnd(osc,t+duration+.1);
}
function pluck(freq,t,duration,volume,{type='triangle',brightness=3.4,slideTo=freq,wet=.45,q=1.2}={}){
  const osc=AC.createOscillator(),filter=AC.createBiquadFilter(),gain=AC.createGain();
  osc.type=type as OscillatorType;
  osc.frequency.setValueAtTime(freq,t);
  if(slideTo!==freq)osc.frequency.exponentialRampToValueAtTime(slideTo,t+Math.min(.14,duration*.55));
  filter.type='lowpass';
  filter.Q.value=q;
  filter.frequency.setValueAtTime(Math.min(12000,freq*brightness),t);
  filter.frequency.exponentialRampToValueAtTime(Math.max(320,freq*1.35),t+duration);
  shape(gain,t,.004,Math.max(.04,duration-.004),volume);
  osc.connect(filter);filter.connect(gain);route(gain,wet);
  osc.start(t);osc.stop(t+duration+.1);trackSoundEnd(osc,t+duration+.1);
}
const NOTE={D2:73.42,A2:110,D3:146.83,A3:220,D4:293.66,E4:329.63,Fs4:369.99,A4:440,Cs5:554.37,D5:587.33,E5:659.25,Fs5:739.99,A5:880,B5:987.77,Cs6:1108.73,D6:1174.66,E6:1318.51,Fs6:1479.98,A6:1760,B6:1975.53,Cs7:2217.46,D7:2349.32};

export interface SfxOptions {
  /** Stereo pan in [-1, 1]; callers usually use panFromElement(...) or panFromRect(...). */
  pan?: number;
  /** Optional secondary intensity/tier hint (e.g., pack tier during chest combo pops). */
  intensity?: number;
}

export function panFromRect(rect?: { x: number; width?: number; w?: number } | null): number {
  if (!rect || typeof innerWidth !== 'number' || innerWidth <= 0) return 0;
  const w = rect.width ?? rect.w ?? 0;
  return panFromX(rect.x + w / 2, innerWidth);
}

export function panFromElement(el?: Element | null): number {
  if (!el) return 0;
  const rect = el.getBoundingClientRect();
  if (!rect.width && !rect.height) return 0;
  return panFromX(rect.x + rect.width / 2, innerWidth);
}

export { cultureSoundIndex };

export function sfx(kind: string, tier = 0, cue: SoundCue | null = null, options?: SfxOptions): void {
  const previous = trackedSound;
  const prevPan = currentPan;
  const prevIntensity = currentIntensity;
  trackedSound = cue;
  currentPan = typeof options?.pan === 'number' && Number.isFinite(options.pan) ? options.pan : 0;
  currentIntensity = typeof options?.intensity === 'number' && Number.isFinite(options.intensity) ? options.intensity : 0;
  try {
    if (
      (kind === 'reveal' && tier >= 2) ||
      ((kind === 'spreadFlip' || kind === 'spreadFinale') && tier % 10 >= (prefs.soundTheme === 'hearthstone' ? 2 : 3)) ||
      (kind === 'spreadCharge' && prefs.soundTheme === 'hearthstone' && tier >= 3) ||
      kind === 'giftOpen' ||
      kind === 'levelUp' ||
      kind === 'levelParty' ||
      (kind === 'trophyUnlock' && tier >= 2) ||
      kind === 'chestFinale'
    ) {
      const effectiveTier = kind === 'spreadFlip' ? tier % 10 : tier;
      bgmHooks?.onDuck(effectiveTier >= 4 ? 0.22 : effectiveTier >= 3 ? 0.3 : 0.4, effectiveTier >= 4 ? 2.9 : 1.6);
    }
    playSoundEffect(kind, tier);
  } catch (e) {
    console.warn('Sound effect interrupted', e);
  } finally {
    trackedSound = previous;
    currentPan = prevPan;
    currentIntensity = prevIntensity;
  }
}
function playSoundEffect(kind,tier=0){
  if(!audio())return;
  try{
    if (
      prefs.soundTheme === 'hearthstone' &&
      playHearthstoneSfx(
        {
          ctx: AC,
          master,
          verbIn,
          noiseBuf,
          currentIntensity,
          connectOut,
          route,
          shape,
          bell,
          pad,
          hiss,
          thump,
          tone,
          pluck,
          trackSoundEnd,
        },
        kind,
        tier,
      )
    ) {
      return;
    }
    const t=AC.currentTime+.015,arp=(notes,step,volume,decay)=>notes.forEach((n,i)=>bell(NOTE[n],t+i*step,decay,volume*(1-i*.04)));
    if(kind==='tick'){bell(humanize(1568,.03),t,.07,.05,.2);hiss(t,.03,.03,{type:'highpass',f0:humanize(5000,.06)});}
    else if(kind==='fav'){bell(NOTE.D6,t,.3,.07);bell(NOTE.A6,t+.09,.45,.07);}
    else if(kind==='claim'){ // a pack lands in your hands: a soft thud, a paper swish, three bright rising bells
      thump(t,humanize(170,.03),70,.22,.42);hiss(t,.2,.09,{f0:humanize(900,.06),f1:humanize(5200,.05),q:.8});
      bell(NOTE.A5,t+.05,.28,.11);bell(NOTE.D6,t+.14,.34,.11);bell(NOTE.Fs6,t+.23,.7,.12);bell(NOTE.A6,t+.25,.9,.06);
    }
    else if(kind==='chestOpen'){ // brass latch click + wooden lid pop + warm golden shimmer
      hiss(t,.045,.085,{type:'bandpass',f0:3600,f1:5800,q:3.0,attack:.003,wet:.2});
      bell(NOTE.A6,t,.14,.05,.28);
      thump(t+.016,220,90,.11,.28);
      hiss(t+.014,.14,.07,{f0:780,f1:3200,q:1.1,wet:.24});
      bell(NOTE.D6,t+.038,.28,.065,.48);
      bell(NOTE.Fs6,t+.086,.38,.068,.55);
    }
    else if(kind==='chestPop'){ // ascending pentatonic combo fountain for stacked level chests & bulk claims
      const freq=chestComboFrequency(tier);
      const rank=Math.max(0,currentIntensity);
      thump(t,Math.min(340,175+Math.min(tier,14)*10),82,.085,.17);
      hiss(t,.09,.052,{f0:humanize(1100+Math.min(tier,10)*130,.04),f1:humanize(3600+Math.min(tier,10)*170,.04),q:1.1,wet:.22});
      tone('triangle',humanize(freq,.004),freq*1.005,t+.008,.15,.062,.28,.004);
      bell(humanize(freq,.003),t+.012,.26,.056+Math.min(rank,3)*.01,.44);
      if(rank>=2)bell(freq*1.5,t+.034,.36,.034,.62);
    }
    else if(kind==='chestLand'){ // crisp tray-slot landing with tier-tinted confirmation chime
      const rank=Math.min(3,Math.max(0,tier));
      thump(t,humanize(195,.04),76,.09,.19);
      hiss(t,.085,.052,{f0:humanize(1650,.06),f1:humanize(640,.06),q:.9,wet:.18});
      const landNote=[NOTE.A5,NOTE.D6,NOTE.Fs6,NOTE.A6][rank];
      bell(humanize(landNote,.004),t+.014,.2,.038+rank*.008,.36);
    }
    else if(kind==='packCatch'){ // crisp pocket-catch chime rising along D-major pentatonic as claimed packs land in Open
      const freq=chestComboFrequency(tier);
      const isFinale=currentIntensity>=4;
      const rank=Math.min(3,Math.max(0,isFinale?currentIntensity-4:currentIntensity));
      thump(t,humanize(235,.04),108,.065,.13);
      hiss(t,.058,.036,{type:'bandpass',f0:humanize(2100,.05),f1:humanize(3900,.05),q:1.35,wet:.16});
      tone('triangle',humanize(freq,.004),freq*1.004,t+.006,.12,.042,.24,.004);
      bell(humanize(freq,.003),t+.009,.24,.048+rank*.008,.4);
      if(rank>=2)bell(freq*1.5,t+.028,.34,.026,.56);
      if(isFinale){
        bell(NOTE.D6,t+.042,.48,.028,.62);
        bell(NOTE.A6,t+.078,.62,.028,.7);
      }
    }
    else if(kind==='chestFinale'){ // warm resolving chord when the final chest pack settles
      if(tier<=1){
        for(const n of ['D6','Fs6','A6'])bell(NOTE[n],t,.68,.038,.6);
      }else if(tier===2){
        arp(['D6','Fs6','A6','D7'],.036,.046,.92);
        hiss(t,.35,.032,{type:'highpass',f0:4400,f1:8600,attack:.04,wet:.55});
      }else{
        pad([NOTE.D4,NOTE.A4,NOTE.Fs5],t,1.1,.032);
        arp(['D6','Fs6','A6','D7'],.042,.056,1.15);
        hiss(t,.48,.04,{type:'highpass',f0:4800,f1:9400,attack:.05,wet:.65});
      }
    }
    else if(kind==='trophyUnlock'){ // graded metallic cup chime + ascending milestone fanfare (0..4)
      const prof=trophyStageProfile(tier);
      thump(t,180,68,.18,.22+Math.min(tier,4)*.035);
      bell(NOTE.A6,t,.18,.034,.48);
      if(prof.padNotes)pad(prof.padNotes.map((n)=>NOTE[n]),t+.03,prof.decay+.55,.034);
      arp(prof.notes,prof.step,prof.baseVolume,prof.decay);
      if(prof.sparkle){
        const tail=t+prof.notes.length*prof.step;
        hiss(t+.04,.38+tier*.1,.038,{type:'highpass',f0:4200,f1:9200,attack:.05,wet:.6});
        bell(NOTE.A6,tail,.7,.036,.75);
        if(tier>=3)bell(NOTE.D7,tail+.06,.95,.038,.82);
      }
    }
    else if(kind==='contemporaryEncounter'){ // poetic twin-harmonic resonance when era peers overlap
      bell(NOTE.A5,t,.95,.04,.75);
      bell(NOTE.E6,t+.075,1.15,.036,.82);
      if(tier>=2)bell(NOTE.Fs6,t+.16,.9,.024,.85);
      hiss(t+.03,.34,.02,{type:'bandpass',f0:2400,f1:4200,q:1.8,attack:.11,wet:.65});
    }
    else if(kind==='timeJump'){ // velvety era-hop swoosh between contemporary figures (tier >= 0 forward, < 0 back)
      const forward=tier>=0;
      hiss(t,forward?.19:.16,forward?.062:.052,{type:'bandpass',f0:forward?620:2300,f1:forward?2600:680,q:1.2,attack:.02,wet:.42});
      tone('sine',forward?NOTE.D6:NOTE.A6,forward?NOTE.A6:NOTE.D6,t+.016,forward?.15:.13,forward?.036:.03,.52,.018);
      bell(forward?NOTE.A6:NOTE.D6,t+.08,forward?.36:.28,forward?.034:.028,.62);
    }
    else if(kind==='eraCue'){ // subtle cultural/historical acoustic signature anchored in D
      const culture=CULTURE_SOUND_KEYS[clamp(Math.floor(tier),0,CULTURE_SOUND_KEYS.length-1)];
      if(culture==='prehistoric'){
        // Earthy wooden pulse + breathy bone-flute / clay ocarina fifth
        thump(t,185,112,.065,.12);
        tone('sine',NOTE.D5*.982,NOTE.D5,t+.02,.46,.042,.62,.08);
        tone('sine',NOTE.A5*.99,NOTE.A5,t+.16,.44,.028,.68,.09);
        hiss(t+.03,.38,.018,{type:'bandpass',f0:1174,f1:1420,q:4.5,attack:.09,wet:.55});
      }else if(culture==='egypt_mideast'){
        // Authentic D Hijaz (Phrygian Dominant) oud/harp flourish: D5 - Eb5 - F#5 - G5 - A5
        const hijaz=[587.33,622.25,739.99,783.99,880.0];
        const offsets=[0,.052,.108,.175,.24];
        hijaz.forEach((f,i)=>pluck(f,t+offsets[i],i===4?.62:.28,.042*(1-i*.04),{type:'sawtooth',brightness:2.6,wet:.55,q:1.8}));
        bell(NOTE.A5,t+.24,.65,.024,.72);
      }else if(culture==='east_asia'){
        // Guzheng pentatonic pluck with graceful upward pitch-bend + bronze bianzhong overtone
        pluck(NOTE.A5,t,.32,.044,{type:'triangle',brightness:4.2,wet:.52});
        pluck(NOTE.B5,t+.068,.32,.042,{type:'triangle',brightness:4.2,wet:.52});
        pluck(NOTE.D6,t+.14,.56,.048,{type:'triangle',brightness:4.4,slideTo:NOTE.E6,wet:.6});
        bell(NOTE.Fs6,t+.24,.75,.026,.72);
      }else if(culture==='south_asia'){
        // Sitar sympathetic drone + meend upward slide into C#6
        tone('sawtooth',NOTE.D4,NOTE.D4,t,.52,.018,.5,.05);
        pluck(NOTE.Fs5,t+.02,.34,.04,{type:'sawtooth',brightness:3.8,slideTo:NOTE.A5,wet:.58,q:2.8});
        pluck(NOTE.A5,t+.15,.44,.042,{type:'sawtooth',brightness:4.0,slideTo:NOTE.Cs6,wet:.62,q:2.5});
        bell(NOTE.A6,t+.24,.62,.022,.78);
      }else if(culture==='europe_classic'){
        // Crisp lute / harpsichord broken triad flourish
        [NOTE.D5,NOTE.Fs5,NOTE.A5,NOTE.D6].forEach((f,i)=>
          pluck(f,t+i*.058,i===3?.55:.26,.04,{type:'sawtooth',brightness:4.5,wet:.48,q:1.1}),
        );
      }else if(culture==='africa_americas'){
        // Warm hollow kalimba / wooden marimba thumb-piano motif
        [NOTE.D5,NOTE.A5,NOTE.Fs5,NOTE.D6].forEach((f,i)=>{
          pluck(f,t+i*.065,.28,.052,{type:'triangle',brightness:2.1,wet:.38,q:1.6});
          bell(f*2,t+i*.065,.14,.014,.3);
        });
      }else{
        // Modern: delicate vintage typewriter/telegraph double-click + warm Rhodes Dmaj9 bloom
        hiss(t,.02,.038,{type:'highpass',f0:3600,q:1.8,attack:.002,wet:.15});
        hiss(t+.055,.02,.032,{type:'highpass',f0:4200,q:1.8,attack:.002,wet:.15});
        for(const n of ['D5','Fs5','A5','Cs6']){
          tone('sine',NOTE[n],NOTE[n],t+.07,.62,.024,.65,.02);
        }
        bell(NOTE.E6,t+.11,.55,.022,.72);
      }
    }
    else if(kind==='packSelect'){ // tactile material-graded sound when switching packs in tray (0..3)
      const rank=clamp(Math.floor(tier),0,3);
      if(rank===0){
        // Matte paper-foil pouch shuffle
        hiss(t,.11,.068,{type:'bandpass',f0:humanize(950,.06),f1:humanize(2300,.06),q:.9,attack:.012,wet:.18});
        thump(t+.015,humanize(205,.04),105,.06,.11);
      }else if(rank===1){
        // Crisp metallic sapphire foil snap
        hiss(t,.13,.08,{type:'bandpass',f0:humanize(1500,.05),f1:humanize(4200,.05),q:1.2,attack:.008,wet:.28});
        thump(t+.01,235,96,.07,.13);
        bell(humanize(NOTE.D6,.004),t+.025,.24,.036,.42);
      }else if(rank===2){
        // Resonant amethyst metallic foil + twin overtone
        hiss(t,.15,.085,{type:'highpass',f0:humanize(2000,.05),f1:humanize(5600,.05),attack:.008,wet:.35});
        thump(t+.01,190,74,.1,.17);
        bell(NOTE.Fs6,t+.022,.3,.038,.52);
        bell(NOTE.A6,t+.068,.36,.032,.58);
      }else{
        // Weighty gold embossed box latch + warm golden gleam
        thump(t,215,72,.13,.24);
        hiss(t,.055,.08,{type:'bandpass',f0:2800,f1:5600,q:2.4,attack:.004,wet:.28});
        arp(['D6','Fs6','A6'],.036,.042,.48);
      }
    }
    else if(kind==='packRelease'){ // elastic bounce-back when releasing a partially torn seal
      thump(t,125,190,.095,.14);
      hiss(t+.01,.085,.048,{type:'bandpass',f0:2200,f1:900,q:1.0,attack:.008,wet:.18});
    }
    else if(kind==='softDeny'){ // gentle wooden toy double-knock for empty/locked actions
      tone('triangle',255,220,t,.065,.065,.12,.004);
      tone('triangle',195,168,t+.075,.075,.06,.12,.004);
    }
    else if(kind==='pityPulse'){ // subtle heartbeat anticipation when 1-2 pulls from guaranteed SR+/SSR+
      const high=tier>=3;
      thump(t,high?92:102,46,.14,high?.22:.16);
      thump(t+.13,high?100:110,48,.16,high?.26:.18);
      bell(high?NOTE.D7:NOTE.A6,t+.05,.55,high?.028:.02,.78);
      if(high)hiss(t+.04,.32,.024,{type:'highpass',f0:4200,f1:8400,attack:.08,wet:.65});
    }
    else if(kind==='supplyReady'){ // crisp, friendly collector-shop chime when cooldown supply becomes claimable
      bell(NOTE.A5,t,.42,.06,.55);
      bell(NOTE.D6,t+.11,.55,.065,.62);
      bell(NOTE.Fs6,t+.22,.72,.055,.68);
    }
    else if(kind==='shutter'){ // crisp vintage mechanical camera shutter + micro film advance
      hiss(t,.028,.11,{type:'bandpass',f0:2600,f1:5200,q:1.4,attack:.002,wet:.15});
      thump(t,280,95,.034,.17);
      hiss(t+.042,.034,.095,{type:'bandpass',f0:3400,f1:6200,q:1.6,attack:.002,wet:.18});
      thump(t+.042,230,85,.03,.13);
      hiss(t+.085,.09,.036,{type:'bandpass',f0:1300,f1:2100,q:2.2,attack:.01,wet:.15});
    }
    else if(kind==='speedToggle'){ // snappy upward electric zip for Fast Mode ON, calm downward glide for OFF
      if(tier>=1){
        tone('triangle',NOTE.D5,NOTE.D6,t,.11,.065,.26,.005);
        hiss(t+.01,.075,.048,{type:'highpass',f0:3800,f1:8800,attack:.006,wet:.3});
        bell(NOTE.A6,t+.052,.24,.046,.42);
      }else{
        tone('triangle',NOTE.A5,NOTE.D5,t,.13,.055,.25,.008);
        bell(NOTE.D5,t+.04,.26,.038,.36);
      }
    }
    else if(kind==='cell'){const step=[0,2,4,7,9,12,14,16,19,21][tier%10];const f=humanize(880*Math.pow(2,step/12),.003);bell(f,t,.22,.032);bell(f*2,t,.12,.01);}
    else if(kind==='levelParty'){ // the level-up window: a little triumphant tune over two chords, with sparkles
      thump(t,140,50,.4,.4);thump(t+.98,150,46,.6,.5);
      pad([NOTE.D4,NOTE.A4,NOTE.Fs5],t,1,.045);pad([NOTE.A3,NOTE.E4,NOTE.Cs5],t+.5,.5,.04);pad([NOTE.D4,NOTE.A4,NOTE.D5,NOTE.Fs5],t+.98,1.8,.055);
      [['A5',0,.22],['A5',.13,.22],['D6',.26,.5],['Fs6',.52,.24],['E6',.65,.24],['Fs6',.78,.3],['A6',.98,1.5],['D7',1.1,1.6]].forEach(([n,at,len],i)=>bell(NOTE[n],t+at,len,i>=6?.1:.085));
      hiss(t+.7,.4,.05,{type:'highpass',f0:2500,f1:9000,attack:.25});
      for(let i=0;i<12;i++)bell(NOTE[['A6','D7','Fs6','E6'][i%4]]*(i%3?1:2),t+1.05+i*.06+Math.random()*.03,.5,.02);
    }
    else if(kind==='levelUp'){ // a bright rising fanfare: a thump, a swell, and bells climbing an octave and a half
      thump(t,150,48,.5,.5);hiss(t,.5,.05,{type:'highpass',f0:1800,f1:9000,attack:.3});
      pad([NOTE.D4,NOTE.A4,NOTE.D5,NOTE.Fs5],t,1.5,.05);
      ['D5','Fs5','A5','D6','Fs6','A6','D7'].forEach((n,i)=>bell(NOTE[n],t+i*.07,i===6?1.3:.45,.085-i*.004));
      bell(NOTE.D6,t+.62,1.4,.07);bell(NOTE.A6,t+.62,1.4,.06);
    }
    else if(kind==='unfav')bell(NOTE.A5,t,.16,.04,.3);
    else if(kind==='sheet'){hiss(t,.14,.05,{type:'lowpass',f0:900,f1:300});bell(NOTE.A5,t,.22,.03);}
    else if(kind==='nav')hiss(t,.13,.04,{f0:humanize(700,.05),f1:humanize(1700,.05),q:.7});
    else if(kind==='tear'){
      hiss(t,.72,.2,{f0:1100,f1:3600,q:1.1,attack:.05});
      for(let i=0;i<24;i++)hiss(t+Math.pow(i/24,.85)*.7,.035,.1+Math.random()*.12,{f0:2500+Math.random()*4000,q:3});
      thump(t,160,90,.12,.08);
    }else if(kind==='burst'){
      thump(t,120,36,.55,.5);
      hiss(t,.5,.2,{type:'highpass',f0:400,f1:7000,attack:.03,wet:.4});
      hiss(t,.26,.18,{type:'lowpass',f0:3000,f1:200});
      for(let i=0;i<4+tier*3;i++)bell(2200+Math.random()*3200,t+.04+Math.random()*.4,.4,.018);
    }else if(kind==='flip'){
      hiss(t,.22,.08,{f0:humanize(500,.06),f1:humanize(2200,.06),q:.8,attack:.07});hiss(t+.34,.22,.06,{f0:humanize(2400,.06),f1:humanize(600,.06),q:.8,attack:.04});
    }else if(kind==='pop'){
      hiss(t,.09,.14,{type:'lowpass',f0:5200,f1:700});thump(t,220,90,.09,.14);
    }else if(kind==='rise'){
      hiss(t,.6,.1,{f0:500,f1:5200,q:1.2,attack:.4,wet:.3});
      ['D5','Fs5','A5','D6'].forEach((n,i)=>bell(NOTE[n],t+i*.11,.5,.045));
    }else if(kind==='charge'){
      tone('sawtooth',82,660,t,.72,.11,.3,.5);tone('sine',164,1320,t,.72,.07,.4,.55);
      hiss(t,.72,.14,{type:'highpass',f0:900,f1:8000,attack:.6,wet:.4});
      for(let i=0;i<9;i++)bell(700+i*190,t+.08+i*.07,.2,.02+.004*i);
    }else if(kind==='impact'){
      thump(t,150,30,tier>=4?1.4:1,tier>=4?.75:.6);
      hiss(t,.4,.28,{type:'lowpass',f0:7000,f1:160,wet:.5});hiss(t,.7,.1,{type:'highpass',f0:3000,f1:9000,attack:.02,wet:.7});
      for(const n of ['D3','A3','D4'])bell(NOTE[n],t,1.6,.07,.7);
    }else if(kind==='bloop'){
      const f=[392,466,523,587,698][Math.floor(Math.random()*5)]*(1+tier*.05);
      tone('sine',f,f*1.9,t,.16,.055,.4,.01);
    }else if(kind==='swell'){
      hiss(t,1.4,.07+tier*.01,{type:'bandpass',f0:280,f1:1900,q:.6,attack:1,wet:.7});
      pad([NOTE.D3,NOTE.A3,NOTE.D4,NOTE.Fs4],t,1.8,.028);
    }else if(kind==='urIntro'){
      hiss(t,.42,.22,{type:'highpass',f0:1500,f1:9000,attack:.38,wet:.5});
      tone('sine',110,440,t,.4,.06,.4,.3);
      thump(t+.36,120,40,1.4,.32);
      hiss(t+.36,1.2,.1,{type:'bandpass',f0:400,f1:2200,q:.6,attack:.5,wet:.7});
      pad([NOTE.D2,NOTE.A2,NOTE.D3,NOTE.A3,NOTE.D4,NOTE.Fs4,NOTE.A4],t+.36,2.4,.05);
      for(const n of ['D5','Fs5','A5','D6','Fs6'])bell(NOTE[n],t+.36,2.4,.05,.9);
      const run=['D5','E5','Fs5','A5','Cs6','D6','E6','Fs6','A6','D7'];
      run.forEach((n,i)=>bell(NOTE[n],t+.62+i*.052,.5,.04));
      run.slice().reverse().forEach((n,i)=>bell(NOTE[n],t+1.24+i*.052,.5,.035));
      hiss(t+1.5,.6,.16,{type:'highpass',f0:1200,f1:9500,attack:.52,wet:.5});
    }else if(kind==='roll'){ // timpani roll that swells into a hit
      for(let i=0;i<22;i++){const k=i/21;thump(t+Math.pow(k,.8)*1.5,95+k*30,48,.16,.07+k*.2);}
      hiss(t,1.6,.08,{type:'bandpass',f0:300,f1:1600,q:.7,attack:1.4,wet:.4});
      tone('sine',55,110,t,1.6,.05,.3,1.2);
    }else if(kind==='urBuild'){ // waves rolling in, each one higher and closer than the last
      const waves=[0,.75,1.35,1.8],runs=[['D4','Fs4','A4','D5'],['Fs4','A4','D5','Fs5','A5'],['A4','D5','Fs5','A5','D6','Fs6'],['D5','Fs5','A5','D6','Fs6','A6','D7']];
      waves.forEach((w,k)=>{
        hiss(t+w,.9,.1+k*.05,{type:'bandpass',f0:300,f1:2600+k*1200,q:.6,attack:.5,wet:.7});
        thump(t+w+.45,90+k*10,40,.9,.35+k*.18);
        pad([NOTE.D2*(k>1?1:2),NOTE.A2,NOTE.D3,NOTE.Fs4].slice(0,2+k),t+w,1.4,.03+k*.012);
        runs[k].forEach((n,i)=>bell(NOTE[n],t+w+.05+i*(.07-k*.01),.9,.05+k*.008,.8));
      });
      hiss(t,2,.12,{type:'highpass',f0:800,f1:9000,attack:1.8,wet:.6});
      tone('sine',73.4,146.8,t,2,.07,.4,1.7);
    }else if(kind==='urDrop'){ // the crest: the whole chord at once, a waterfall of bells, then waves of runs under the reveal
      thump(t,90,30,1.8,1.5);thump(t+.02,60,28,1.6,.9);
      hiss(t,2.4,.26,{type:'lowpass',f0:9000,f1:300,wet:.7});hiss(t,1.8,.1,{type:'highpass',f0:5000,f1:9500,attack:.02,wet:.8});
      pad([NOTE.D2,NOTE.A2,NOTE.D3,NOTE.A3,NOTE.D4,NOTE.Fs4,NOTE.A4,NOTE.Cs5,NOTE.E5],t,6,.07);
      for(const n of ['D5','Fs5','A5','D6','Fs6','A6'])bell(NOTE[n],t,3.2,.06,.9);
      const fall=['D7','A6','Fs6','E6','D6','Cs6','A5','Fs5','E5','D5'];
      fall.forEach((n,i)=>bell(NOTE[n],t+.15+i*.06,1.2,.045,.9));
      const up=['D5','E5','Fs5','A5','Cs6','D6','E6','Fs6','A6','D7'];
      for(let wave=0;wave<4;wave++){const at=t+.9+wave*.95;
        hiss(at,.95,.07+wave*.015,{type:'bandpass',f0:400,f1:3600,q:.6,attack:.45,wet:.7});
        up.forEach((n,i)=>bell(NOTE[n],at+i*.045,.7,.034+wave*.004,.85));
        up.slice().reverse().forEach((n,i)=>bell(NOTE[n],at+.5+i*.04,.6,.026,.85));
        thump(at+.42,100,42,.7,.35);
      }
      pad([NOTE.D3,NOTE.A3,NOTE.D4,NOTE.Fs4,NOTE.A4],t+2,3.6,.04);
    }else if(kind==='urShimmer'){ // the holographic skin breaking up
      for(let i=0;i<40;i++)bell(3000+Math.random()*5000,t+Math.random()*1.3,.25,.012,.9);
      hiss(t,1.3,.08,{type:'highpass',f0:4000,f1:9000,attack:.3,wet:.7});
    }else if(kind==='urLand'){
      thump(t,110,36,1.2,1);hiss(t,1.6,.14,{type:'highpass',f0:6000,f1:9500,attack:.01,wet:.8});
      for(const n of ['D5','Fs5','A5','D6','A6'])bell(NOTE[n],t,2.6,.045,.9);
      pad([NOTE.D3,NOTE.A3,NOTE.D4,NOTE.Fs4,NOTE.A4,NOTE.Cs5],t,3.2,.045);
    }else if(kind==='spreadDeal'){
      // Rhythmic cardstock deal swoosh + soft rising pentatonic wooden tap (tier = card slot index)
      const deg=[NOTE.D5,NOTE.E5,NOTE.Fs5,NOTE.A5,NOTE.B5,NOTE.D6,NOTE.E6,NOTE.Fs6,NOTE.A6,NOTE.D7][tier%10];
      hiss(t,.085,.075,{type:'bandpass',f0:humanize(1100+tier*110,.04),f1:humanize(3200+tier*160,.04),q:1.2,attack:.006,wet:.15});
      tone('triangle',humanize(deg*.5,.004),deg*.52,t,.07,.045,.18,.004);
    }else if(kind==='spreadTease'){
      // Subtle shimmer telegraphing an SR/SSR/UR waiting face-down in the spread
      if(tier===2){
        bell(NOTE.Fs6,t,.45,.045,.65);bell(NOTE.A6,t+.08,.55,.04,.7);
        hiss(t,.24,.035,{type:'highpass',f0:4200,f1:8000,attack:.06,wet:.4});
      }else if(tier===3){
        pad([NOTE.D4,NOTE.A4,NOTE.Fs5],t,.9,.035);
        arp(['A5','Cs6','E6','A6'],.06,.055,.85);
        hiss(t,.45,.05,{type:'highpass',f0:3400,f1:8500,attack:.12,wet:.55});
      }else if(tier>=4){
        pad([NOTE.D3,NOTE.A3,NOTE.D4,NOTE.Fs4,NOTE.A4],t,1.2,.042);
        arp(['D5','Fs5','A5','D6','Fs6','A6','D7'],.048,.055,1.0);
        hiss(t,.6,.06,{type:'highpass',f0:3000,f1:9500,attack:.16,wet:.65});
      }
    }else if(kind==='spreadCharge'){
      // Pre-flip anticipation swell right before an SR / SSR / UR flips
      if(tier===2){
        tone('triangle',320,760,t,.2,.055,.35,.12);
        hiss(t,.2,.06,{type:'bandpass',f0:1400,f1:5200,q:1.3,attack:.12,wet:.35});
        bell(NOTE.A5,t+.06,.24,.04,.55);
      }else if(tier===3){
        tone('sawtooth',130,520,t,.42,.075,.32,.3);
        tone('sine',260,1040,t,.42,.055,.4,.32);
        hiss(t,.42,.1,{type:'highpass',f0:1200,f1:7800,attack:.32,wet:.45});
        for(let i=0;i<5;i++)thump(t+i*.078,100+i*14,52,.09,.1+i*.05);
        for(let i=0;i<5;i++)bell(NOTE[['D5','Fs5','A5','Cs6','E6'][i]],t+i*.075,.25,.035+i*.006,.5);
      }else if(tier>=4){
        tone('sawtooth',98,660,t,.68,.09,.38,.52);
        tone('sine',196,1320,t,.68,.065,.45,.55);
        pad([NOTE.D3,NOTE.A3,NOTE.D4,NOTE.Fs4],t,.78,.045);
        hiss(t,.68,.13,{type:'highpass',f0:1000,f1:9200,attack:.52,wet:.6});
        for(let i=0;i<7;i++)thump(t+i*.09,90+i*12,44,.11,.12+i*.05);
        arp(['D5','E5','Fs5','A5','Cs6','D6','Fs6','A6'],.072,.048,.45);
      }
    }else if(kind==='spreadFlip'){
      // Distinct per-card flip & landing voice: tier encoded as (rarityTier) or (rarityTier + slot*10)
      const rTier=tier%10,slot=Math.floor(tier/10);
      if(rTier===0){
        // N: crisp cardstock snap + warm melodic wooden chime (rotates softly across slots)
        const pitch=[NOTE.D5,NOTE.E5,NOTE.Fs5,NOTE.A5,NOTE.B5][slot%5];
        hiss(t,.1,.075,{type:'bandpass',f0:900,f1:2600,q:1.0,attack:.012,wet:.12});
        thump(t+.03,240,120,.055,.09);
        tone('triangle',pitch,pitch*1.004,t+.035,.18,.065,.22,.004);
        bell(pitch*2,t+.04,.22,.024,.3);
      }else if(rTier===1){
        // R: bright icy flip + crisp sapphire crystal arpeggio
        hiss(t,.15,.095,{type:'bandpass',f0:1300,f1:4200,q:.9,attack:.018,wet:.28});
        thump(t+.03,210,85,.12,.18);
        arp(['D5','Fs5','A5','D6'],.052,.085,.78);
        bell(NOTE.Fs6,t+.2,.55,.038,.55);
      }else if(rTier===2){
        // SR: punchy bass pop + violet shimmer pad + harp arpeggio + twin crystal bloops
        hiss(t,.24,.12,{type:'highpass',f0:1800,f1:6800,attack:.02,wet:.45});
        thump(t+.02,155,48,.34,.36);
        pad([NOTE.D3,NOTE.A3,NOTE.D4,NOTE.Fs4],t+.02,1.6,.042);
        arp(['D5','Fs5','A5','D6','Fs6','A6'],.048,.09,1.15);
        tone('sine',587,1174,t+.3,.14,.05,.45,.01);
        tone('sine',740,1480,t+.44,.15,.045,.45,.01);
      }else if(rTier===3){
        // SSR: golden thunder impact + majestic brass/bell fanfare + star sparkle cascade
        thump(t,150,34,.75,.58);
        hiss(t,.34,.2,{type:'lowpass',f0:6200,f1:220,wet:.45});
        hiss(t+.04,.9,.08,{type:'highpass',f0:3800,f1:9200,attack:.04,wet:.65});
        pad([NOTE.D3,NOTE.A3,NOTE.D4,NOTE.Fs4,NOTE.A4],t,2.6,.05);
        arp(['D5','Fs5','A5','Cs6','E6','A6','D7'],.046,.092,1.5);
        for(const n of ['D6','Fs6','A6'])bell(NOTE[n],t+.32,1.9,.055,.85);
        for(let i=0;i<7;i++)bell(NOTE[['A5','Cs6','E6','Fs6','A6','D7'][i%6]],t+.48+i*.095,.55,.026,.85);
      }else{
        // UR: prismatic full-chord drop + waterfall harp cascade + shimmer rain
        thump(t,110,30,1.2,.82);thump(t+.02,72,28,1.0,.55);
        hiss(t,.5,.22,{type:'lowpass',f0:8400,f1:280,wet:.6});
        hiss(t+.03,1.5,.1,{type:'highpass',f0:4500,f1:9600,attack:.03,wet:.8});
        pad([NOTE.D2,NOTE.A2,NOTE.D3,NOTE.A3,NOTE.D4,NOTE.Fs4,NOTE.A4,NOTE.Cs5,NOTE.E5],t,3.4,.06);
        for(const n of ['D5','Fs5','A5','D6','Fs6','A6'])bell(NOTE[n],t+.02,2.4,.052,.9);
        const run=['D5','E5','Fs5','A5','Cs6','D6','Fs6','A6','D7'];
        run.forEach((n,i)=>bell(NOTE[n],t+.14+i*.042,1.0,.048,.85));
        run.slice().reverse().forEach((n,i)=>bell(NOTE[n],t+.56+i*.045,.8,.032,.85));
      }
    }else if(kind==='giftArrive'){
      // Warm postal bell chime when a friend sends a card gift
      bell(NOTE.A5,t,.38,.055,.55);
      bell(NOTE.D6,t+.09,.48,.062,.68);
      bell(NOTE.Fs6,t+.18,.65,.048,.75);
    }else if(kind==='giftOpen'){
      // Wax seal break + archival letter unseal + rarity-scaled ascending fanfare
      const gTier=clamp(tier??0,0,4);
      hiss(t,.22,.11,{type:'bandpass',f0:1400,f1:4800,q:1.1,attack:.015,wet:.35});
      thump(t+.02,240,78,.16,.24);
      if(gTier===0){
        arp(['D5','Fs5','A5','D6'],.055,.07,.75);
      }else if(gTier===1){
        arp(['D5','Fs5','A5','D6','Fs6'],.052,.078,.95);
        bell(NOTE.A6,t+.28,.65,.042,.65);
      }else if(gTier===2){
        pad([NOTE.D3,NOTE.A3,NOTE.D4,NOTE.Fs4],t+.02,1.5,.04);
        arp(['D5','Fs5','A5','D6','Fs6','A6'],.048,.085,1.2);
        bell(NOTE.D7,t+.36,.9,.036,.75);
      }else if(gTier===3){
        thump(t+.03,140,36,.5,.42);
        pad([NOTE.D3,NOTE.A3,NOTE.D4,NOTE.Fs4,NOTE.A4],t,2.2,.048);
        arp(['D5','Fs5','A5','Cs6','E6','A6','D7'],.045,.09,1.45);
        for(const n of ['D6','Fs6','A6'])bell(NOTE[n],t+.32,1.5,.05,.82);
      }else{
        thump(t+.02,108,30,.9,.65);
        hiss(t+.05,1.1,.085,{type:'highpass',f0:4200,f1:9400,attack:.03,wet:.75});
        pad([NOTE.D2,NOTE.A2,NOTE.D3,NOTE.A3,NOTE.D4,NOTE.Fs4,NOTE.A4,NOTE.Cs5,NOTE.E5],t,2.8,.055);
        arp(['D5','E5','Fs5','A5','Cs6','D6','Fs6','A6','D7'],.04,.095,1.65);
        for(const n of ['D6','Fs6','A6','D7'])bell(NOTE[n],t+.38,1.9,.05,.88);
      }
    }else if(kind==='famousCue'){
      // Regal golden-harp flourish when a famous historical figure appears
      arp(['E6','A6','Cs7'],.062,.048,.85);
    }else if(kind==='spreadFinale'){
      // Celebratory resolution chord once all cards in a multi-card pack finish revealing
      if(tier===2){
        for(const n of ['A5','D6','Fs6'])bell(NOTE[n],t,.9,.042,.65);
      }else if(tier===3){
        for(const n of ['D6','Fs6','A6','D7'])bell(NOTE[n],t,1.35,.05,.8);
        hiss(t,.45,.04,{type:'highpass',f0:4800,f1:9200,attack:.05,wet:.6});
      }else if(tier>=4){
        pad([NOTE.D4,NOTE.A4,NOTE.Fs5,NOTE.A5],t,1.6,.04);
        for(const n of ['D6','Fs6','A6','Cs7','D7'])bell(NOTE[n],t,1.7,.05,.88);
        hiss(t,.65,.05,{type:'highpass',f0:5000,f1:9600,attack:.05,wet:.7});
      }
    }else if(kind==='reveal'){
      if(tier===0){bell(NOTE.A5,t,.32,.05,.25);hiss(t,.05,.03,{type:'highpass',f0:4000});}
      else if(tier===1){arp(['D5','Fs5','A5','D6'],.085,.08,1.1);}
      else if(tier===2){
        thump(t,110,45,.5,.3);pad([NOTE.D3,NOTE.A3,NOTE.D4,NOTE.Fs4],t,2.6,.04);arp(['D5','Fs5','A5','D6','Fs6','A6'],.07,.085,1.5);
        for(const n of ['D6','Fs6'])bell(NOTE[n],t+.5,1.8,.04,.8);
      }else{
        const grand=tier===4;
        pad(grand?[NOTE.D2,NOTE.D3,NOTE.A3,NOTE.D4,NOTE.E4,NOTE.Fs4,NOTE.A4,NOTE.Cs5]:[NOTE.D3,NOTE.A3,NOTE.D4,NOTE.Fs4,NOTE.A4],t,grand?5.2:3.6,.045);
        arp(grand?['D5','E5','Fs5','A5','Cs6','D6','Fs6','A6','D7']:['D5','Fs5','A5','Cs6','E6','A6'],grand?.058:.068,.08,1.7);
        const chordAt=t+(grand?.6:.48);
        for(const n of ['D6','Fs6','A6'])bell(NOTE[n],chordAt,2.4,.055,.85);
        if(grand)for(const n of ['E6','A6','D7'])bell(NOTE[n],chordAt+.55,2.6,.045,.9);
        hiss(t+.1,grand?3:1.8,.035,{type:'highpass',f0:6000,f1:9000,attack:.4,wet:.6});
        const high=['A5','Cs6','D6','E6','Fs6','A6','D7'];
        for(let i=0;i<(grand?26:9);i++)bell(NOTE[high[Math.floor(Math.random()*high.length)]]*(Math.random()<.3?2:1),t+.8+Math.random()*(grand?3.4:1.8),.7,.022,.9);
      }
    }
  }catch{}
}
export function suspendAudio(): void {
  if (AC && !prefs.music) AC.suspend().catch(() => {});
}
export function suspendAudioIfIdle(): void {
  if (AC && !save.sound && !prefs.music) AC.suspend().catch(() => {});
}
export function tearStart(){
  if(!audio()||tearNodes)return;
  try{
    const src=AC.createBufferSource(),filter=AC.createBiquadFilter(),gain=AC.createGain();
    src.buffer=noiseBuf;src.loop=true;filter.type='bandpass';filter.frequency.value=1800;filter.Q.value=1.2;gain.gain.value=0;
    src.connect(filter);filter.connect(gain);gain.connect(master);src.start();
    let humOsc: OscillatorNode | null = null;
    let humGain: GainNode | null = null;
    if(prefs.soundTheme==='hearthstone'){
      const osc=AC.createOscillator() as OscillatorNode;
      const humFilter=AC.createBiquadFilter() as BiquadFilterNode;
      const hg=AC.createGain() as GainNode;
      osc.type='sawtooth';
      osc.frequency.value=146.83;
      humFilter.type='lowpass';
      humFilter.frequency.value=480;
      hg.gain.value=0;
      osc.connect(humFilter);humFilter.connect(hg);hg.connect(master);
      osc.start();
      humOsc=osc;
      humGain=hg;
    }
    tearNodes={src,filter,gain,humOsc,humGain};
  }catch{}
}
export function tearDrive(speed,p){
  if(!tearNodes)return;
  try{
    const t=AC.currentTime,{gain,filter,humOsc,humGain}=tearNodes;
    gain.gain.cancelScheduledValues(t);
    gain.gain.setTargetAtTime(Math.min(.32,speed*7),t,.015);
    gain.gain.setTargetAtTime(0,t+.07,.05);
    filter.frequency.setTargetAtTime(1500+p*2600,t,.03);
    if(humOsc&&humGain){
      humOsc.frequency.setTargetAtTime(146.83*(1+p*0.75),t,.03);
      humGain.gain.cancelScheduledValues(t);
      humGain.gain.setTargetAtTime(Math.min(.065,0.015+p*0.055),t,.025);
      humGain.gain.setTargetAtTime(0,t+.1,.06);
    }
    if(speed>.004&&Math.random()<.55)hiss(t,.03,.07+Math.random()*.08,{f0:2800+Math.random()*3600,q:3});
  }catch{}
}
export function tearStop(){
  if(!tearNodes)return;
  const {src,gain,humOsc,humGain}=tearNodes;tearNodes=null;
  try{
    gain.gain.cancelScheduledValues(AC.currentTime);
    gain.gain.setTargetAtTime(0,AC.currentTime,.04);
    src.stop(AC.currentTime+.3);
    if(humGain&&humOsc){
      humGain.gain.cancelScheduledValues(AC.currentTime);
      humGain.gain.setTargetAtTime(0,AC.currentTime,.04);
      humOsc.stop(AC.currentTime+.3);
    }
  }catch{}
}

/* Recover Web Audio after a tab/app switch, phone lock, or audio interruption. */
function onAudioForeground(){
  if(!document.hidden&&anyAudioEnabled()){
    resumeAudioContext();
    if(prefs.music)bgmHooks?.onWake();
  }
}
function onAudioGesture(event){
  if(!event.isTrusted||!anyAudioEnabled()||document.hidden)return;
  if(audioRebuildAfterReturn){
    audioRebuildAfterReturn=false;
    if(AC)resetAudioContext();
  }
  ensureAudioContext();
  if(prefs.music)bgmHooks?.onWake();
}
document.addEventListener('visibilitychange',()=>{
  if(document.hidden){
    if(iosAudio&&AC)audioRebuildAfterReturn=true;
    bgmHooks?.onHide();
    tearStop();
  }else onAudioForeground();
});
window.addEventListener('pagehide',()=>{if(iosAudio&&AC)audioRebuildAfterReturn=true;});
window.addEventListener('pageshow',onAudioForeground);
window.addEventListener('focus',onAudioForeground);
// Capture before the game's sound handlers. Touch-end is important for iOS user activation.
for(const event of ['pointerdown','touchend','keydown']){
  document.addEventListener(event,onAudioGesture,{capture:true,passive:true});
}

