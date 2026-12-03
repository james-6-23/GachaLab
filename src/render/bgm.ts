import {
  BGM_FREQ,
  BGM_STEP_SEC,
  BGM_TOTAL_STEPS,
  TAVERN_STEP_SEC,
  TAVERN_TOTAL_STEPS,
  bgmBarAtStep,
  bgmStepSwingOffset,
  tavernBgmBarAtStep,
  type BgmNoteName,
} from '@/core/bgmScore';
import { humanize } from '@/core/audioMath';
import { prefs, type SoundTheme } from '@/core/prefs';
import { save } from '@/core/store';
import {
  musicAudioContext,
  setBgmHooks,
  suspendAudioIfIdle,
  type MusicAudioHandles,
} from '@/render/audio';
import {
  getHearthstoneBgmSample,
  primeHearthstoneSamples,
  setCustomHearthstoneBgmListener,
} from '@/render/hearthstoneSamples';

/**
 * Lightweight Web Audio synthesizer for dual game soundtracks:
 * - "Sunlit Chronicle (星河漫步)": celesta marimba, kalimba arpeggio, warm felt chords, pizzicato bass.
 * - "Hearthside Jig (炉火酒馆)": Celtic tin whistle, acoustic lute, cozy concertina accordion, bodhrán drum & folk bass,
 *   plus automatic custom `public/sfx/hearthstone/manifest.json` BGM loop override when provided.
 */

const LOOKAHEAD_SEC = 0.24;
const SCHEDULE_INTERVAL_MS = 95;
const BGM_MASTER_VOL = 0.27;

let running = false;
let activeTheme: SoundTheme = prefs.soundTheme;
let stepIdx = 0;
let nextStepTime = 0;
let timerId: ReturnType<typeof setInterval> | null = null;
let stopTimer: ReturnType<typeof setTimeout> | null = null;
let customBgmSource: AudioBufferSourceNode | null = null;
let customBgmGain: GainNode | null = null;

interface BgmBus {
  ctx: AudioContext;
  out: GainNode;
  duck: GainNode;
  dry: GainNode;
}

let bus: BgmBus | null = null;

function ensureBus(handles: MusicAudioHandles): BgmBus {
  if (bus && bus.ctx === handles.ctx) return bus;
  const { ctx, master, verbIn } = handles;
  const out = ctx.createGain();
  out.gain.value = 0.0001;
  const duck = ctx.createGain();
  duck.gain.value = 1;
  const dry = ctx.createGain();
  dry.gain.value = 1;

  // Gentle air shelf taming high frequencies so the music stays cozy behind UI SFX.
  const warmth = ctx.createBiquadFilter();
  warmth.type = 'lowpass';
  warmth.frequency.value = 5400;
  warmth.Q.value = 0.5;

  dry.connect(warmth);
  warmth.connect(duck);
  duck.connect(out);
  out.connect(master);

  if (verbIn) {
    const revGain = ctx.createGain();
    revGain.gain.value = 0.34;
    out.connect(revGain);
    revGain.connect(verbIn);
  }

  bus = { ctx, out, duck, dry };
  return bus;
}

function connectPanned(ctx: AudioContext, node: AudioNode, dest: AudioNode, pan: number): void {
  if (Math.abs(pan) > 0.01 && typeof ctx.createStereoPanner === 'function') {
    const panner = ctx.createStereoPanner();
    panner.pan.value = pan;
    node.connect(panner);
    panner.connect(dest);
    return;
  }
  node.connect(dest);
}

/** Voice 1: Sweet wooden celesta / marimba bell lead. */
function playLead(
  handles: MusicAudioHandles,
  b: BgmBus,
  note: BgmNoteName,
  t: number,
  durSec: number,
  vel: number,
  barIdx: number,
): void {
  const { ctx } = handles;
  const freq = humanize(BGM_FREQ[note], 0.0018);
  const pan = Math.sin(barIdx * 0.9) * 0.14;
  const decay = Math.max(0.24, Math.min(0.95, durSec * 1.18));

  // Fundamental rounded bell body
  const osc1 = ctx.createOscillator();
  const g1 = ctx.createGain();
  osc1.type = 'sine';
  osc1.frequency.setValueAtTime(freq, t);
  g1.gain.setValueAtTime(0.0001, t);
  g1.gain.exponentialRampToValueAtTime(0.16 * vel, t + 0.008);
  g1.gain.exponentialRampToValueAtTime(0.0001, t + decay);
  osc1.connect(g1);
  connectPanned(ctx, g1, b.dry, pan);
  osc1.start(t);
  osc1.stop(t + decay + 0.04);

  // Soft octave celesta sparkle
  const osc2 = ctx.createOscillator();
  const g2 = ctx.createGain();
  osc2.type = 'triangle';
  osc2.frequency.setValueAtTime(freq * 2, t);
  const sparkleDecay = Math.min(0.22, decay * 0.48);
  g2.gain.setValueAtTime(0.0001, t);
  g2.gain.exponentialRampToValueAtTime(0.036 * vel, t + 0.005);
  g2.gain.exponentialRampToValueAtTime(0.0001, t + sparkleDecay);
  osc2.connect(g2);
  connectPanned(ctx, g2, b.dry, pan);
  osc2.start(t);
  osc2.stop(t + sparkleDecay + 0.04);

  // Gentle wooden mallet knock (4th harmonic ultra-brief transient)
  if (freq * 3.98 < 9000) {
    const osc3 = ctx.createOscillator();
    const g3 = ctx.createGain();
    osc3.type = 'sine';
    osc3.frequency.setValueAtTime(freq * 3.98, t);
    g3.gain.setValueAtTime(0.0001, t);
    g3.gain.exponentialRampToValueAtTime(0.018 * vel, t + 0.003);
    g3.gain.exponentialRampToValueAtTime(0.0001, t + 0.045);
    osc3.connect(g3);
    connectPanned(ctx, g3, b.dry, pan);
    osc3.start(t);
    osc3.stop(t + 0.06);
  }
}

/** Voice 2: Light plucked kalimba / nylon harp arpeggio. */
function playArp(
  handles: MusicAudioHandles,
  b: BgmBus,
  note: BgmNoteName,
  t: number,
  pan: number,
): void {
  const { ctx } = handles;
  const freq = humanize(BGM_FREQ[note], 0.0022);
  const osc = ctx.createOscillator();
  const filter = ctx.createBiquadFilter();
  const gain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(freq, t);
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(Math.min(3400, freq * 5.2), t);
  filter.frequency.exponentialRampToValueAtTime(Math.max(460, freq * 1.4), t + 0.24);
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(0.062, t + 0.006);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
  osc.connect(filter);
  filter.connect(gain);
  connectPanned(ctx, gain, b.dry, pan);
  osc.start(t);
  osc.stop(t + 0.32);
}

/** Voice 3: Warm felt electric-piano chord cushion. */
function playFeltChord(
  handles: MusicAudioHandles,
  b: BgmBus,
  notes: readonly BgmNoteName[],
  t: number,
  durSec: number,
): void {
  const { ctx } = handles;
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 1280;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.linearRampToValueAtTime(0.048, t + 0.055);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + durSec + 0.18);
  filter.connect(gain);
  gain.connect(b.dry);

  for (let i = 0; i < notes.length; i++) {
    const osc = ctx.createOscillator();
    osc.type = i === 0 ? 'sine' : 'triangle';
    osc.frequency.setValueAtTime(BGM_FREQ[notes[i]], t);
    osc.detune.value = (i % 2 ? 1 : -1) * 3.5;
    osc.connect(filter);
    osc.start(t);
    osc.stop(t + durSec + 0.22);
  }
}

/** Voice 4: Soft acoustic pizzicato bass bounce. */
function playBass(
  handles: MusicAudioHandles,
  b: BgmBus,
  note: BgmNoteName,
  t: number,
  accent: number,
): void {
  const { ctx } = handles;
  const freq = BGM_FREQ[note];
  const osc = ctx.createOscillator();
  const filter = ctx.createBiquadFilter();
  const gain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(freq, t);
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(520, t);
  filter.frequency.exponentialRampToValueAtTime(190, t + 0.26);
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(0.17 * accent, t + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.34);
  osc.connect(filter);
  filter.connect(gain);
  gain.connect(b.dry);
  osc.start(t);
  osc.stop(t + 0.38);
}

/** Voice 5: Whisper-soft brushed shaker pulse on gentle off-beats. */
function playBrush(handles: MusicAudioHandles, b: BgmBus, t: number, accent: number): void {
  const { ctx, noiseBuf } = handles;
  if (!noiseBuf) return;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = 6400;
  filter.Q.value = 1.6;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(0.018 * accent, t + 0.006);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.055);
  src.connect(filter);
  filter.connect(gain);
  connectPanned(ctx, gain, b.dry, 0.18);
  const offset = Math.random() * Math.max(0.1, noiseBuf.duration - 0.15);
  src.start(t, offset, 0.08);
}

function scheduleStep(handles: MusicAudioHandles, b: BgmBus, globalStep: number, baseTime: number): void {
  const { bar, barIdx, stepInBar } = bgmBarAtStep(globalStep);
  const t = baseTime + bgmStepSwingOffset(stepInBar);
  const harmony = stepInBar < 8 ? bar.firstHalf : bar.secondHalf;

  // Felt warm chords on beat 1 (step 0) and beat 3 (step 8) when harmony changes or gently refreshes
  if (stepInBar === 0) {
    const dur = bar.firstHalf === bar.secondHalf ? BGM_STEP_SEC * 14.5 : BGM_STEP_SEC * 7.5;
    playFeltChord(handles, b, harmony.chord, t, dur);
  } else if (stepInBar === 8 && bar.firstHalf !== bar.secondHalf) {
    playFeltChord(handles, b, harmony.chord, t, BGM_STEP_SEC * 7.5);
  }

  // Bouncy pizzicato bass (steps 0, 8 + playful syncopation on steps 6 & 14 during turnaround bars)
  if (stepInBar === 0) {
    playBass(handles, b, harmony.bass, t, 1.0);
  } else if (stepInBar === 8) {
    playBass(handles, b, harmony.bass, t, 0.84);
  } else if (bar.bouncingBass && (stepInBar === 6 || stepInBar === 14)) {
    playBass(handles, b, harmony.bass, t, 0.56);
  } else if (!bar.bouncingBass && stepInBar === 10) {
    playBass(handles, b, harmony.bass, t, 0.48);
  }

  // Gentle kalimba/harp arpeggio on eighth-note steps (0, 2, 4, 6, 8, 10, 12, 14)
  if (stepInBar % 2 === 0) {
    const arpIdx = (stepInBar / 2) % harmony.arp.length;
    // Skip beat 1 occasionally on bar 8 / 16 cadence to give a light acoustic breath
    if (!(stepInBar === 6 && (barIdx === 7 || barIdx === 15))) {
      const pan = arpIdx % 2 === 0 ? -0.22 : 0.22;
      playArp(handles, b, harmony.arp[arpIdx], t, pan);
    }
  }

  // Whisper-soft brushed shaker on upbeat eighths (steps 2, 6, 10, 14) + soft accent on 4, 12
  if (stepInBar === 4 || stepInBar === 12) {
    playBrush(handles, b, t, 1.0);
  } else if (stepInBar === 2 || stepInBar === 6 || stepInBar === 10 || stepInBar === 14) {
    playBrush(handles, b, t, 0.52);
  }

  // Celesta / marimba lead melody
  for (const ev of bar.lead) {
    if (ev.step === stepInBar) {
      playLead(handles, b, ev.note, t, ev.dur * BGM_STEP_SEC, ev.vel ?? 0.88, barIdx);
    }
  }
}

/* ---------- Hearthstone Tavern BGM Voices ("Hearthside Jig") ---------- */

/** Tavern Voice 1: Warm breathy Celtic tin whistle / folk flute lead. */
function playTavernWhistle(
  handles: MusicAudioHandles,
  b: BgmBus,
  note: BgmNoteName,
  t: number,
  durSec: number,
  vel: number,
  barIdx: number,
): void {
  const { ctx, noiseBuf } = handles;
  const freq = humanize(BGM_FREQ[note], 0.002);
  const pan = Math.sin(barIdx * 0.75) * 0.16;
  const sustain = Math.max(0.14, Math.min(0.92, durSec * 0.94));

  const osc = ctx.createOscillator();
  const over = ctx.createOscillator();
  const filter = ctx.createBiquadFilter();
  const gain = ctx.createGain();

  osc.type = 'triangle';
  // Subtle Celtic grace-note upward scoop into the pitch
  osc.frequency.setValueAtTime(freq * 0.965, t);
  osc.frequency.exponentialRampToValueAtTime(freq, t + 0.024);

  over.type = 'sine';
  over.frequency.setValueAtTime(freq * 2, t);
  const overGain = ctx.createGain();
  overGain.gain.value = 0.16;

  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(Math.min(4200, freq * 3.8), t);

  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(0.145 * vel, t + 0.022);
  gain.gain.setValueAtTime(0.125 * vel, t + Math.max(0.04, sustain * 0.72));
  gain.gain.exponentialRampToValueAtTime(0.0001, t + sustain + 0.06);

  osc.connect(filter);
  over.connect(overGain);
  overGain.connect(filter);
  filter.connect(gain);
  connectPanned(ctx, gain, b.dry, pan);
  osc.start(t);
  over.start(t);
  osc.stop(t + sustain + 0.1);
  over.stop(t + sustain + 0.1);

  // Soft wooden whistle breath chiff on attack
  if (noiseBuf) {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const bf = ctx.createBiquadFilter();
    bf.type = 'bandpass';
    bf.frequency.value = Math.min(5200, freq * 2.4);
    bf.Q.value = 3.2;
    const bg = ctx.createGain();
    bg.gain.setValueAtTime(0.0001, t);
    bg.gain.exponentialRampToValueAtTime(0.016 * vel, t + 0.012);
    bg.gain.exponentialRampToValueAtTime(0.0001, t + 0.055);
    src.connect(bf);
    bf.connect(bg);
    connectPanned(ctx, bg, b.dry, pan);
    const offset = Math.random() * Math.max(0.1, noiseBuf.duration - 0.12);
    src.start(t, offset, 0.08);
  }
}

/** Tavern Voice 2: Crisp acoustic lute / mandolin pluck. */
function playTavernLute(
  handles: MusicAudioHandles,
  b: BgmBus,
  note: BgmNoteName,
  t: number,
  vol: number,
  pan: number,
): void {
  const { ctx } = handles;
  const freq = humanize(BGM_FREQ[note], 0.003);
  const osc = ctx.createOscillator();
  const filter = ctx.createBiquadFilter();
  const gain = ctx.createGain();
  osc.type = 'sawtooth';
  osc.frequency.setValueAtTime(freq, t);
  filter.type = 'lowpass';
  filter.Q.value = 1.2;
  filter.frequency.setValueAtTime(Math.min(3800, freq * 4.4), t);
  filter.frequency.exponentialRampToValueAtTime(Math.max(420, freq * 1.35), t + 0.22);
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(vol, t + 0.005);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.26);
  osc.connect(filter);
  filter.connect(gain);
  connectPanned(ctx, gain, b.dry, pan);
  osc.start(t);
  osc.stop(t + 0.3);
}

/** Tavern Voice 3: Warm cozy concertina / accordion bellows chord pad. */
function playTavernAccordion(
  handles: MusicAudioHandles,
  b: BgmBus,
  notes: readonly BgmNoteName[],
  t: number,
  durSec: number,
): void {
  const { ctx } = handles;
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 1350;
  filter.Q.value = 0.8;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.linearRampToValueAtTime(0.044, t + 0.09);
  gain.gain.setValueAtTime(0.038, t + Math.max(0.12, durSec * 0.72));
  gain.gain.exponentialRampToValueAtTime(0.0001, t + durSec + 0.14);
  filter.connect(gain);
  gain.connect(b.dry);

  for (let i = 0; i < notes.length; i++) {
    const osc = ctx.createOscillator();
    osc.type = i === 0 ? 'triangle' : 'sawtooth';
    osc.frequency.setValueAtTime(BGM_FREQ[notes[i]], t);
    osc.detune.value = (i % 2 ? 1 : -1) * 5.5;
    osc.connect(filter);
    osc.start(t);
    osc.stop(t + durSec + 0.18);
  }
}

/** Tavern Voice 4: Warm Irish bodhrán frame drum (low skin boom + wooden rim tap). */
function playBodhran(handles: MusicAudioHandles, b: BgmBus, t: number, kind: 'boom' | 'dum' | 'rim'): void {
  const { ctx, noiseBuf } = handles;
  if (kind === 'rim') {
    if (!noiseBuf) return;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 2150;
    filter.Q.value = 2.6;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.028, t + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.038);
    src.connect(filter);
    filter.connect(gain);
    connectPanned(ctx, gain, b.dry, -0.16);
    const offset = Math.random() * Math.max(0.1, noiseBuf.duration - 0.1);
    src.start(t, offset, 0.06);
    return;
  }

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  const f0 = kind === 'boom' ? 128 : 158;
  const f1 = kind === 'boom' ? 66 : 86;
  osc.frequency.setValueAtTime(f0, t);
  osc.frequency.exponentialRampToValueAtTime(f1, t + 0.11);
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(kind === 'boom' ? 0.15 : 0.095, t + 0.006);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.15);
  osc.connect(gain);
  connectPanned(ctx, gain, b.dry, -0.1);
  osc.start(t);
  osc.stop(t + 0.18);
}

function scheduleTavernStep(handles: MusicAudioHandles, b: BgmBus, globalStep: number, t: number): void {
  const { bar, barIdx, stepInBar } = tavernBgmBarAtStep(globalStep);
  const harmony = stepInBar < 6 ? bar.firstHalf : bar.secondHalf;

  // Accordion chord cushion on beat 1 (step 0) and beat 3 (step 6)
  if (stepInBar === 0) {
    const dur = bar.firstHalf === bar.secondHalf ? TAVERN_STEP_SEC * 11.2 : TAVERN_STEP_SEC * 5.6;
    playTavernAccordion(handles, b, harmony.chord, t, dur);
  } else if (stepInBar === 6 && bar.firstHalf !== bar.secondHalf) {
    playTavernAccordion(handles, b, harmony.chord, t, TAVERN_STEP_SEC * 5.6);
  }

  // Bouncy root-fifth folk upright bass on compound jig pulses (0, 3, 6, 9)
  if (stepInBar === 0) {
    playBass(handles, b, harmony.bass, t, 1.05);
  } else if (stepInBar === 3) {
    playBass(handles, b, harmony.fifth, t, 0.72);
  } else if (stepInBar === 6) {
    playBass(handles, b, harmony.bass, t, 0.92);
  } else if (stepInBar === 9) {
    playBass(handles, b, harmony.fifth, t, 0.68);
  }

  // Lively acoustic lute strums & jig off-beat picking
  if (stepInBar === 0 || stepInBar === 6) {
    harmony.lute.slice(0, 3).forEach((note, i) => {
      playTavernLute(handles, b, note, t + i * 0.013, 0.056, -0.24 + i * 0.12);
    });
  } else if (stepInBar === 2 || stepInBar === 5 || stepInBar === 8 || stepInBar === 11) {
    const idx = Math.floor(stepInBar / 3) % harmony.lute.length;
    playTavernLute(handles, b, harmony.lute[idx], t, 0.044, stepInBar % 2 === 0 ? 0.24 : -0.2);
  } else if (stepInBar === 3 || stepInBar === 9) {
    playTavernLute(handles, b, harmony.lute[1], t, 0.048, 0.2);
    playTavernLute(handles, b, harmony.lute[3], t + 0.012, 0.042, 0.26);
  }

  // Cozy bodhrán tavern rhythm (ONE-two-ta FOUR-five-ta)
  if (stepInBar === 0) {
    playBodhran(handles, b, t, 'boom');
  } else if (stepInBar === 6) {
    playBodhran(handles, b, t, 'dum');
  } else if (stepInBar === 2 || stepInBar === 5 || stepInBar === 8 || stepInBar === 11) {
    playBodhran(handles, b, t, 'rim');
  } else if (bar.drumFill && (stepInBar === 9 || stepInBar === 10)) {
    playBodhran(handles, b, t, stepInBar === 9 ? 'dum' : 'rim');
  }

  // Celtic tin whistle / folk flute lead melody
  for (const ev of bar.lead) {
    if (ev.step === stepInBar) {
      playTavernWhistle(handles, b, ev.note, t, ev.dur * TAVERN_STEP_SEC, ev.vel ?? 0.9, barIdx);
    }
  }
}

function stopCustomBgmSource(): void {
  if (customBgmSource) {
    try {
      customBgmSource.stop();
    } catch {}
    customBgmSource.disconnect();
    customBgmSource = null;
  }
  if (customBgmGain) {
    customBgmGain.disconnect();
    customBgmGain = null;
  }
}

function tryStartCustomHearthstoneBgm(handles: MusicAudioHandles, b: BgmBus): boolean {
  if (activeTheme !== 'hearthstone') return false;
  const sample = getHearthstoneBgmSample(handles.ctx);
  if (!sample) return false;
  stopCustomBgmSource();
  const src = handles.ctx.createBufferSource();
  src.buffer = sample.buffer;
  src.loop = true;
  const gain = handles.ctx.createGain();
  gain.gain.value = sample.gain;
  src.connect(gain);
  gain.connect(b.dry);
  src.start(handles.ctx.currentTime + 0.02);
  customBgmSource = src;
  customBgmGain = gain;
  return true;
}

function schedulerTick(): void {
  if (!running || !prefs.music || document.hidden) {
    stopBgm(true);
    return;
  }
  const handles = musicAudioContext();
  if (!handles || handles.ctx.state !== 'running') return;
  const b = ensureBus(handles);

  if (activeTheme !== prefs.soundTheme) {
    activeTheme = prefs.soundTheme;
    stepIdx = 0;
    stopCustomBgmSource();
  }

  if (activeTheme === 'hearthstone') {
    primeHearthstoneSamples(handles.ctx);
    if (customBgmSource) return;
    if (tryStartCustomHearthstoneBgm(handles, b)) return;
  } else if (customBgmSource) {
    stopCustomBgmSource();
  }

  const now = handles.ctx.currentTime;
  if (nextStepTime < now - 0.1) {
    nextStepTime = now + 0.04;
  }
  const isTavern = activeTheme === 'hearthstone';
  const totalSteps = isTavern ? TAVERN_TOTAL_STEPS : BGM_TOTAL_STEPS;
  const stepSec = isTavern ? TAVERN_STEP_SEC : BGM_STEP_SEC;

  while (nextStepTime < now + LOOKAHEAD_SEC) {
    if (isTavern) {
      scheduleTavernStep(handles, b, stepIdx, nextStepTime);
    } else {
      scheduleStep(handles, b, stepIdx, nextStepTime);
    }
    stepIdx = (stepIdx + 1) % totalSteps;
    nextStepTime += stepSec;
  }
}

export function startBgm(): void {
  if (!prefs.music || document.hidden) return;
  const handles = musicAudioContext();
  if (!handles || handles.ctx.state !== 'running') return;
  if (stopTimer) {
    clearTimeout(stopTimer);
    stopTimer = null;
  }
  const b = ensureBus(handles);
  const now = handles.ctx.currentTime;
  b.out.gain.cancelScheduledValues(now);
  b.out.gain.setValueAtTime(Math.max(0.0001, b.out.gain.value), now);
  b.out.gain.linearRampToValueAtTime(BGM_MASTER_VOL, now + 0.42);

  if (activeTheme !== prefs.soundTheme) {
    activeTheme = prefs.soundTheme;
    stepIdx = 0;
    stopCustomBgmSource();
  }

  if (running) return;
  running = true;
  nextStepTime = now + 0.06;
  schedulerTick();
  timerId = setInterval(schedulerTick, SCHEDULE_INTERVAL_MS);
}

export function stopBgm(immediate = false): void {
  if (timerId !== null) {
    clearInterval(timerId);
    timerId = null;
  }
  if (stopTimer) {
    clearTimeout(stopTimer);
    stopTimer = null;
  }
  running = false;
  if (immediate) {
    stopCustomBgmSource();
  }
  if (bus && bus.ctx.state !== 'closed') {
    const now = bus.ctx.currentTime;
    bus.out.gain.cancelScheduledValues(now);
    bus.out.gain.setValueAtTime(Math.max(0.0001, bus.out.gain.value), now);
    if (immediate) {
      bus.out.gain.setValueAtTime(0.0001, now);
    } else {
      bus.out.gain.linearRampToValueAtTime(0.0001, now + 0.28);
      stopTimer = setTimeout(() => {
        stopTimer = null;
        stopCustomBgmSource();
        if (!prefs.music && !save.sound) suspendAudioIfIdle();
      }, 320);
    }
  }
}

/** Smoothly switches the active soundtrack when the user toggles Sound Theme in Settings. */
export function switchBgmTheme(): void {
  const nextTheme = prefs.soundTheme;
  if (activeTheme === nextTheme) return;
  activeTheme = nextTheme;
  stepIdx = 0;
  stopCustomBgmSource();
  if (!running || !prefs.music || document.hidden) return;
  const handles = musicAudioContext();
  if (!handles || handles.ctx.state !== 'running') return;
  const b = ensureBus(handles);
  const now = handles.ctx.currentTime;
  b.out.gain.cancelScheduledValues(now);
  b.out.gain.setValueAtTime(Math.max(0.0001, b.out.gain.value), now);
  b.out.gain.linearRampToValueAtTime(0.0001, now + 0.14);
  b.out.gain.linearRampToValueAtTime(BGM_MASTER_VOL, now + 0.45);
  nextStepTime = now + 0.16;
  schedulerTick();
}

/** Smoothly ducks BGM during high-rarity celebrations & level-ups, then swells back. */
export function duckBgm(targetGain = 0.34, holdSec = 1.4): void {
  if (!running || !bus || bus.ctx.state !== 'running') return;
  const now = bus.ctx.currentTime;
  bus.duck.gain.cancelScheduledValues(now);
  bus.duck.gain.setTargetAtTime(targetGain, now, 0.05);
  bus.duck.gain.setTargetAtTime(1.0, now + Math.max(0.3, holdSec), 0.38);
}

export function syncBgmState(): void {
  if (prefs.music && !document.hidden) startBgm();
  else stopBgm(false);
}

export function isBgmRunning(): boolean {
  return running;
}

export function initBgmHooks(): void {
  setCustomHearthstoneBgmListener(() => {
    if (running && prefs.music && prefs.soundTheme === 'hearthstone' && !document.hidden) {
      schedulerTick();
    }
  });
  setBgmHooks({
    onWake: () => {
      if (prefs.music && !document.hidden) startBgm();
    },
    onHide: () => {
      stopBgm(true);
    },
    onDuck: (amount, holdSec) => {
      duckBgm(amount, holdSec);
    },
  });
}
