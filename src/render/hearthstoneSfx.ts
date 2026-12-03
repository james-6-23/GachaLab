import { clamp } from '@/core/rng';
import { chestComboFrequency, humanize, trophyStageProfile } from '@/core/audioMath';
import {
  getHearthstoneAnnouncer,
  getHearthstoneSample,
  primeHearthstoneSamples,
  type DecodedSample,
} from '@/render/hearthstoneSamples';

export interface HearthstoneAudioApi {
  ctx: AudioContext;
  master: GainNode;
  verbIn: ConvolverNode | null;
  noiseBuf: AudioBuffer | null;
  currentIntensity: number;
  connectOut: (node: AudioNode, panScale?: number) => AudioNode;
  route: (node: AudioNode, wet: number) => void;
  shape: (gain: GainNode, t: number, attack: number, decay: number, volume: number) => void;
  bell: (freq: number, t: number, decay: number, volume: number, wet?: number) => void;
  pad: (freqs: number[], t: number, duration: number, volume: number) => void;
  hiss: (
    t: number,
    duration: number,
    volume: number,
    opts?: { type?: BiquadFilterType; f0?: number; f1?: number; q?: number; attack?: number; wet?: number },
  ) => void;
  thump: (t: number, f0: number, f1: number, duration: number, volume: number) => void;
  tone: (
    type: OscillatorType,
    f0: number,
    f1: number,
    t: number,
    duration: number,
    volume: number,
    wet?: number,
    attack?: number,
  ) => void;
  pluck: (
    freq: number,
    t: number,
    duration: number,
    volume: number,
    opts?: { type?: OscillatorType; brightness?: number; slideTo?: number; wet?: number; q?: number },
  ) => void;
  trackSoundEnd: (source: AudioScheduledSourceNode, end: number) => void;
}

/** Extended pitch table anchored in D Major / D Mixolydian to blend warmly with the Tavern BGM. */
const HS_NOTE = {
  D2: 73.42,
  G2: 98.0,
  A2: 110.0,
  B2: 123.47,
  C3: 130.81,
  D3: 146.83,
  E3: 164.81,
  Fs3: 185.0,
  G3: 196.0,
  A3: 220.0,
  B3: 246.94,
  C4: 261.63,
  Cs4: 277.18,
  D4: 293.66,
  E4: 329.63,
  Fs4: 369.99,
  G4: 392.0,
  A4: 440.0,
  B4: 493.88,
  C5: 523.25,
  Cs5: 554.37,
  D5: 587.33,
  E5: 659.25,
  Fs5: 739.99,
  G5: 783.99,
  A5: 880.0,
  B5: 987.77,
  Cs6: 1108.73,
  D6: 1174.66,
  E6: 1318.51,
  Fs6: 1479.98,
  G6: 1567.98,
  A6: 1760.0,
  B6: 1975.53,
  Cs7: 2217.46,
  D7: 2349.32,
} as const;

type HsNoteName = keyof typeof HS_NOTE;

function playDecodedBuffer(
  api: HearthstoneAudioApi,
  sample: DecodedSample,
  t: number,
  wet = 0.08,
  panScale = 0.7,
): void {
  const { ctx } = api;
  const src = ctx.createBufferSource();
  src.buffer = sample.buffer;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(sample.gain * 0.92, t);
  src.connect(gain);
  const out = api.connectOut(gain, panScale);
  if (wet > 0 && api.verbIn) {
    const send = ctx.createGain();
    send.gain.value = wet;
    out.connect(send);
    send.connect(api.verbIn);
  }
  src.start(t);
  api.trackSoundEnd(src, t + sample.buffer.duration + 0.05);
}

/** Tactile carved-oak tavern table knock / card-slap wood body. */
function woodKnock(
  api: HearthstoneAudioApi,
  t: number,
  { pitch = 210, body = 95, dur = 0.085, vol = 0.24, click = 0.12, wet = 0.16 } = {},
): void {
  const { ctx } = api;
  // Warm hollow oak body resonance
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(humanize(pitch, 0.03), t);
  osc.frequency.exponentialRampToValueAtTime(Math.max(42, body), t + dur);
  api.shape(gain, t, 0.003, dur, vol);
  osc.connect(gain);
  api.route(gain, wet);
  osc.start(t);
  osc.stop(t + dur + 0.04);
  api.trackSoundEnd(osc, t + dur + 0.04);

  // Crisp wood-surface tap transient
  if (click > 0 && api.noiseBuf) {
    api.hiss(t, 0.028, click, {
      type: 'bandpass',
      f0: humanize(1750, 0.06),
      f1: humanize(980, 0.06),
      q: 2.2,
      attack: 0.002,
      wet: wet * 0.8,
    });
  }
}

/** Heavy carved-stone & brass button click (classic Hearthstone tavern menu tile). */
function stoneLatch(api: HearthstoneAudioApi, t: number, pitch = 320, vol = 0.16): void {
  woodKnock(api, t, { pitch, body: pitch * 0.42, dur: 0.055, vol, click: vol * 0.65, wet: 0.14 });
  api.hiss(t + 0.004, 0.022, vol * 0.42, {
    type: 'bandpass',
    f0: humanize(3200, 0.05),
    f1: humanize(2100, 0.05),
    q: 3.1,
    attack: 0.002,
    wet: 0.16,
  });
}

/** Heroic French horn / brass ensemble voice with realistic brass filter bloom. */
function tavernBrass(
  api: HearthstoneAudioApi,
  freq: number,
  t: number,
  dur: number,
  vol: number,
  { attack = 0.042, brightness = 4.6, wet = 0.56, detune = 7 } = {},
): void {
  const { ctx } = api;
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.Q.value = 1.65;
  filter.frequency.setValueAtTime(Math.max(240, freq * 1.15), t);
  filter.frequency.exponentialRampToValueAtTime(Math.min(7200, freq * brightness), t + attack * 1.35);
  filter.frequency.exponentialRampToValueAtTime(Math.max(380, freq * 2.15), t + dur);

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.0003, vol), t + attack);
  gain.gain.setValueAtTime(Math.max(0.0003, vol * 0.88), t + Math.max(attack + 0.02, dur * 0.68));
  gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);

  filter.connect(gain);
  api.route(gain, wet);

  // Two detuned sawtooth horn voices + warm sub-body triangle
  for (const cents of [-detune, detune]) {
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, t);
    osc.detune.value = cents;
    osc.connect(filter);
    osc.start(t);
    osc.stop(t + dur + 0.08);
    api.trackSoundEnd(osc, t + dur + 0.08);
  }
  const body = ctx.createOscillator();
  body.type = 'triangle';
  body.frequency.setValueAtTime(freq * 0.5, t);
  const bodyGain = ctx.createGain();
  bodyGain.gain.value = 0.42;
  body.connect(bodyGain);
  bodyGain.connect(filter);
  body.start(t);
  body.stop(t + dur + 0.08);
  api.trackSoundEnd(body, t + dur + 0.08);
}

/** Mythic vocal-formant choir ("Aah!") swell behind Epic / Legendary / Golden Legendary reveals. */
function tavernChoir(
  api: HearthstoneAudioApi,
  freqs: readonly number[],
  t: number,
  dur: number,
  vol: number,
): void {
  const { ctx } = api;
  const mix = ctx.createGain();
  mix.gain.setValueAtTime(0.0001, t);
  mix.gain.linearRampToValueAtTime(vol, t + Math.min(0.45, dur * 0.28));
  mix.gain.exponentialRampToValueAtTime(0.0001, t + dur);

  // Dual vowel formants ("Ah": ~720 Hz & ~1280 Hz) for lush orchestral choir aura
  const f1 = ctx.createBiquadFilter();
  f1.type = 'bandpass';
  f1.frequency.value = 720;
  f1.Q.value = 2.6;

  const f2 = ctx.createBiquadFilter();
  f2.type = 'bandpass';
  f2.frequency.value = 1280;
  f2.Q.value = 3.2;

  const f2Gain = ctx.createGain();
  f2Gain.gain.value = 0.65;

  const out = ctx.createGain();
  f1.connect(out);
  f2.connect(f2Gain);
  f2Gain.connect(out);
  out.connect(mix);
  api.route(mix, 0.78);

  for (const freq of freqs) {
    for (const cents of [-8, 8]) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, t);
      osc.detune.value = cents;
      osc.connect(f1);
      osc.connect(f2);
      osc.start(t);
      osc.stop(t + dur + 0.08);
      api.trackSoundEnd(osc, t + dur + 0.08);
    }
  }
}

/** Booming orchestral timpani / tavern kettle drum hit. */
function timpaniHit(api: HearthstoneAudioApi, t: number, freq: number, dur: number, vol: number): void {
  const { ctx } = api;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(freq * 1.42, t);
  osc.frequency.exponentialRampToValueAtTime(freq, t + Math.min(0.11, dur * 0.25));
  osc.frequency.exponentialRampToValueAtTime(freq * 0.94, t + dur);
  api.shape(gain, t, 0.005, dur, vol);
  osc.connect(gain);
  api.route(gain, 0.34);
  osc.start(t);
  osc.stop(t + dur + 0.08);
  api.trackSoundEnd(osc, t + dur + 0.08);

  // Kettle harmonic overtone (fifth above)
  const over = ctx.createOscillator();
  const og = ctx.createGain();
  over.type = 'triangle';
  over.frequency.setValueAtTime(freq * 1.5, t);
  api.shape(og, t, 0.005, dur * 0.45, vol * 0.26);
  over.connect(og);
  api.route(og, 0.28);
  over.start(t);
  over.stop(t + dur * 0.5 + 0.06);
  api.trackSoundEnd(over, t + dur * 0.5 + 0.06);

  // Felt mallet skin impact
  api.hiss(t, 0.055, vol * 0.35, {
    type: 'lowpass',
    f0: 950,
    f1: 240,
    attack: 0.003,
    wet: 0.22,
  });
}

/** Warm acoustic lute / Celtic harp pluck. */
function tavernPluck(
  api: HearthstoneAudioApi,
  freq: number,
  t: number,
  dur: number,
  vol: number,
  wet = 0.46,
): void {
  api.pluck(freq, t, dur, vol, { type: 'sawtooth', brightness: 3.4, wet, q: 1.1 });
  api.bell(freq * 2, t, Math.min(0.24, dur * 0.5), vol * 0.22, wet * 0.8);
}

/** Swirling arcane card-glow shimmer (Hearthstone blue/purple/gold hover aura). */
function arcaneShimmer(api: HearthstoneAudioApi, t: number, dur: number, vol: number, f0: number, f1: number): void {
  api.hiss(t, dur, vol, {
    type: 'bandpass',
    f0,
    f1,
    q: 2.4,
    attack: dur * 0.35,
    wet: 0.64,
  });
  api.hiss(t + 0.02, dur * 0.9, vol * 0.55, {
    type: 'highpass',
    f0: Math.max(2400, f0 * 1.4),
    f1: Math.min(10500, f1 * 1.5),
    attack: dur * 0.25,
    wet: 0.72,
  });
}

/** Metallic orchestral cymbal crash / suspended swell for Epic & Legendary climax. */
function cymbalCrash(api: HearthstoneAudioApi, t: number, dur: number, vol: number, attack = 0.015): void {
  api.hiss(t, dur, vol, {
    type: 'highpass',
    f0: 4400,
    f1: 9200,
    q: 0.9,
    attack,
    wet: 0.72,
  });
  api.hiss(t, dur * 0.65, vol * 0.55, {
    type: 'bandpass',
    f0: 6800,
    f1: 3600,
    q: 1.8,
    attack: attack * 0.8,
    wet: 0.68,
  });
}

/** Tavern gold coin clink (used for favorites, claims, chests). */
function coinClink(api: HearthstoneAudioApi, t: number, vol = 0.06, pitchScale = 1): void {
  const f1 = humanize(2790 * pitchScale, 0.025);
  const f2 = humanize(4186 * pitchScale, 0.025);
  api.bell(f1, t, 0.16, vol, 0.36);
  api.bell(f2, t + 0.018, 0.22, vol * 0.68, 0.44);
}

/** Plays the signature Hearthstone rarity reveal (tier 0..4: Common / Rare / Epic / Legendary / Golden Legendary). */
function playRarityFanfare(api: HearthstoneAudioApi, t: number, rTier: number, slot = 0, compact = false): void {
  const harpArp = (notes: readonly HsNoteName[], step: number, vol: number, decay: number, startOffset = 0) => {
    notes.forEach((n, i) => {
      tavernPluck(api, HS_NOTE[n], t + startOffset + i * step, decay, vol * (1 - i * 0.03), 0.52);
    });
  };

  if (rTier <= 0) {
    // Common (白卡): crisp parchment flip + warm wooden board tap + modest tavern lute note
    const pitch = [HS_NOTE.D5, HS_NOTE.E5, HS_NOTE.Fs5, HS_NOTE.A5, HS_NOTE.B5][slot % 5];
    api.hiss(t, 0.09, 0.075, { type: 'bandpass', f0: 950, f1: 2400, q: 1.1, attack: 0.01, wet: 0.14 });
    woodKnock(api, t + 0.025, { pitch: 235, body: 108, dur: 0.065, vol: 0.18, click: 0.09, wet: 0.18 });
    tavernPluck(api, pitch, t + 0.03, 0.24, 0.048, 0.32);
    return;
  }

  if (rTier === 1) {
    // Rare (蓝卡 · 稀有!): crisp slam + bright sapphire arcane burst + sparkling harp triad
    woodKnock(api, t, { pitch: 240, body: 92, dur: 0.09, vol: 0.22, click: 0.1, wet: 0.24 });
    arcaneShimmer(api, t, 0.42, 0.085, 1600, 5600);
    tavernBrass(api, HS_NOTE.A4, t + 0.02, 0.42, 0.048, { attack: 0.035, brightness: 3.2, wet: 0.5 });
    tavernBrass(api, HS_NOTE.D5, t + 0.09, 0.58, 0.056, { attack: 0.035, brightness: 3.6, wet: 0.56 });
    harpArp(['D5', 'Fs5', 'A5', 'D6'], 0.046, 0.064, 0.72, 0.02);
    api.bell(HS_NOTE.Fs6, t + 0.2, 0.62, 0.042, 0.65);
    return;
  }

  if (rTier === 2) {
    // Epic (紫卡 · 史诗!): booming timpani + warm mystic horn triad + shimmering violet choir & harp
    timpaniHit(api, t, HS_NOTE.D3, 0.62, 0.42);
    arcaneShimmer(api, t, 0.75, 0.11, 1400, 6800);
    cymbalCrash(api, t + 0.02, 0.75, 0.042, 0.03);
    tavernChoir(api, [HS_NOTE.D4, HS_NOTE.A4, HS_NOTE.Fs5], t + 0.04, compact ? 1.35 : 1.85, 0.052);
    tavernBrass(api, HS_NOTE.D4, t + 0.02, 0.95, 0.068, { attack: 0.04, brightness: 3.8 });
    tavernBrass(api, HS_NOTE.A4, t + 0.1, 0.95, 0.072, { attack: 0.04, brightness: 4.1 });
    tavernBrass(api, HS_NOTE.Fs5, t + 0.2, 1.15, 0.074, { attack: 0.045, brightness: 4.4 });
    harpArp(['D5', 'Fs5', 'A5', 'D6', 'Fs6', 'A6'], 0.048, 0.068, 0.95, 0.04);
    api.bell(HS_NOTE.A6, t + 0.34, 0.95, 0.04, 0.74);
    return;
  }

  if (rTier === 3) {
    // Legendary (橙卡 · 哇！传说！): iconic fiery timpani slam + heroic French horn fanfare + choir!
    timpaniHit(api, t, HS_NOTE.D3, 0.95, 0.62);
    timpaniHit(api, t + 0.02, HS_NOTE.D2, 1.05, 0.44);
    cymbalCrash(api, t + 0.01, 1.45, 0.085, 0.015);
    arcaneShimmer(api, t, 1.2, 0.12, 1200, 8200);

    // Heroic rising brass motif: A4 -> D5 -> E5 -> Fs5 -> A5 -> D6!
    const motif: readonly [HsNoteName, number, number, number][] = [
      ['A4', 0.02, 0.22, 0.095],
      ['D5', 0.14, 0.24, 0.105],
      ['E5', 0.27, 0.18, 0.095],
      ['Fs5', 0.38, 0.26, 0.108],
      ['A5', 0.52, 1.55, 0.112],
      ['D6', 0.56, 1.7, 0.092],
    ];
    for (const [n, at, dur, vol] of motif) {
      tavernBrass(api, HS_NOTE[n], t + at, compact ? dur * 0.8 : dur, vol, {
        attack: 0.036,
        brightness: 4.9,
        wet: 0.62,
      });
    }
    // Sustaining warm horn power chord underneath
    tavernBrass(api, HS_NOTE.D4, t + 0.48, compact ? 1.5 : 2.1, 0.085, { attack: 0.06, brightness: 3.4 });
    tavernBrass(api, HS_NOTE.A4, t + 0.5, compact ? 1.5 : 2.1, 0.075, { attack: 0.06, brightness: 3.6 });
    tavernBrass(api, HS_NOTE.Fs5, t + 0.52, compact ? 1.5 : 2.1, 0.068, { attack: 0.06, brightness: 4.0 });

    // Golden angelic choir & harp glissando
    tavernChoir(api, [HS_NOTE.D4, HS_NOTE.Fs4, HS_NOTE.A4, HS_NOTE.D5], t + 0.18, compact ? 1.9 : 2.7, 0.072);
    harpArp(['D5', 'Fs5', 'A5', 'Cs6', 'E6', 'A6', 'D7'], 0.044, 0.072, 1.35, 0.16);
    for (let i = 0; i < 6; i++) {
      const noteName: HsNoteName = (['A5', 'Cs6', 'D6', 'Fs6', 'A6', 'D7'] as const)[i];
      api.bell(HS_NOTE[noteName], t + 0.62 + i * 0.09, 0.72, 0.032, 0.84);
    }
    return;
  }

  // Golden Legendary (UR · 哇——金色传说！): grand twin-timpani drop + full orchestral fanfare + celestial choir waterfall!
  timpaniHit(api, t, HS_NOTE.D3, 1.35, 0.72);
  timpaniHit(api, t + 0.02, HS_NOTE.D2, 1.55, 0.62);
  timpaniHit(api, t + 0.54, HS_NOTE.D3, 1.25, 0.58);
  cymbalCrash(api, t, 1.85, 0.105, 0.012);
  cymbalCrash(api, t + 0.54, 1.9, 0.092, 0.02);
  arcaneShimmer(api, t, 1.75, 0.135, 1100, 9600);

  // Grand double-climax heroic horn & trumpet fanfare
  const grandMotif: readonly [HsNoteName, number, number, number][] = [
    ['A4', 0.02, 0.2, 0.1],
    ['D5', 0.12, 0.2, 0.108],
    ['Fs5', 0.23, 0.22, 0.11],
    ['A5', 0.35, 0.24, 0.115],
    ['B5', 0.46, 0.16, 0.105],
    ['D6', 0.56, 2.25, 0.122],
    ['A5', 0.56, 2.15, 0.096],
    ['Fs5', 0.58, 2.1, 0.088],
  ];
  for (const [n, at, dur, vol] of grandMotif) {
    tavernBrass(api, HS_NOTE[n], t + at, compact ? dur * 0.78 : dur, vol, {
      attack: 0.032,
      brightness: 5.4,
      wet: 0.68,
    });
  }
  // Full orchestral brass chord foundation
  for (const [n, vol] of [
    ['D3', 0.075],
    ['D4', 0.086],
    ['A4', 0.078],
    ['Cs5', 0.056],
    ['E5', 0.058],
  ] as const) {
    tavernBrass(api, HS_NOTE[n], t + 0.54, compact ? 1.95 : 2.9, vol, { attack: 0.065, brightness: 3.8, wet: 0.7 });
  }

  // Soaring celestial choir
  tavernChoir(
    api,
    [HS_NOTE.D4, HS_NOTE.Fs4, HS_NOTE.A4, HS_NOTE.Cs5, HS_NOTE.E5],
    t + 0.12,
    compact ? 2.4 : 3.5,
    0.084,
  );

  // Dual cascading golden harp waterfalls + radiant shimmer bells
  const upRun: readonly HsNoteName[] = ['D5', 'E5', 'Fs5', 'A5', 'B5', 'Cs6', 'D6', 'Fs6', 'A6', 'D7'];
  harpArp(upRun, 0.038, 0.074, 1.25, 0.08);
  harpArp([...upRun].reverse(), 0.042, 0.052, 1.05, 0.62);
  for (const n of ['D6', 'Fs6', 'A6', 'D7'] as const) {
    api.bell(HS_NOTE[n], t + 0.58, 2.2, 0.052, 0.88);
  }
}

/**
 * Plays a Hearthstone Tavern-style SFX (honoring any custom user audio overrides in
 * `public/sfx/hearthstone/manifest.json` first, and layering optional Innkeeper voiceovers).
 * Returns true if the cue was handled, or false to fall back to the default synthesizer (e.g. `eraCue`).
 */
export function playHearthstoneSfx(api: HearthstoneAudioApi, kind: string, tier = 0): boolean {
  const { ctx } = api;
  primeHearthstoneSamples(ctx);

  const t = ctx.currentTime + 0.015;

  // Optional layered Innkeeper announcer voiceover (e.g. "哇！传说！" / "金色传说！")
  const announcer = getHearthstoneAnnouncer(ctx, kind, tier);
  if (announcer) {
    playDecodedBuffer(api, announcer, t + 0.12, 0.1, 0.25);
  }

  // User-supplied full SFX override if present in public/sfx/hearthstone/manifest.json
  const customSample = getHearthstoneSample(ctx, kind, tier);
  if (customSample) {
    playDecodedBuffer(api, customSample, t, 0.08, 0.85);
    return true;
  }

  // Preserve the unique cultural/regional acoustic signatures for historical figures
  if (kind === 'eraCue') return false;

  if (kind === 'tick') {
    stoneLatch(api, t, 330, 0.15);
    return true;
  }

  if (kind === 'nav') {
    woodKnock(api, t, { pitch: 185, body: 88, dur: 0.09, vol: 0.17, click: 0.08, wet: 0.22 });
    api.hiss(t + 0.006, 0.12, 0.05, { f0: humanize(650, 0.05), f1: humanize(1550, 0.05), q: 0.9, wet: 0.24 });
    return true;
  }

  if (kind === 'sheet') {
    woodKnock(api, t, { pitch: 165, body: 78, dur: 0.11, vol: 0.16, click: 0.06, wet: 0.24 });
    api.hiss(t, 0.15, 0.055, { type: 'lowpass', f0: 950, f1: 320, wet: 0.22 });
    tavernPluck(api, HS_NOTE.A4, t + 0.01, 0.26, 0.036, 0.36);
    return true;
  }

  if (kind === 'softDeny') {
    woodKnock(api, t, { pitch: 165, body: 85, dur: 0.075, vol: 0.22, click: 0.08, wet: 0.12 });
    woodKnock(api, t + 0.085, { pitch: 132, body: 68, dur: 0.09, vol: 0.2, click: 0.06, wet: 0.12 });
    return true;
  }

  if (kind === 'fav') {
    coinClink(api, t, 0.065, 1.0);
    tavernPluck(api, HS_NOTE.D6, t + 0.02, 0.32, 0.052, 0.44);
    tavernPluck(api, HS_NOTE.A6, t + 0.095, 0.42, 0.048, 0.5);
    return true;
  }

  if (kind === 'unfav') {
    woodKnock(api, t, { pitch: 205, body: 98, dur: 0.07, vol: 0.15, click: 0.06, wet: 0.18 });
    tavernPluck(api, HS_NOTE.A5, t + 0.01, 0.18, 0.032, 0.3);
    return true;
  }

  if (kind === 'packSelect') {
    const rank = clamp(Math.floor(tier), 0, 3);
    woodKnock(api, t, {
      pitch: 180 + rank * 18,
      body: 76 + rank * 4,
      dur: 0.1 + rank * 0.012,
      vol: 0.24 + rank * 0.03,
      click: 0.11,
      wet: 0.24 + rank * 0.06,
    });
    if (rank === 1) {
      arcaneShimmer(api, t + 0.01, 0.16, 0.06, 1500, 3800);
      tavernPluck(api, HS_NOTE.D6, t + 0.025, 0.28, 0.042, 0.42);
    } else if (rank === 2) {
      arcaneShimmer(api, t + 0.01, 0.22, 0.07, 1700, 4800);
      tavernPluck(api, HS_NOTE.Fs6, t + 0.02, 0.32, 0.044, 0.5);
      tavernPluck(api, HS_NOTE.A6, t + 0.07, 0.36, 0.038, 0.54);
    } else if (rank >= 3) {
      coinClink(api, t + 0.015, 0.055, 0.94);
      tavernBrass(api, HS_NOTE.D5, t + 0.02, 0.36, 0.052, { attack: 0.03, brightness: 3.4 });
      tavernPluck(api, HS_NOTE.Fs6, t + 0.05, 0.42, 0.048, 0.56);
    }
    return true;
  }

  if (kind === 'packRelease') {
    woodKnock(api, t, { pitch: 150, body: 92, dur: 0.09, vol: 0.18, click: 0.05, wet: 0.18 });
    api.hiss(t + 0.01, 0.1, 0.055, { type: 'bandpass', f0: 2100, f1: 720, q: 1.3, attack: 0.01, wet: 0.24 });
    return true;
  }

  if (kind === 'tear') {
    // Glowing arcane seal tearing open on the tavern table
    woodKnock(api, t, { pitch: 165, body: 72, dur: 0.12, vol: 0.22, click: 0.09, wet: 0.28 });
    api.tone('sawtooth', HS_NOTE.D3, HS_NOTE.A3, t, 0.65, 0.045, 0.45, 0.32);
    api.hiss(t, 0.72, 0.19, { f0: 980, f1: 3800, q: 1.25, attack: 0.06, wet: 0.35 });
    for (let i = 0; i < 18; i++) {
      api.hiss(t + Math.pow(i / 18, 0.85) * 0.68, 0.038, 0.09 + Math.random() * 0.1, {
        f0: 2100 + Math.random() * 3800,
        q: 2.8,
        wet: 0.28,
      });
    }
    return true;
  }

  if (kind === 'burst') {
    // Classic Hearthstone pack explosion into the tavern board!
    const best = clamp(Math.floor(tier), 0, 4);
    timpaniHit(api, t, HS_NOTE.D3, 0.68, 0.56 + best * 0.04);
    woodKnock(api, t, { pitch: 145, body: 54, dur: 0.18, vol: 0.36, click: 0.14, wet: 0.32 });
    api.hiss(t, 0.52, 0.21, { type: 'highpass', f0: 520, f1: 7200, attack: 0.025, wet: 0.48 });
    api.hiss(t, 0.28, 0.19, { type: 'lowpass', f0: 2800, f1: 180, wet: 0.3 });
    tavernBrass(api, HS_NOTE.D4, t + 0.03, 0.52, 0.055 + best * 0.01, { attack: 0.03, brightness: 3.4 });
    tavernBrass(api, HS_NOTE.A4, t + 0.06, 0.58, 0.05 + best * 0.01, { attack: 0.035, brightness: 3.8 });
    const notes: readonly HsNoteName[] = ['D5', 'Fs5', 'A5', 'D6', 'Fs6'];
    notes.slice(0, 3 + Math.min(2, best)).forEach((n, i) => {
      tavernPluck(api, HS_NOTE[n], t + 0.04 + i * 0.045, 0.48, 0.054, 0.55);
    });
    if (best >= 2) {
      arcaneShimmer(api, t + 0.05, 0.58, 0.075 + best * 0.012, 1800, 7400);
    }
    return true;
  }

  if (kind === 'spreadDeal') {
    // Weighty Hearthstone card slap onto the wooden board + subtle ascending lute pitch
    const deg = [
      HS_NOTE.D5,
      HS_NOTE.E5,
      HS_NOTE.Fs5,
      HS_NOTE.A5,
      HS_NOTE.B5,
      HS_NOTE.D6,
      HS_NOTE.E6,
      HS_NOTE.Fs6,
      HS_NOTE.A6,
      HS_NOTE.D7,
    ][Math.max(0, tier) % 10];
    api.hiss(t, 0.075, 0.072, {
      type: 'bandpass',
      f0: humanize(1050 + tier * 90, 0.04),
      f1: humanize(2800 + tier * 130, 0.04),
      q: 1.2,
      attack: 0.005,
      wet: 0.16,
    });
    woodKnock(api, t + 0.018, { pitch: 225 + (tier % 5) * 14, body: 96, dur: 0.06, vol: 0.19, click: 0.09, wet: 0.18 });
    tavernPluck(api, deg * 0.5, t + 0.02, 0.14, 0.034, 0.25);
    return true;
  }

  if (kind === 'spreadTease') {
    // Glowing card-back hover aura telegraphing SR / SSR / UR before flipping
    if (tier === 2) {
      arcaneShimmer(api, t, 0.42, 0.068, 1600, 5200);
      tavernPluck(api, HS_NOTE.Fs5, t + 0.02, 0.46, 0.046, 0.62);
      tavernPluck(api, HS_NOTE.A5, t + 0.09, 0.52, 0.044, 0.66);
    } else if (tier === 3) {
      arcaneShimmer(api, t, 0.62, 0.088, 1400, 6800);
      tavernBrass(api, HS_NOTE.A4, t + 0.02, 0.68, 0.054, { attack: 0.09, brightness: 3.0 });
      tavernBrass(api, HS_NOTE.D5, t + 0.1, 0.72, 0.052, { attack: 0.09, brightness: 3.3 });
      tavernPluck(api, HS_NOTE.A5, t + 0.08, 0.62, 0.048, 0.68);
    } else if (tier >= 4) {
      timpaniHit(api, t, HS_NOTE.D3, 0.52, 0.24);
      arcaneShimmer(api, t, 0.85, 0.105, 1300, 8400);
      tavernChoir(api, [HS_NOTE.D4, HS_NOTE.A4, HS_NOTE.Fs5], t + 0.04, 1.0, 0.056);
      tavernBrass(api, HS_NOTE.D5, t + 0.05, 0.82, 0.06, { attack: 0.1, brightness: 3.6 });
    }
    return true;
  }

  if (kind === 'spreadCharge') {
    // Dramatic Hearthstone pre-flip anticipation swell!
    if (tier === 2) {
      arcaneShimmer(api, t, 0.24, 0.085, 1300, 5600);
      api.tone('triangle', HS_NOTE.D4, HS_NOTE.D5, t, 0.22, 0.06, 0.42, 0.14);
      tavernPluck(api, HS_NOTE.A5, t + 0.06, 0.24, 0.044, 0.55);
    } else if (tier === 3) {
      arcaneShimmer(api, t, 0.46, 0.115, 1100, 7400);
      tavernBrass(api, HS_NOTE.A3, t, 0.44, 0.072, { attack: 0.24, brightness: 4.2 });
      tavernBrass(api, HS_NOTE.E4, t + 0.04, 0.4, 0.064, { attack: 0.22, brightness: 4.4 });
      for (let i = 0; i < 5; i++) {
        timpaniHit(api, t + i * 0.08, HS_NOTE.A2 * (1 + i * 0.06), 0.14, 0.14 + i * 0.05);
      }
    } else if (tier >= 4) {
      arcaneShimmer(api, t, 0.72, 0.135, 950, 9200);
      tavernChoir(api, [HS_NOTE.A3, HS_NOTE.E4, HS_NOTE.A4], t, 0.78, 0.068);
      tavernBrass(api, HS_NOTE.A3, t, 0.7, 0.08, { attack: 0.42, brightness: 4.8 });
      tavernBrass(api, HS_NOTE.A4, t + 0.08, 0.62, 0.076, { attack: 0.36, brightness: 5.0 });
      for (let i = 0; i < 7; i++) {
        timpaniHit(api, t + i * 0.09, HS_NOTE.A2 * (1 + i * 0.05), 0.16, 0.16 + i * 0.05);
      }
    }
    return true;
  }

  if (kind === 'spreadFlip') {
    const rTier = tier % 10;
    const slot = Math.floor(tier / 10);
    playRarityFanfare(api, t, rTier, slot, true);
    return true;
  }

  if (kind === 'reveal') {
    playRarityFanfare(api, t, clamp(Math.floor(tier), 0, 4), 0, false);
    return true;
  }

  if (kind === 'spreadFinale') {
    if (tier === 2) {
      tavernBrass(api, HS_NOTE.D5, t, 0.75, 0.052, { attack: 0.04, brightness: 3.4 });
      tavernPluck(api, HS_NOTE.Fs6, t + 0.04, 0.72, 0.045, 0.62);
    } else if (tier === 3) {
      timpaniHit(api, t, HS_NOTE.D3, 0.65, 0.36);
      tavernBrass(api, HS_NOTE.D5, t, 1.05, 0.072, { attack: 0.04, brightness: 4.2 });
      tavernBrass(api, HS_NOTE.A5, t + 0.04, 1.15, 0.068, { attack: 0.04, brightness: 4.5 });
      cymbalCrash(api, t + 0.02, 0.8, 0.048, 0.03);
    } else if (tier >= 4) {
      timpaniHit(api, t, HS_NOTE.D3, 0.85, 0.46);
      tavernChoir(api, [HS_NOTE.D4, HS_NOTE.A4, HS_NOTE.Fs5], t, 1.4, 0.058);
      tavernBrass(api, HS_NOTE.D5, t, 1.35, 0.08, { attack: 0.04, brightness: 4.8 });
      tavernBrass(api, HS_NOTE.Fs5, t + 0.04, 1.4, 0.074, { attack: 0.04, brightness: 4.9 });
      tavernBrass(api, HS_NOTE.D6, t + 0.08, 1.5, 0.072, { attack: 0.04, brightness: 5.1 });
      cymbalCrash(api, t + 0.02, 1.1, 0.062, 0.03);
    }
    return true;
  }

  if (kind === 'claim') {
    // Tavern reward bag / pack pouch landing + clinking gold coins + warm lute triad
    woodKnock(api, t, { pitch: 185, body: 74, dur: 0.14, vol: 0.34, click: 0.12, wet: 0.24 });
    coinClink(api, t + 0.03, 0.062, 1.0);
    coinClink(api, t + 0.095, 0.052, 1.12);
    tavernPluck(api, HS_NOTE.A5, t + 0.04, 0.34, 0.056, 0.45);
    tavernPluck(api, HS_NOTE.D6, t + 0.12, 0.44, 0.06, 0.5);
    tavernPluck(api, HS_NOTE.Fs6, t + 0.2, 0.62, 0.058, 0.55);
    return true;
  }

  if (kind === 'chestOpen') {
    // Heavy ironbound tavern chest unlatch + creaking lid pop + golden coin gleam
    stoneLatch(api, t, 390, 0.18);
    woodKnock(api, t + 0.022, { pitch: 175, body: 72, dur: 0.13, vol: 0.3, click: 0.11, wet: 0.26 });
    coinClink(api, t + 0.04, 0.062, 1.05);
    tavernBrass(api, HS_NOTE.D5, t + 0.04, 0.34, 0.05, { attack: 0.035, brightness: 3.4 });
    tavernPluck(api, HS_NOTE.Fs6, t + 0.085, 0.4, 0.054, 0.52);
    return true;
  }

  if (kind === 'chestPop') {
    const freq = chestComboFrequency(tier);
    const rank = Math.max(0, api.currentIntensity);
    woodKnock(api, t, { pitch: Math.min(340, 185 + Math.min(tier, 12) * 10), body: 84, dur: 0.08, vol: 0.2, click: 0.09 });
    coinClink(api, t + 0.01, 0.038 + Math.min(rank, 3) * 0.008, 0.92 + Math.min(tier, 10) * 0.025);
    tavernPluck(api, humanize(freq, 0.004), t + 0.012, 0.28, 0.058 + Math.min(rank, 3) * 0.008, 0.46);
    if (rank >= 2) api.bell(freq * 1.5, t + 0.036, 0.36, 0.034, 0.62);
    return true;
  }

  if (kind === 'chestLand') {
    const rank = Math.min(3, Math.max(0, tier));
    woodKnock(api, t, { pitch: 195 + rank * 12, body: 78, dur: 0.09, vol: 0.22, click: 0.09 });
    const landNote = [HS_NOTE.A5, HS_NOTE.D6, HS_NOTE.Fs6, HS_NOTE.A6][rank];
    tavernPluck(api, humanize(landNote, 0.004), t + 0.016, 0.24, 0.044 + rank * 0.008, 0.38);
    return true;
  }

  if (kind === 'packCatch') {
    const freq = chestComboFrequency(tier);
    const isFinale = api.currentIntensity >= 4;
    const rank = Math.min(3, Math.max(0, isFinale ? api.currentIntensity - 4 : api.currentIntensity));
    woodKnock(api, t, { pitch: 230, body: 105, dur: 0.065, vol: 0.16, click: 0.07 });
    tavernPluck(api, humanize(freq, 0.004), t + 0.01, 0.24, 0.048 + rank * 0.008, 0.42);
    if (rank >= 2) coinClink(api, t + 0.02, 0.036, 1.08);
    if (isFinale) {
      tavernBrass(api, HS_NOTE.D5, t + 0.04, 0.48, 0.052, { attack: 0.03, brightness: 3.6 });
      tavernPluck(api, HS_NOTE.A6, t + 0.07, 0.56, 0.036, 0.66);
    }
    return true;
  }

  if (kind === 'chestFinale') {
    timpaniHit(api, t, HS_NOTE.D3, 0.55, 0.32 + Math.min(tier, 3) * 0.06);
    tavernBrass(api, HS_NOTE.D5, t + 0.02, 0.82, 0.065, { attack: 0.035, brightness: 4.0 });
    tavernBrass(api, HS_NOTE.Fs5, t + 0.06, 0.9, 0.06, { attack: 0.035, brightness: 4.2 });
    if (tier >= 2) {
      tavernBrass(api, HS_NOTE.A5, t + 0.1, 1.05, 0.062, { attack: 0.04, brightness: 4.5 });
      cymbalCrash(api, t + 0.03, 0.68, 0.045, 0.03);
    }
    return true;
  }

  if (kind === 'levelUp' || kind === 'levelParty') {
    // Classic Hearthstone Quest Complete / Rank Up brass & timpani celebration!
    const grand = kind === 'levelParty';
    timpaniHit(api, t, HS_NOTE.D3, 0.65, 0.48);
    if (grand) timpaniHit(api, t + 0.78, HS_NOTE.D3, 0.85, 0.56);
    cymbalCrash(api, t + (grand ? 0.78 : 0.38), 1.25, 0.072, 0.02);
    const notes: readonly [HsNoteName, number, number][] = grand
      ? [
          ['A4', 0.02, 0.18],
          ['A4', 0.14, 0.16],
          ['D5', 0.26, 0.34],
          ['Fs5', 0.46, 0.22],
          ['E5', 0.58, 0.2],
          ['A5', 0.78, 1.35],
          ['D6', 0.82, 1.45],
        ]
      : [
          ['A4', 0.02, 0.18],
          ['D5', 0.14, 0.22],
          ['Fs5', 0.26, 0.24],
          ['A5', 0.38, 1.05],
          ['D6', 0.44, 1.15],
        ];
    for (const [n, at, dur] of notes) {
      tavernBrass(api, HS_NOTE[n], t + at, dur, 0.088, { attack: 0.035, brightness: 4.6 });
    }
    tavernChoir(api, [HS_NOTE.D4, HS_NOTE.A4, HS_NOTE.Fs5], t + (grand ? 0.74 : 0.34), grand ? 1.8 : 1.3, 0.056);
    (['D6', 'Fs6', 'A6', 'D7'] as const).forEach((n, i) => {
      tavernPluck(api, HS_NOTE[n], t + (grand ? 0.86 : 0.46) + i * 0.055, 0.72, 0.048, 0.72);
    });
    return true;
  }

  if (kind === 'trophyUnlock') {
    const prof = trophyStageProfile(tier);
    timpaniHit(api, t, HS_NOTE.D3, 0.45 + tier * 0.08, 0.28 + Math.min(tier, 4) * 0.05);
    coinClink(api, t + 0.015, 0.048, 1.02);
    prof.notes.forEach((n, i) => {
      const key = n as HsNoteName;
      const f = HS_NOTE[key] ?? HS_NOTE.D6;
      tavernPluck(api, f, t + i * prof.step, prof.decay, prof.baseVolume * 0.82, 0.58);
      if (i === prof.notes.length - 1 || (tier >= 2 && i >= prof.notes.length - 2)) {
        tavernBrass(api, f * 0.5, t + i * prof.step, prof.decay * 0.95, 0.068, { attack: 0.035, brightness: 4.2 });
      }
    });
    if (prof.sparkle) {
      cymbalCrash(api, t + 0.06, 0.8 + tier * 0.14, 0.048, 0.04);
      if (tier >= 3) tavernChoir(api, [HS_NOTE.D4, HS_NOTE.A4, HS_NOTE.Fs5], t + 0.08, 1.35, 0.054);
    }
    return true;
  }

  if (kind === 'flip') {
    api.hiss(t, 0.16, 0.08, { f0: humanize(520, 0.05), f1: humanize(2100, 0.05), q: 0.9, attack: 0.04, wet: 0.2 });
    woodKnock(api, t + 0.05, { pitch: 225, body: 102, dur: 0.065, vol: 0.16, click: 0.08, wet: 0.18 });
    return true;
  }

  if (kind === 'pop') {
    woodKnock(api, t, { pitch: 255, body: 95, dur: 0.085, vol: 0.22, click: 0.12, wet: 0.2 });
    return true;
  }

  if (kind === 'rise') {
    arcaneShimmer(api, t, 0.58, 0.095, 680, 4800);
    (['D5', 'Fs5', 'A5', 'D6'] as const).forEach((n, i) => tavernPluck(api, HS_NOTE[n], t + i * 0.1, 0.5, 0.052, 0.55));
    return true;
  }

  if (kind === 'charge') {
    arcaneShimmer(api, t, 0.72, 0.13, 920, 7800);
    tavernBrass(api, HS_NOTE.A3, t, 0.7, 0.08, { attack: 0.44, brightness: 4.5 });
    for (let i = 0; i < 6; i++) {
      timpaniHit(api, t + i * 0.105, HS_NOTE.A2 * (1 + i * 0.05), 0.16, 0.14 + i * 0.045);
    }
    return true;
  }

  if (kind === 'impact') {
    timpaniHit(api, t, HS_NOTE.D3, tier >= 4 ? 1.45 : 1.05, tier >= 4 ? 0.72 : 0.58);
    timpaniHit(api, t + 0.015, HS_NOTE.D2, 1.15, 0.46);
    cymbalCrash(api, t, 1.1, 0.085, 0.015);
    tavernBrass(api, HS_NOTE.D4, t + 0.02, 1.25, 0.082, { attack: 0.04, brightness: 4.2 });
    return true;
  }

  if (kind === 'swell') {
    arcaneShimmer(api, t, 1.35, 0.08 + tier * 0.01, 420, 2600);
    tavernChoir(api, [HS_NOTE.D3, HS_NOTE.A3, HS_NOTE.D4, HS_NOTE.Fs4], t, 1.7, 0.048);
    return true;
  }

  if (kind === 'roll') {
    for (let i = 0; i < 20; i++) {
      const k = i / 19;
      timpaniHit(api, t + Math.pow(k, 0.82) * 1.45, HS_NOTE.A2 * (1 + k * 0.18), 0.18, 0.09 + k * 0.24);
    }
    arcaneShimmer(api, t, 1.55, 0.09, 420, 2800);
    return true;
  }

  if (kind === 'urIntro') {
    arcaneShimmer(api, t, 0.55, 0.15, 1100, 8600);
    timpaniHit(api, t + 0.34, HS_NOTE.D3, 1.25, 0.5);
    tavernChoir(api, [HS_NOTE.D3, HS_NOTE.A3, HS_NOTE.D4, HS_NOTE.Fs4, HS_NOTE.A4], t + 0.34, 2.3, 0.072);
    tavernBrass(api, HS_NOTE.A4, t + 0.38, 1.1, 0.078, { attack: 0.12, brightness: 4.0 });
    tavernBrass(api, HS_NOTE.D5, t + 0.72, 1.35, 0.086, { attack: 0.12, brightness: 4.5 });
    const run: readonly HsNoteName[] = ['D5', 'E5', 'Fs5', 'A5', 'Cs6', 'D6', 'E6', 'Fs6', 'A6', 'D7'];
    run.forEach((n, i) => tavernPluck(api, HS_NOTE[n], t + 0.58 + i * 0.052, 0.58, 0.048, 0.72));
    return true;
  }

  if (kind === 'urBuild') {
    const waves = [0, 0.72, 1.32, 1.78];
    const horns: readonly HsNoteName[] = ['D4', 'Fs4', 'A4', 'D5'];
    waves.forEach((w, k) => {
      arcaneShimmer(api, t + w, 0.85, 0.09 + k * 0.035, 450 + k * 240, 3200 + k * 1400);
      timpaniHit(api, t + w + 0.42, HS_NOTE.D3 * (1 + k * 0.08), 0.78, 0.34 + k * 0.14);
      tavernBrass(api, HS_NOTE[horns[k]], t + w + 0.08, 0.95, 0.068 + k * 0.012, {
        attack: 0.18,
        brightness: 3.6 + k * 0.45,
      });
    });
    tavernChoir(api, [HS_NOTE.D4, HS_NOTE.A4, HS_NOTE.Fs5], t + 0.4, 2.1, 0.068);
    return true;
  }

  if (kind === 'urDrop') {
    playRarityFanfare(api, t, 4, 0, false);
    // Extended shimmering tail under the full UR showcase
    const up: readonly HsNoteName[] = ['D5', 'E5', 'Fs5', 'A5', 'Cs6', 'D6', 'Fs6', 'A6', 'D7'];
    for (let wave = 0; wave < 2; wave++) {
      const at = t + 1.4 + wave * 1.1;
      arcaneShimmer(api, at, 0.95, 0.075, 800, 5600);
      up.forEach((n, i) => tavernPluck(api, HS_NOTE[n], at + i * 0.048, 0.75, 0.04, 0.82));
      timpaniHit(api, at + 0.44, HS_NOTE.D3, 0.65, 0.32);
    }
    return true;
  }

  if (kind === 'urShimmer') {
    arcaneShimmer(api, t, 1.25, 0.095, 2800, 9200);
    for (let i = 0; i < 24; i++) {
      api.bell(2600 + Math.random() * 4800, t + Math.random() * 1.15, 0.25, 0.014, 0.86);
    }
    return true;
  }

  if (kind === 'urLand') {
    timpaniHit(api, t, HS_NOTE.D3, 1.15, 0.62);
    cymbalCrash(api, t, 1.4, 0.078, 0.018);
    tavernBrass(api, HS_NOTE.D5, t + 0.02, 1.65, 0.088, { attack: 0.04, brightness: 4.8 });
    tavernBrass(api, HS_NOTE.A5, t + 0.06, 1.75, 0.08, { attack: 0.04, brightness: 5.0 });
    tavernChoir(api, [HS_NOTE.D4, HS_NOTE.A4, HS_NOTE.Fs5, HS_NOTE.D5], t + 0.04, 2.2, 0.068);
    return true;
  }

  if (kind === 'giftArrive') {
    // Cozy tavern bell + warm lute welcome
    coinClink(api, t, 0.055, 0.86);
    tavernPluck(api, HS_NOTE.A5, t + 0.04, 0.36, 0.052, 0.56);
    tavernPluck(api, HS_NOTE.D6, t + 0.12, 0.48, 0.056, 0.65);
    return true;
  }

  if (kind === 'giftOpen') {
    const gTier = clamp(Math.floor(tier), 0, 4);
    woodKnock(api, t, { pitch: 220, body: 88, dur: 0.11, vol: 0.24, click: 0.11, wet: 0.28 });
    playRarityFanfare(api, t + 0.04, gTier, 0, true);
    return true;
  }

  if (kind === 'famousCue') {
    tavernBrass(api, HS_NOTE.A5, t, 0.42, 0.05, { attack: 0.03, brightness: 4.0 });
    tavernPluck(api, HS_NOTE.E6, t + 0.02, 0.55, 0.048, 0.62);
    tavernPluck(api, HS_NOTE.A6, t + 0.08, 0.68, 0.044, 0.68);
    return true;
  }

  if (kind === 'pityPulse') {
    const high = tier >= 3;
    timpaniHit(api, t, high ? HS_NOTE.D2 : HS_NOTE.G2, 0.22, high ? 0.26 : 0.19);
    timpaniHit(api, t + 0.14, high ? HS_NOTE.D2 * 1.08 : HS_NOTE.G2 * 1.08, 0.26, high ? 0.32 : 0.22);
    arcaneShimmer(api, t + 0.04, 0.38, high ? 0.055 : 0.038, 1800, 6400);
    return true;
  }

  if (kind === 'supplyReady') {
    coinClink(api, t, 0.055, 1.0);
    tavernPluck(api, HS_NOTE.A5, t + 0.03, 0.38, 0.056, 0.54);
    tavernPluck(api, HS_NOTE.D6, t + 0.12, 0.48, 0.06, 0.6);
    tavernPluck(api, HS_NOTE.Fs6, t + 0.21, 0.62, 0.054, 0.66);
    return true;
  }

  if (kind === 'speedToggle') {
    stoneLatch(api, t, tier >= 1 ? 390 : 250, 0.16);
    if (tier >= 1) {
      tavernPluck(api, HS_NOTE.D5, t + 0.02, 0.18, 0.05, 0.35);
      tavernPluck(api, HS_NOTE.A5, t + 0.065, 0.26, 0.052, 0.42);
    } else {
      tavernPluck(api, HS_NOTE.A5, t + 0.02, 0.18, 0.046, 0.35);
      tavernPluck(api, HS_NOTE.D5, t + 0.065, 0.24, 0.044, 0.38);
    }
    return true;
  }

  if (kind === 'cell') {
    const step = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21][Math.max(0, tier) % 10];
    const f = humanize(587.33 * Math.pow(2, step / 12), 0.004);
    woodKnock(api, t, { pitch: 240, body: 110, dur: 0.04, vol: 0.09, click: 0.04, wet: 0.14 });
    tavernPluck(api, f, t + 0.006, 0.22, 0.042, 0.38);
    return true;
  }

  if (kind === 'bloop') {
    const f = [HS_NOTE.D5, HS_NOTE.E5, HS_NOTE.Fs5, HS_NOTE.A5, HS_NOTE.B5][Math.floor(Math.random() * 5)] * (1 + tier * 0.04);
    tavernPluck(api, f, t, 0.22, 0.05, 0.42);
    return true;
  }

  if (kind === 'shutter') {
    stoneLatch(api, t, 360, 0.18);
    stoneLatch(api, t + 0.048, 290, 0.14);
    return true;
  }

  if (kind === 'contemporaryEncounter') {
    tavernPluck(api, HS_NOTE.A5, t, 0.72, 0.046, 0.68);
    tavernPluck(api, HS_NOTE.E6, t + 0.08, 0.88, 0.042, 0.74);
    if (tier >= 2) tavernPluck(api, HS_NOTE.Fs6, t + 0.16, 0.8, 0.034, 0.78);
    return true;
  }

  if (kind === 'timeJump') {
    const forward = tier >= 0;
    api.hiss(t, 0.18, 0.06, {
      type: 'bandpass',
      f0: forward ? 640 : 2200,
      f1: forward ? 2400 : 680,
      q: 1.25,
      attack: 0.02,
      wet: 0.4,
    });
    tavernPluck(api, forward ? HS_NOTE.D5 : HS_NOTE.A5, t + 0.02, 0.22, 0.044, 0.46);
    tavernPluck(api, forward ? HS_NOTE.A5 : HS_NOTE.D5, t + 0.085, 0.34, 0.042, 0.56);
    return true;
  }

  return false;
}
