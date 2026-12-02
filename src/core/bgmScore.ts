/**
 * Original procedural game soundtrack: "Sunlit Chronicle (星河漫步)"
 * Key: D Major (harmonically matched to every game SFX bell & fanfare)
 * Tempo: 104 BPM · 16 bars (256 sixteenth-note steps, ~36.9s seamless loop)
 */

export const BGM_BPM = 104;
export const BGM_BARS = 16;
export const BGM_STEPS_PER_BAR = 16;
export const BGM_TOTAL_STEPS = BGM_BARS * BGM_STEPS_PER_BAR;
/** Base 16th-note step duration in seconds. */
export const BGM_STEP_SEC = 60 / BGM_BPM / 4;

/** Frequencies (Hz) in D Major spanning bass (D2) through sparkling celesta (E6). */
export const BGM_FREQ = {
  D2: 73.42,
  E2: 82.41,
  Fs2: 92.5,
  G2: 98.0,
  A2: 110.0,
  B2: 123.47,
  Cs3: 138.59,
  D3: 146.83,
  E3: 164.81,
  Fs3: 185.0,
  G3: 196.0,
  A3: 220.0,
  B3: 246.94,
  Cs4: 277.18,
  D4: 293.66,
  E4: 329.63,
  Fs4: 369.99,
  G4: 392.0,
  A4: 440.0,
  B4: 493.88,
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
} as const;

export type BgmNoteName = keyof typeof BGM_FREQ;

export interface BgmLeadEvent {
  /** 16th-note step index within the bar [0..15]. */
  step: number;
  note: BgmNoteName;
  /** Duration in 16th-note steps. */
  dur: number;
  /** Relative velocity [0.5..1.0]. */
  vel?: number;
}

export interface BgmHalfBarHarmony {
  /** Root bass pitch for pizzicato bass. */
  bass: BgmNoteName;
  /** Warm 3-4 note felt chord voicing. */
  chord: readonly BgmNoteName[];
  /** Gentle 4-note kalimba/harp arpeggio sequence played on eighth-note grid. */
  arp: readonly BgmNoteName[];
}

export interface BgmBarScore {
  firstHalf: BgmHalfBarHarmony;
  secondHalf: BgmHalfBarHarmony;
  lead: readonly BgmLeadEvent[];
  /** Extra playful upbeat bass bounce on step 6 / step 14. */
  bouncingBass?: boolean;
}

const H = {
  Dmaj7: { bass: 'D2', chord: ['D3', 'Fs3', 'A3', 'Cs4'], arp: ['D4', 'A4', 'Fs4', 'Cs5'] },
  Dmaj9: { bass: 'D2', chord: ['D3', 'Fs3', 'A3', 'E4'], arp: ['D4', 'A4', 'E5', 'Fs4'] },
  D6: { bass: 'D2', chord: ['D3', 'Fs3', 'B3', 'A3'], arp: ['D4', 'Fs4', 'A4', 'B4'] },
  ACs: { bass: 'Cs3', chord: ['E3', 'A3', 'Cs4', 'E4'], arp: ['E4', 'A4', 'Cs5', 'A4'] },
  A6: { bass: 'A2', chord: ['E3', 'A3', 'Cs4', 'Fs4'], arp: ['E4', 'A4', 'Cs5', 'Fs4'] },
  A7sus4: { bass: 'A2', chord: ['E3', 'G3', 'A3', 'D4'], arp: ['E4', 'A4', 'D5', 'A4'] },
  A7: { bass: 'A2', chord: ['E3', 'G3', 'Cs4', 'E4'], arp: ['E4', 'G4', 'Cs5', 'A4'] },
  Bm7: { bass: 'B2', chord: ['D3', 'Fs3', 'A3', 'D4'], arp: ['D4', 'Fs4', 'A4', 'B4'] },
  Gmaj7: { bass: 'G2', chord: ['B2', 'D3', 'Fs3', 'B3'], arp: ['D4', 'G4', 'B4', 'Fs4'] },
  Fsm7: { bass: 'Fs2', chord: ['Cs3', 'E3', 'A3', 'Cs4'], arp: ['Cs4', 'Fs4', 'A4', 'E4'] },
  Em7: { bass: 'E2', chord: ['B2', 'D3', 'G3', 'B3'], arp: ['E4', 'G4', 'B4', 'D5'] },
} as const satisfies Record<string, BgmHalfBarHarmony>;

/** 16-bar cheerful A - A' - B - C progression in D Major. */
export const BGM_SCORE: readonly BgmBarScore[] = [
  // Section A (Bars 1–4): Bright sunlit discovery
  {
    firstHalf: H.Dmaj7,
    secondHalf: H.Dmaj7,
    lead: [
      { step: 0, note: 'Fs5', dur: 3, vel: 0.92 },
      { step: 3, note: 'A5', dur: 2, vel: 0.84 },
      { step: 6, note: 'B5', dur: 2, vel: 0.9 },
      { step: 8, note: 'A5', dur: 3, vel: 0.88 },
      { step: 12, note: 'Fs5', dur: 2, vel: 0.8 },
      { step: 14, note: 'E5', dur: 2, vel: 0.78 },
    ],
  },
  {
    firstHalf: H.ACs,
    secondHalf: H.ACs,
    lead: [
      { step: 0, note: 'E5', dur: 3, vel: 0.88 },
      { step: 4, note: 'A5', dur: 2, vel: 0.9 },
      { step: 6, note: 'Fs5', dur: 2, vel: 0.84 },
      { step: 8, note: 'E5', dur: 4, vel: 0.86 },
      { step: 12, note: 'Cs5', dur: 2, vel: 0.76 },
      { step: 14, note: 'E5', dur: 2, vel: 0.82 },
    ],
  },
  {
    firstHalf: H.Bm7,
    secondHalf: H.Bm7,
    lead: [
      { step: 0, note: 'D5', dur: 3, vel: 0.9 },
      { step: 3, note: 'Fs5', dur: 2, vel: 0.85 },
      { step: 6, note: 'A5', dur: 2, vel: 0.92 },
      { step: 8, note: 'B5', dur: 3, vel: 0.94 },
      { step: 12, note: 'A5', dur: 2, vel: 0.84 },
      { step: 14, note: 'Fs5', dur: 2, vel: 0.8 },
    ],
  },
  {
    firstHalf: H.Gmaj7,
    secondHalf: H.A7sus4,
    bouncingBass: true,
    lead: [
      { step: 0, note: 'G5', dur: 2, vel: 0.9 },
      { step: 2, note: 'Fs5', dur: 2, vel: 0.84 },
      { step: 4, note: 'E5', dur: 2, vel: 0.82 },
      { step: 6, note: 'D5', dur: 2, vel: 0.8 },
      { step: 8, note: 'E5', dur: 5, vel: 0.88 },
      { step: 14, note: 'Fs5', dur: 2, vel: 0.84 },
    ],
  },

  // Section A' (Bars 5–8): Cheerful bloom & smiling home cadence
  {
    firstHalf: H.Gmaj7,
    secondHalf: H.Gmaj7,
    lead: [
      { step: 0, note: 'B5', dur: 3, vel: 0.94 },
      { step: 3, note: 'A5', dur: 2, vel: 0.86 },
      { step: 6, note: 'G5', dur: 2, vel: 0.84 },
      { step: 8, note: 'Fs5', dur: 3, vel: 0.88 },
      { step: 12, note: 'D5', dur: 2, vel: 0.78 },
      { step: 14, note: 'E5', dur: 2, vel: 0.82 },
    ],
  },
  {
    firstHalf: H.Fsm7,
    secondHalf: H.Fsm7,
    lead: [
      { step: 0, note: 'Fs5', dur: 3, vel: 0.88 },
      { step: 4, note: 'A5', dur: 2, vel: 0.9 },
      { step: 6, note: 'B5', dur: 2, vel: 0.92 },
      { step: 8, note: 'A5', dur: 4, vel: 0.88 },
      { step: 12, note: 'Fs5', dur: 4, vel: 0.82 },
    ],
  },
  {
    firstHalf: H.Em7,
    secondHalf: H.A7,
    bouncingBass: true,
    lead: [
      { step: 0, note: 'G5', dur: 2, vel: 0.88 },
      { step: 2, note: 'A5', dur: 2, vel: 0.9 },
      { step: 4, note: 'B5', dur: 2, vel: 0.94 },
      { step: 6, note: 'A5', dur: 2, vel: 0.88 },
      { step: 8, note: 'G5', dur: 2, vel: 0.84 },
      { step: 10, note: 'Fs5', dur: 2, vel: 0.82 },
      { step: 12, note: 'E5', dur: 4, vel: 0.86 },
    ],
  },
  {
    firstHalf: H.Dmaj9,
    secondHalf: H.Dmaj7,
    lead: [
      { step: 0, note: 'D5', dur: 6, vel: 0.9 },
      { step: 8, note: 'Fs5', dur: 2, vel: 0.8 },
      { step: 10, note: 'A5', dur: 2, vel: 0.86 },
      { step: 12, note: 'D6', dur: 3, vel: 0.92 },
    ],
  },

  // Section B (Bars 9–12): Breezy skyward voyage bridge
  {
    firstHalf: H.Gmaj7,
    secondHalf: H.Gmaj7,
    lead: [
      { step: 0, note: 'B5', dur: 3, vel: 0.94 },
      { step: 3, note: 'D6', dur: 2, vel: 0.95 },
      { step: 6, note: 'B5', dur: 2, vel: 0.88 },
      { step: 8, note: 'A5', dur: 3, vel: 0.88 },
      { step: 12, note: 'G5', dur: 2, vel: 0.82 },
      { step: 14, note: 'Fs5', dur: 2, vel: 0.8 },
    ],
  },
  {
    firstHalf: H.A6,
    secondHalf: H.A7sus4,
    lead: [
      { step: 0, note: 'E5', dur: 3, vel: 0.86 },
      { step: 4, note: 'A5', dur: 2, vel: 0.9 },
      { step: 6, note: 'Cs6', dur: 2, vel: 0.92 },
      { step: 8, note: 'B5', dur: 4, vel: 0.9 },
      { step: 12, note: 'A5', dur: 4, vel: 0.84 },
    ],
  },
  {
    firstHalf: H.Fsm7,
    secondHalf: H.Bm7,
    lead: [
      { step: 0, note: 'A5', dur: 2, vel: 0.88 },
      { step: 2, note: 'Fs5', dur: 2, vel: 0.84 },
      { step: 4, note: 'E5', dur: 2, vel: 0.8 },
      { step: 6, note: 'Fs5', dur: 2, vel: 0.86 },
      { step: 8, note: 'D5', dur: 3, vel: 0.88 },
      { step: 12, note: 'Fs5', dur: 2, vel: 0.84 },
      { step: 14, note: 'B5', dur: 2, vel: 0.9 },
    ],
  },
  {
    firstHalf: H.Em7,
    secondHalf: H.A7,
    bouncingBass: true,
    lead: [
      { step: 0, note: 'A5', dur: 2, vel: 0.9 },
      { step: 2, note: 'G5', dur: 2, vel: 0.84 },
      { step: 4, note: 'Fs5', dur: 2, vel: 0.84 },
      { step: 6, note: 'G5', dur: 2, vel: 0.86 },
      { step: 8, note: 'E5', dur: 5, vel: 0.88 },
      { step: 14, note: 'A5', dur: 2, vel: 0.86 },
    ],
  },

  // Section C (Bars 13–16): Joyful skipping chorus & seamless pickup back to Bar 1
  {
    firstHalf: H.Dmaj7,
    secondHalf: H.Dmaj9,
    lead: [
      { step: 0, note: 'Fs5', dur: 2, vel: 0.9 },
      { step: 2, note: 'A5', dur: 2, vel: 0.92 },
      { step: 4, note: 'B5', dur: 2, vel: 0.94 },
      { step: 6, note: 'D6', dur: 3, vel: 0.98 },
      { step: 10, note: 'Cs6', dur: 2, vel: 0.9 },
      { step: 12, note: 'B5', dur: 2, vel: 0.88 },
      { step: 14, note: 'A5', dur: 2, vel: 0.86 },
    ],
  },
  {
    firstHalf: H.Gmaj7,
    secondHalf: H.Gmaj7,
    lead: [
      { step: 0, note: 'B5', dur: 3, vel: 0.94 },
      { step: 4, note: 'D6', dur: 2, vel: 0.96 },
      { step: 6, note: 'E6', dur: 2, vel: 0.98 },
      { step: 8, note: 'D6', dur: 3, vel: 0.94 },
      { step: 12, note: 'B5', dur: 2, vel: 0.88 },
      { step: 14, note: 'A5', dur: 2, vel: 0.85 },
    ],
  },
  {
    firstHalf: H.Em7,
    secondHalf: H.A7,
    bouncingBass: true,
    lead: [
      { step: 0, note: 'G5', dur: 2, vel: 0.9 },
      { step: 2, note: 'Fs5', dur: 2, vel: 0.86 },
      { step: 4, note: 'E5', dur: 2, vel: 0.84 },
      { step: 6, note: 'G5', dur: 2, vel: 0.88 },
      { step: 8, note: 'Fs5', dur: 2, vel: 0.88 },
      { step: 10, note: 'E5', dur: 2, vel: 0.84 },
      { step: 12, note: 'Cs5', dur: 2, vel: 0.82 },
      { step: 14, note: 'E5', dur: 2, vel: 0.85 },
    ],
  },
  {
    firstHalf: H.D6,
    secondHalf: H.A7sus4,
    bouncingBass: true,
    lead: [
      { step: 0, note: 'D5', dur: 6, vel: 0.92 },
      { step: 8, note: 'A4', dur: 2, vel: 0.76 },
      { step: 10, note: 'B4', dur: 2, vel: 0.8 },
      { step: 12, note: 'D5', dur: 2, vel: 0.85 },
      { step: 14, note: 'E5', dur: 2, vel: 0.9 },
    ],
  },
];

/**
 * Returns the gentle swing offset (seconds) for a given 16th-note step within a bar.
 * Odd-numbered eighth off-beats (steps 2, 6, 10, 14) get a light +14ms playful bounce.
 */
export function bgmStepSwingOffset(stepInBar: number): number {
  const s = ((stepInBar % BGM_STEPS_PER_BAR) + BGM_STEPS_PER_BAR) % BGM_STEPS_PER_BAR;
  return s % 4 === 2 ? BGM_STEP_SEC * 0.1 : 0;
}

export function bgmBarAtStep(globalStep: number): { bar: BgmBarScore; barIdx: number; stepInBar: number } {
  const norm = ((Math.floor(globalStep) % BGM_TOTAL_STEPS) + BGM_TOTAL_STEPS) % BGM_TOTAL_STEPS;
  const barIdx = Math.floor(norm / BGM_STEPS_PER_BAR);
  return { bar: BGM_SCORE[barIdx], barIdx, stepInBar: norm % BGM_STEPS_PER_BAR };
}
