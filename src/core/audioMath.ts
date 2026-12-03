import { clamp } from '@/core/rng';

/** Maximum left/right stereo pan magnitude so headphones stay natural and non-fatiguing. */
export const MAX_STEREO_PAN = 0.45;

/**
 * Maps an element's horizontal center X within the viewport to a gentle stereo pan [-maxPan, +maxPan].
 */
export function panFromX(centerX: number, viewportWidth: number, maxPan = MAX_STEREO_PAN): number {
  if (!Number.isFinite(centerX) || !Number.isFinite(viewportWidth) || viewportWidth <= 0) return 0;
  const norm = clamp(centerX / viewportWidth, 0, 1) * 2 - 1;
  return clamp(norm * maxPan, -maxPan, maxPan);
}

/**
 * Applies subtle symmetric randomization around `value` to prevent mechanical repetition fatigue.
 */
export function humanize(value: number, amount = 0.035, rand = Math.random): number {
  if (!Number.isFinite(value) || amount <= 0) return value;
  return value * (1 + (rand() * 2 - 1) * amount);
}

/** Ascending D-major pentatonic scale (Hz) for exhilarating chest-fountain & market-cascade combos. */
const CHEST_COMBO_SCALE_HZ = [
  587.33, // D5
  659.25, // E5
  739.99, // F#5
  880.0, // A5
  987.77, // B5
  1174.66, // D6
  1318.51, // E6
  1479.98, // F#6
  1760.0, // A6
  1975.53, // B6
  2349.32, // D7
] as const;

/**
 * Returns an ascending pentatonic pitch (Hz) for consecutive chest launches / bulk claims.
 * Past the top of the 2-octave scale, shimmers gracefully across the top three notes so huge
 * batches never become painfully shrill.
 */
export function chestComboFrequency(comboIndex: number): number {
  const idx = Math.max(0, Math.floor(comboIndex));
  if (idx < CHEST_COMBO_SCALE_HZ.length) return CHEST_COMBO_SCALE_HZ[idx];
  const top = CHEST_COMBO_SCALE_HZ.length;
  return CHEST_COMBO_SCALE_HZ[top - 3 + ((idx - top) % 3)];
}

export interface TrophyStageAudioProfile {
  notes: readonly string[];
  step: number;
  baseVolume: number;
  decay: number;
  padNotes?: readonly string[];
  sparkle: boolean;
}

const TROPHY_STAGE_PROFILES: readonly TrophyStageAudioProfile[] = [
  {
    // Stage 0 (N / Bronze): crisp 3-note rising medallion chime
    notes: ['A5', 'D6', 'Fs6'],
    step: 0.068,
    baseVolume: 0.068,
    decay: 0.55,
    sparkle: false,
  },
  {
    // Stage 1 (R / Silver): bright 4-note silver bell flourish
    notes: ['D5', 'A5', 'D6', 'A6'],
    step: 0.062,
    baseVolume: 0.074,
    decay: 0.72,
    sparkle: false,
  },
  {
    // Stage 2 (SR / Amethyst): lush 5-note arpeggio over warm triad pad
    notes: ['D5', 'Fs5', 'A5', 'D6', 'Fs6'],
    step: 0.056,
    baseVolume: 0.08,
    decay: 0.92,
    padNotes: ['D4', 'A4', 'Fs5'],
    sparkle: true,
  },
  {
    // Stage 3 (SSR / Gold): radiant 6-note golden fanfare
    notes: ['D5', 'Fs5', 'A5', 'Cs6', 'E6', 'A6'],
    step: 0.052,
    baseVolume: 0.086,
    decay: 1.15,
    padNotes: ['D3', 'A3', 'D4', 'Fs4', 'A4'],
    sparkle: true,
  },
  {
    // Stage 4 (UR / Prismatic): grand 7-note crowning chord & starlight shimmer
    notes: ['D5', 'E5', 'Fs5', 'A5', 'D6', 'Fs6', 'D7'],
    step: 0.048,
    baseVolume: 0.092,
    decay: 1.45,
    padNotes: ['D3', 'A3', 'D4', 'Fs4', 'A4', 'Cs5'],
    sparkle: true,
  },
];

/** Returns the musical synthesis profile for a trophy unlock grade (0..4). */
export function trophyStageProfile(grade: number): TrophyStageAudioProfile {
  const idx = clamp(Math.floor(grade), 0, TROPHY_STAGE_PROFILES.length - 1);
  return TROPHY_STAGE_PROFILES[idx];
}

export const CULTURE_SOUND_KEYS = [
  'prehistoric',
  'egypt_mideast',
  'east_asia',
  'south_asia',
  'europe_classic',
  'africa_americas',
  'modern',
] as const;

export type CultureSoundKey = (typeof CULTURE_SOUND_KEYS)[number];

/**
 * Classifies a historical/ordinary human card into a distinct acoustic culture/era signature.
 * Uses year boundaries for prehistoric (< -3000) and modern (>= 1850), and regional musical
 * traditions in between.
 */
export function cultureSoundKey(input: { year: number; region?: string }): CultureSoundKey {
  if (input.year < -3000) return 'prehistoric';
  if (input.year >= 1850) return 'modern';
  const region = input.region ?? '';
  if (region === '北非' || region === '西亚') return 'egypt_mideast';
  if (region === '东亚' || region === '东南亚') return 'east_asia';
  if (region === '南亚') return 'south_asia';
  if (region === '欧洲') return 'europe_classic';
  return 'africa_americas';
}

export function cultureSoundIndex(input: { year: number; region?: string }): number {
  return CULTURE_SOUND_KEYS.indexOf(cultureSoundKey(input));
}

export interface HearthstoneSampleManifest {
  /** Mapping from slot key (e.g. "legendary", "burst", "legendary_vo", "bgm") to relative filename under public/sfx/hearthstone/. */
  files: Record<string, string>;
  /** Optional per-slot playback gain multiplier (0.05..2.0, defaults to 1.0). */
  gains?: Record<string, number>;
}

const RARITY_SLOT_NAMES = ['common', 'rare', 'epic', 'legendary', 'golden_legendary'] as const;

/**
 * Normalizes a custom sample manifest JSON object, filtering out unsafe paths or invalid values.
 */
export function normalizeHearthstoneManifest(raw: unknown): HearthstoneSampleManifest {
  if (!raw || typeof raw !== 'object') return { files: {} };
  const obj = raw as Record<string, unknown>;
  const rawFiles = obj.files && typeof obj.files === 'object' ? (obj.files as Record<string, unknown>) : {};
  const files: Record<string, string> = {};
  for (const [k, v] of Object.entries(rawFiles)) {
    if (typeof v !== 'string') continue;
    const trimmed = v.trim();
    // Reject empty paths, directory traversal, or absolute external URLs
    if (!trimmed || trimmed.includes('..') || trimmed.startsWith('/') || /^[a-z]+:/i.test(trimmed)) continue;
    files[k] = trimmed;
  }
  const gains: Record<string, number> = {};
  if (obj.gains && typeof obj.gains === 'object') {
    for (const [k, v] of Object.entries(obj.gains as Record<string, unknown>)) {
      if (typeof v === 'number' && Number.isFinite(v)) {
        gains[k] = clamp(v, 0.05, 2.0);
      }
    }
  }
  return Object.keys(gains).length ? { files, gains } : { files };
}

/**
 * Returns ordered candidate override slot keys for a given (kind, tier) SFX event.
 * Most specific key comes first, followed by intuitive Hearthstone semantic aliases.
 */
export function resolveHearthstoneSampleCandidates(kind: string, tier = 0): string[] {
  const effectiveTier = kind === 'spreadFlip' ? Math.max(0, tier % 10) : Math.max(0, Math.floor(tier));
  const raritySlot = RARITY_SLOT_NAMES[clamp(effectiveTier, 0, RARITY_SLOT_NAMES.length - 1)];
  const out: string[] = [];
  const push = (k: string) => {
    if (k && !out.includes(k)) out.push(k);
  };

  if (kind === 'reveal' || kind === 'spreadFlip' || kind === 'giftOpen') {
    push(`${kind}_${effectiveTier}`);
    push(raritySlot);
    if (effectiveTier === 4) push('legendary');
    push(kind);
    return out;
  }

  if (kind === 'urDrop') {
    push('urDrop');
    push('golden_legendary');
    push('legendary');
    return out;
  }

  if (kind === 'spreadTease' || kind === 'spreadCharge') {
    push(`${kind}_${effectiveTier}`);
    push(`hover_${raritySlot}`);
    push(kind);
    return out;
  }

  if (kind === 'burst') {
    push(`burst_${effectiveTier}`);
    push('pack_open');
    push('pack_burst');
    push('burst');
    return out;
  }

  if (kind === 'tear') {
    push('tear');
    push('pack_tear');
    return out;
  }

  if (kind === 'tick') {
    push('tick');
    push('ui_click');
    return out;
  }

  if (kind === 'nav') {
    push('nav');
    push('ui_nav');
    return out;
  }

  if (kind === 'spreadDeal') {
    push('spreadDeal');
    push('card_deal');
    return out;
  }

  if (kind === 'levelUp' || kind === 'levelParty' || kind === 'trophyUnlock') {
    push(`${kind}_${effectiveTier}`);
    push(kind);
    push('quest_complete');
    return out;
  }

  push(`${kind}_${effectiveTier}`);
  push(kind);
  return out;
}

/**
 * Returns ordered candidate Innkeeper announcer voiceover slot keys layered on top of
 * rarity reveal SFX (e.g. "rare_vo", "epic_vo", "legendary_vo", "golden_legendary_vo").
 */
export function resolveHearthstoneAnnouncerCandidates(kind: string, tier = 0): string[] {
  if (kind !== 'reveal' && kind !== 'spreadFlip' && kind !== 'giftOpen' && kind !== 'urDrop') {
    return [];
  }
  const effectiveTier =
    kind === 'urDrop'
      ? 4
      : kind === 'spreadFlip'
        ? Math.max(0, tier % 10)
        : Math.max(0, Math.floor(tier));
  if (effectiveTier <= 0) return [];
  const raritySlot = RARITY_SLOT_NAMES[clamp(effectiveTier, 0, RARITY_SLOT_NAMES.length - 1)];
  const out = [`${raritySlot}_vo`, `announcer_${effectiveTier}`];
  if (effectiveTier === 4) out.push('legendary_vo', 'announcer_3');
  return out;
}
