import {
  normalizeHearthstoneManifest,
  resolveHearthstoneAnnouncerCandidates,
  resolveHearthstoneSampleCandidates,
  type HearthstoneSampleManifest,
} from '@/core/audioMath';

export interface DecodedSample {
  buffer: AudioBuffer;
  gain: number;
}

const BASE_PATH = (() => {
  const base = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
  return (base.endsWith('/') ? base : `${base}/`) + 'sfx/hearthstone/';
})();

let manifestState: 'idle' | 'loading' | 'ready' | 'failed' = 'idle';
let manifest: HearthstoneSampleManifest = { files: {} };
let rawFileCache = new Map<string, ArrayBuffer>();
let decodedCtx: AudioContext | null = null;
let decodedBuffers = new Map<string, AudioBuffer>();
let decodingFiles = new Set<string>();
let bgmReadyListener: (() => void) | null = null;

export function setCustomHearthstoneBgmListener(cb: (() => void) | null): void {
  bgmReadyListener = cb;
}

function resetDecodedForContext(ctx: AudioContext): void {
  if (decodedCtx === ctx) return;
  decodedCtx = ctx;
  decodedBuffers = new Map();
  decodingFiles = new Set();
}

async function decodeFileForContext(ctx: AudioContext, relPath: string): Promise<void> {
  if (decodedCtx !== ctx || decodedBuffers.has(relPath) || decodingFiles.has(relPath)) return;
  decodingFiles.add(relPath);
  try {
    let raw = rawFileCache.get(relPath);
    if (!raw) {
      const res = await fetch(`${BASE_PATH}${encodeURI(relPath)}`, { cache: 'force-cache' });
      if (!res.ok) return;
      raw = await res.arrayBuffer();
      rawFileCache.set(relPath, raw);
    }
    if (decodedCtx !== ctx || (ctx.state as AudioContextState) === 'closed') return;
    // Clone the ArrayBuffer because decodeAudioData detaches its input buffer.
    const decoded = await ctx.decodeAudioData(raw.slice(0));
    if (decodedCtx !== ctx || (ctx.state as AudioContextState) === 'closed') return;
    decodedBuffers.set(relPath, decoded);
    if (manifest.files.bgm === relPath || manifest.files.tavern_bgm === relPath) {
      bgmReadyListener?.();
    }
  } catch {
    // Missing or unsupported custom audio file silently falls back to built-in Web Audio synthesis.
  } finally {
    decodingFiles.delete(relPath);
  }
}

function preloadConfiguredFiles(ctx: AudioContext): void {
  const uniquePaths = new Set(Object.values(manifest.files));
  for (const relPath of uniquePaths) {
    void decodeFileForContext(ctx, relPath);
  }
}

/**
 * Lazily loads `public/sfx/hearthstone/manifest.json` once and decodes any user-supplied
 * audio files into the active AudioContext. Zero 404s when `manifest.json` has empty `files`.
 */
export function primeHearthstoneSamples(ctx: AudioContext): void {
  if (!ctx || ctx.state === 'closed') return;
  resetDecodedForContext(ctx);

  if (manifestState === 'ready') {
    preloadConfiguredFiles(ctx);
    return;
  }
  if (manifestState !== 'idle') return;
  manifestState = 'loading';

  void fetch(`${BASE_PATH}manifest.json`, { cache: 'no-cache' })
    .then(async (res) => {
      if (!res.ok) {
        manifestState = 'failed';
        return;
      }
      const json = await res.json();
      manifest = normalizeHearthstoneManifest(json);
      manifestState = 'ready';
      if (decodedCtx && decodedCtx.state !== 'closed') {
        preloadConfiguredFiles(decodedCtx);
      }
    })
    .catch(() => {
      manifestState = 'failed';
    });
}

function lookupCandidates(ctx: AudioContext, candidates: readonly string[]): DecodedSample | null {
  if (manifestState !== 'ready' || decodedCtx !== ctx) return null;
  for (const key of candidates) {
    const relPath = manifest.files[key];
    if (!relPath) continue;
    const buffer = decodedBuffers.get(relPath);
    if (buffer) {
      return { buffer, gain: manifest.gains?.[key] ?? 1.0 };
    }
  }
  return null;
}

export function getHearthstoneSample(ctx: AudioContext, kind: string, tier = 0): DecodedSample | null {
  return lookupCandidates(ctx, resolveHearthstoneSampleCandidates(kind, tier));
}

export function getHearthstoneAnnouncer(ctx: AudioContext, kind: string, tier = 0): DecodedSample | null {
  const candidates = resolveHearthstoneAnnouncerCandidates(kind, tier);
  if (!candidates.length) return null;
  return lookupCandidates(ctx, candidates);
}

export function getHearthstoneBgmSample(ctx: AudioContext): DecodedSample | null {
  return lookupCandidates(ctx, ['bgm', 'tavern_bgm']);
}
