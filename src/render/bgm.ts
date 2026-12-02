import {
  BGM_FREQ,
  BGM_STEP_SEC,
  BGM_TOTAL_STEPS,
  bgmBarAtStep,
  bgmStepSwingOffset,
  type BgmNoteName,
} from '@/core/bgmScore';
import { humanize } from '@/core/audioMath';
import { prefs } from '@/core/prefs';
import { save } from '@/core/store';
import {
  musicAudioContext,
  setBgmHooks,
  suspendAudioIfIdle,
  type MusicAudioHandles,
} from '@/render/audio';

/**
 * Lightweight Web Audio synthesizer for "Sunlit Chronicle (星河漫步)".
 * Four acoustic-inspired voices (celesta marimba lead, kalimba arpeggio,
 * warm felt electric-piano chords, pizzicato bass + whisper brush shaker),
 * scheduled ahead with smooth fade-in/out and automatic ducking during SFX ceremonies.
 */

const LOOKAHEAD_SEC = 0.24;
const SCHEDULE_INTERVAL_MS = 95;
const BGM_MASTER_VOL = 0.27;

let running = false;
let stepIdx = 0;
let nextStepTime = 0;
let timerId: ReturnType<typeof setInterval> | null = null;
let stopTimer: ReturnType<typeof setTimeout> | null = null;

interface BgmBus {
  ctx: AudioContext;
  out: GainNode;
  duck: GainNode;
  dry: GainNode;
  wetSend: GainNode;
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
  const wetSend = ctx.createGain();
  wetSend.gain.value = 0.28;

  // Gentle air shelf taming high frequencies so the music stays cozy behind UI SFX.
  const warmth = ctx.createBiquadFilter();
  warmth.type = 'lowpass';
  warmth.frequency.value = 5400;
  warmth.Q.value = 0.5;

  dry.connect(warmth);
  warmth.connect(duck);
  duck.connect(out);
  out.connect(master);

  wetSend.connect(duck);
  if (verbIn) {
    const revGain = ctx.createGain();
    revGain.gain.value = 0.34;
    out.connect(revGain);
    revGain.connect(verbIn);
  }

  bus = { ctx, out, duck, dry, wetSend };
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

function schedulerTick(): void {
  if (!running || !prefs.music || document.hidden) {
    stopBgm(true);
    return;
  }
  const handles = musicAudioContext();
  if (!handles || handles.ctx.state !== 'running') return;
  const b = ensureBus(handles);
  const now = handles.ctx.currentTime;
  if (nextStepTime < now - 0.1) {
    nextStepTime = now + 0.04;
  }
  while (nextStepTime < now + LOOKAHEAD_SEC) {
    scheduleStep(handles, b, stepIdx, nextStepTime);
    stepIdx = (stepIdx + 1) % BGM_TOTAL_STEPS;
    nextStepTime += BGM_STEP_SEC;
  }
}

export function startBgm(): void {
  if (!prefs.music || document.hidden) return;
  const handles = musicAudioContext();
  if (!handles) return;
  if (stopTimer) {
    clearTimeout(stopTimer);
    stopTimer = null;
  }
  const b = ensureBus(handles);
  const now = handles.ctx.currentTime;
  b.out.gain.cancelScheduledValues(now);
  b.out.gain.setValueAtTime(Math.max(0.0001, b.out.gain.value), now);
  b.out.gain.linearRampToValueAtTime(BGM_MASTER_VOL, now + 0.42);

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
        if (!prefs.music && !save.sound) suspendAudioIfIdle();
      }, 320);
    }
  }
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
