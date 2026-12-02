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
}

const PREFS_KEY = 'gachalab-prefs-1';

const DEFAULT_PREFS: UserPrefs = {
  fastMode: false,
  multiCardSpread: true,
  keepHighCeremony: true,
  skipBatchConfirm: false,
  skipCount: 0,
  fastTipSeen: false,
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
