export type SoundTheme = 'hearthstone' | 'chronicle';

export const SOUND_THEMES: readonly SoundTheme[] = ['hearthstone', 'chronicle'] as const;

export function isSoundTheme(value: unknown): value is SoundTheme {
  return value === 'hearthstone' || value === 'chronicle';
}

export interface UserPrefs {
  /** Faster tear, pack fly-out, card flip, and batch cadence. */
  fastMode: boolean;
  /** Lay out multi-card packs (3/5/10 cards) flat on screen and reveal one by one. */
  multiCardSpread: boolean;
  /** Keep full dramatic SSR/UR celebration even while Fast Mode is enabled. */
  keepHighCeremony: boolean;
  /** Skip confirmation dialog when batch-opening multiple packs. */
  skipBatchConfirm: boolean;
  /** Number of times the user skipped reveal animations while in standard mode. */
  skipCount: number;
  /** Whether the fast-mode discovery hint has already been shown/dismissed. */
  fastTipSeen: boolean;
  /** Whether the procedural background music track is enabled. */
  music: boolean;
  /** Whether sound effects are enabled (device-local preference). */
  sound: boolean;
  /** Audio pack theme: Hearthstone tavern-style brass/wood SFX+BGM or classic Starlight Chronicle. */
  soundTheme: SoundTheme;
}

const PREFS_KEY = 'gachalab-prefs-1';

const DEFAULT_PREFS: UserPrefs = {
  fastMode: false,
  multiCardSpread: true,
  keepHighCeremony: true,
  skipBatchConfirm: false,
  skipCount: 0,
  fastTipSeen: false,
  music: true,
  sound: true,
  soundTheme: 'hearthstone',
};

function loadPrefs(): UserPrefs {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_PREFS };
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_PREFS };
    return {
      fastMode: typeof parsed.fastMode === 'boolean' ? parsed.fastMode : DEFAULT_PREFS.fastMode,
      multiCardSpread:
        typeof parsed.multiCardSpread === 'boolean' ? parsed.multiCardSpread : DEFAULT_PREFS.multiCardSpread,
      keepHighCeremony:
        typeof parsed.keepHighCeremony === 'boolean' ? parsed.keepHighCeremony : DEFAULT_PREFS.keepHighCeremony,
      skipBatchConfirm:
        typeof parsed.skipBatchConfirm === 'boolean' ? parsed.skipBatchConfirm : DEFAULT_PREFS.skipBatchConfirm,
      skipCount: Number.isInteger(parsed.skipCount) && parsed.skipCount >= 0 ? parsed.skipCount : DEFAULT_PREFS.skipCount,
      fastTipSeen: typeof parsed.fastTipSeen === 'boolean' ? parsed.fastTipSeen : DEFAULT_PREFS.fastTipSeen,
      music: typeof parsed.music === 'boolean' ? parsed.music : DEFAULT_PREFS.music,
      sound: typeof parsed.sound === 'boolean' ? parsed.sound : DEFAULT_PREFS.sound,
      soundTheme: isSoundTheme(parsed.soundTheme) ? parsed.soundTheme : DEFAULT_PREFS.soundTheme,
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export const prefs: UserPrefs = loadPrefs();

export function syncPrefsClasses(): void {
  if (typeof document === 'undefined') return;
  document.documentElement.classList.toggle('fast-mode', prefs.fastMode);
}

export function savePrefs(patch?: Partial<UserPrefs>): void {
  if (patch) Object.assign(prefs, patch);
  syncPrefsClasses();
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {}
  if (typeof document !== 'undefined') {
    document.dispatchEvent(new Event('prefschange'));
  }
}

/** Convenience helper: true when Fast Mode is active. */
export const isFastMode = (): boolean => prefs.fastMode;

export const CHEST_FLIGHT_NORMAL_MS = 1700;
export const CHEST_GAP_NORMAL_MS = 500;

/**
 * Duration (ms) for a single pack flying out of the level chest to its destination.
 * Standard mode preserves the original 1700ms cadence; Fast Mode speeds it up ~4x while
 * giving gold-tier (tier >= 3) packs a crisp highlight when keepHighCeremony is enabled.
 */
export function chestFlightDuration(
  tier: number,
  fast = prefs.fastMode,
  keepHigh = prefs.keepHighCeremony,
): number {
  if (!fast) return CHEST_FLIGHT_NORMAL_MS;
  return tier >= 3 && keepHigh ? 640 : 420;
}

/**
 * Delay (ms) between consecutive chest launches during a multi-chest claim.
 * In Fast Mode, larger queues accelerate progressively into a rapid-fire fountain.
 */
export function chestLaunchGap(remainingQueue: number, fast = prefs.fastMode): number {
  if (!fast) return CHEST_GAP_NORMAL_MS;
  if (remainingQueue >= 15) return 45;
  if (remainingQueue >= 8) return 65;
  if (remainingQueue >= 4) return 90;
  return 120;
}

/** Duration (ms) that the level chest lid stays popped open per launch. */
export function chestLidPopDuration(fast = prefs.fastMode): number {
  return fast ? 150 : 500;
}
