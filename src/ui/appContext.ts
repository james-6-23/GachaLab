import type { Person, ScreenName } from '@/types/game';
import type { SoundCue } from '@/render/audio';
import { savedPending } from '@/core/store';

export const byId = <T extends HTMLElement = HTMLElement>(id: string): T =>
  document.getElementById(id) as T;

export const motion =
  typeof matchMedia === 'function'
    ? matchMedia('(prefers-reduced-motion: reduce)')
    : ({ matches: false } as MediaQueryList);

export const mobileRender =
  typeof matchMedia === 'function' && typeof navigator !== 'undefined'
    ? matchMedia('(pointer:coarse)').matches ||
      /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
    : false;

export const renderDpr = (): number =>
  Math.min(
    devicePixelRatio || 1,
    mobileRender ? 1.25 : 2,
    Math.sqrt((mobileRender ? 1100000 : 3500000) / Math.max(1, innerWidth * innerHeight)),
  );

export function cachePut<K, V>(
  map: Map<K, V>,
  key: K,
  value: V,
  limit: number,
  dispose?: (v: V, k: K) => void,
): void {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > limit) {
    const k = map.keys().next().value as K;
    const v = map.get(k) as V;
    map.delete(k);
    dispose?.(v, k);
  }
}

export function cacheGet<K, V>(map: Map<K, V>, key: K): V | undefined {
  if (!map.has(key)) return undefined;
  const v = map.get(key);
  map.delete(key);
  map.set(key, v as V);
  return v;
}

export type ResultSource = 'home' | 'binder' | 'gift' | 'batch' | 'spread' | 'social';

export interface DialogOpenOptions {
  size?: 'default' | 'wide';
  headerExtra?: string;
  kind?: string;
  /** Prevent dismissing via Esc, backdrop click, or × button (e.g., mandatory sync conflict choice). */
  locked?: boolean;
  /** Optional selector inside #dialogBody to receive initial focus instead of #dialogTitle. */
  focusSelector?: string;
}

export interface GiftFromMeta {
  senderName: string;
  senderAvatarKey: string | null;
  message: string;
}

export interface CardHighlight {
  kind: 'milestone' | 'tracked' | 'rubbing' | 'birthday' | 'famous' | 'tier' | 'nation';
  label: string;
}

export interface SpreadSession {
  people: Person[];
  packKey: string;
  highlights: Map<string, CardHighlight>;
  revealed: boolean[];
  batch: boolean;
  isSummary?: boolean;
  summarySort?: 'rarity' | 'order';
  levelRange?: { from: number; to: number } | null;
  /** Summary of a run that chained every pack kind in stock. */
  allStock?: boolean;
  /** Optional blessing trigger callout for this spread wave (e.g. refund or +1 card). */
  blessingNote?: { tier: number; text: string } | null;
}

/** Shared mutable runtime state across presentation and UI modules (replaces closure globals). */
export const app = {
  screen: 'home' as ScreenName,
  viewed: null as Person | null,
  cardHistory: [] as Person[],
  resultSource: 'home' as ResultSource,
  binderReturn: null as string | null,
  socialPreviewReturn: null as (() => void) | null,
  giftFromMeta: null as GiftFromMeta | null,
  opening: false,
  packMessage: '',
  batchOpening: false,
  batchPackKey: null as string | null,
  /** True while a batch chains through every pack kind in stock instead of a single kind. */
  batchAllStock: false,
  batchRemainingLimit: null as number | null,
  batchHistory: [] as Person[],
  batchHighlights: new Map<string, CardHighlight>(),
  batchStartLevel: null as number | null,
  batchLevelBannerSeen: false,
  batchTimer: 0 as any,
  batchCue: null as SoundCue | null,
  spread: null as SpreadSession | null,
  spreadTimers: [] as Array<ReturnType<typeof setTimeout>>,
  swapping: false,
  chestBusy: false,
  binderMode: 'cards' as 'cards' | 'gallery' | 'famous' | 'themes' | 'timeline' | 'map',
  binderFilter: false,
  binderTier: null as number | null,
  binderSearch: '' as string,
  binderFamousOnly: false,
  binderRegion: '' as string,
  binderPage: 0,
  trophyStatus: 'all' as 'all' | 'near' | 'active' | 'done',
  trophyCategory: 'all' as 'all' | 'progress' | 'breadth' | 'stats' | 'habits',
  pending: savedPending() as Person | null,
  revealQueue: [] as Person[],
  revealTotal: 1,
  progress: 0,
  tearFrame: 0,
  grip: null as any,
  clickBlocked: false,
  pastName: '' as string,
  revealTimers: [] as Array<ReturnType<typeof setTimeout>>,
  chestIncoming: {} as Record<string, number>,
  chestEffectOwner: null as any,
  dockCharges: [] as Array<{ tier: number; from: string; label: string }>,
  trophyReady: false,
  labelWarmTimer: 0 as any,
  // Hooks registered by UI modules to break circular imports cleanly:
  hooks: {
    checkTrophies: (_quiet?: boolean): any => null,
    startLenticular: (_box: Element): void => {},
    clearTrophyText: (): void => {},
    cancelChestFlights: (): void => {},
    chestResetTex: (): void => {},
    renderTray: (): void => {},
    renderLevel: (): void => {},
    syncLevelShownFromSave: (): void => {},
    ensurePack3dReady: (): void => {},
    rerenderSpreadForLang: (): void => {},
    renderMarket: (): void => {},
    showMarket: (): void => {},
    renderWorkshop: (): void => {},
    showWorkshop: (): void => {},
    renderBlessing: (): void => {},
    invalidatePendingForBlessing: (): void => {},
    renderLeaderboard: (): void => {},
    showLeaderboard: (): void => {},
    openAccountDialog: (_tab?: 'login' | 'register'): void => {},
    showArchiveProfile: (): void => {},
    openPlayerProfile: (_userId: string, _tab?: 'overview' | 'binder' | 'gift'): void => {},
    openInbox: (_tab?: 'pending' | 'claimed' | 'sent'): void => {},
    openSendCardToFriend: (_cardKey: string): void => {},
    refreshInboxState: (): void => {},
    getPendingGiftCount: (): number => 0,
    marketFreeCount: (): number => 0,
    chestShown: (): number => 0,
    openChest: (): void => {},
    updateEmptyStockGuide: (): void => {},
    showLevelDiffDialog: (_from: number, _to: number): void => {},
    noteFastSkip: (): void => {},
    renderTrophies: (): void => {},
    renderBinder: (): void => {},
    paintBinderSort: (): void => {},
    renderPerson: (_p: Person, _source: ResultSource, _animate?: boolean, _cue?: SoundCue | null): void => {},
    renderSpread: (
      _people: Person[],
      _packKey: string,
      _highlights: Map<string, CardHighlight>,
      _batch?: boolean,
      _opts?: {
        isSummary?: boolean;
        levelRange?: { from: number; to: number } | null;
        blessingNote?: { tier: number; text: string } | null;
      },
    ): void => {},
    restoreSpread: (): void => {},
    clearSpread: (): void => {},
    isSpreadActive: (): boolean => false,
    isSpreadRevealing: (): boolean => false,
    revealAllSpread: (): void => {},
    openNextFromSpread: (_batch?: boolean): void => {},
    show: (_target: ScreenName): void => {},
    showTrophies: (): void => {},
    addCharge: (_tiers: number[]): void => {},
    dockToQueue: (): void => {},
    counters: (): void => {},
    openDialog: (
      _title: string,
      _html: string,
      _back?: (() => void) | null,
      _options?: DialogOpenOptions,
    ): void => {},
    updateMarketDot: (): void => {},
    createPending: (): void => {},
    prepareNext: (): void => {},
    setTear: (_value: number): void => {},
    glowTier: (): number => 0,
    trophyOnPack: (_packKey: string, _people: Person[]): void => {},
    trophyDay: (): void => {},
    trophyBump: (_field: string, _amount?: number): void => {},
    fitDock: (): void => {},
    recoverChargeFx: (): void => {},
    onChestContextLost: (): void => {},
    updateBaseBatchButton: (): void => {},
    waitForBatchCue: (_cue: SoundCue): void => {},
    batchVisualFinished: (_cue: SoundCue, _quick?: boolean): void => {},
    presentBatchCard: (_p: Person): void => {},
    stopBaseBatch: (): void => {},
    settleBatchHome: (_suppressDialog?: boolean): void => {},
    nextBanner: (): void => {},
  },
};
