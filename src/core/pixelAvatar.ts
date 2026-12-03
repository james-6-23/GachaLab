export const PIXEL_AVATAR_PREFIX = 'px:';
const PIXEL_AVATAR_REGEX = /^px:[a-z0-9_-]{4,32}$/i;

const BG_PALETTES: readonly [string, string, string][] = [
  ['#fde7c8', '#f6cf9e', '#ffffff'], // warm parchment
  ['#d8ecff', '#b2d8ff', '#ffffff'], // clear sky
  ['#e8dcff', '#cfb8ff', '#fff7cc'], // lavender dusk
  ['#d5f4e6', '#a8e6cb', '#ffffff'], // mint meadow
  ['#ffe0e9', '#ffc0d3', '#fff9d6'], // sakura rose
  ['#fff2b8', '#ffe078', '#ffffff'], // sunlit gold
  ['#2a2356', '#3d337a', '#ffe899'], // starry night
  ['#1d4e5a', '#2b6f7e', '#c8f7ec'], // deep teal
  ['#f7ded0', '#ebbca3', '#fffdf8'], // terracotta dawn
  ['#dde6f7', '#becfed', '#ffffff'], // winter cloud
];

const SKIN_TONES: readonly [string, string][] = [
  ['#f4d7bf', '#dfb497'],
  ['#ecc6a6', '#d2a282'],
  ['#e0b28c', '#c38f6d'],
  ['#d19f78', '#b27d5c'],
  ['#bc8966', '#9d6b4f'],
  ['#a57657', '#885a41'],
  ['#8e5e46', '#724838'],
  ['#784f3c', '#5e3b2e'],
];

const HAIR_COLORS: readonly [string, string][] = [
  ['#251b1a', '#3d2e2b'], // espresso
  ['#4e3427', '#6c4937'], // chestnut
  ['#8c5a36', '#b0784c'], // honey brown
  ['#d6a84c', '#f0cb73'], // golden blonde
  ['#a8422b', '#cc5c3d'], // ginger copper
  ['#3c2d6e', '#5a4699'], // royal violet
  ['#244c78', '#396ea8'], // ocean blue
  ['#b85478', '#dc779b'], // berry rose
  ['#d7dce6', '#eef2fa'], // silver white
  ['#2d5e4e', '#42806b'], // forest sage
];

const OUTFIT_COLORS: readonly [string, string, string][] = [
  ['#8e3b46', '#692731', '#f3d8a8'],
  ['#30567d', '#213d5c', '#e8d49c'],
  ['#3e705c', '#2a5041', '#f2e0ad'],
  ['#c47c38', '#965923', '#fff0c7'],
  ['#614a96', '#453270', '#ead8ff'],
  ['#3b3f4f', '#262936', '#dce0eb'],
  ['#b34e3e', '#863529', '#f7d8ab'],
  ['#2d7a78', '#1e5958', '#d4f5ee'],
  ['#995a7a', '#703d58', '#f7d9e6'],
  ['#6c7d47', '#4e5c32', '#eef2c9'],
];

function fnv1a(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function normalizeAvatarKey(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 48) return null;
  if (PIXEL_AVATAR_REGEX.test(trimmed)) return trimmed.toLowerCase();
  return null;
}

/** Generates a fresh random pixel avatar seed (`px:<8-hex>`), works in browser and Node. */
export function generateRandomAvatarSeed(): string {
  const bytes = new Uint8Array(4);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 4; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  let hex = '';
  for (const b of bytes) hex += b.toString(16).padStart(2, '0');
  return `${PIXEL_AVATAR_PREFIX}${hex}`;
}

/** Resolves a valid deterministic pixel avatar seed for any user (falls back to username hash). */
export function resolveAvatarSeed(avatarKey: string | null | undefined, username?: string | null): string {
  const valid = normalizeAvatarKey(avatarKey);
  if (valid) return valid;
  const fallback = (username ?? 'archivist').trim().toLowerCase() || 'archivist';
  return `${PIXEL_AVATAR_PREFIX}${fnv1a(fallback).toString(16).padStart(8, '0')}`;
}

interface PixelGrid {
  set: (x: number, y: number, color: string) => void;
  rect: (x: number, y: number, w: number, h: number, color: string) => void;
  toSvg: (sizeClass?: string, alt?: string) => string;
}

function createGrid(size = 16): PixelGrid {
  const cells: Array<string | null> = new Array(size * size).fill(null);
  const set = (x: number, y: number, color: string) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    cells[y * size + x] = color;
  };
  const rect = (x: number, y: number, w: number, h: number, color: string) => {
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) set(x + dx, y + dy, color);
    }
  };
  const toSvg = (sizeClass = '', alt = '') => {
    const rects: string[] = [];
    // Run-length encode horizontal pixel spans per row to keep SVG tiny & fast
    for (let y = 0; y < size; y++) {
      let x = 0;
      while (x < size) {
        const col = cells[y * size + x];
        if (!col) {
          x++;
          continue;
        }
        let run = 1;
        while (x + run < size && cells[y * size + x + run] === col) run++;
        rects.push(`<rect x="${x}" y="${y}" width="${run}" height="1" fill="${col}"/>`);
        x += run;
      }
    }
    const cls = sizeClass ? ` class="px-avatar-svg ${sizeClass}"` : ' class="px-avatar-svg"';
    const aria = alt ? ` role="img" aria-label="${alt.replace(/"/g, '&quot;')}"` : ' aria-hidden="true"';
    return `<svg${cls} viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"${aria}>${rects.join('')}</svg>`;
  };
  return { set, rect, toSvg };
}

/**
 * Renders a crisp, deterministic 16x16 chibi pixel character avatar SVG.
 * Pure & zero-dependency — shared across the game shell, leaderboard, and /admin.
 */
export function renderPixelAvatarSvg(
  avatarKey: string | null | undefined,
  username?: string | null,
  opts?: { className?: string; alt?: string },
): string {
  const seedStr = resolveAvatarSeed(avatarKey, username);
  const rng = mulberry32(fnv1a(seedStr));
  const pick = <T>(arr: readonly T[]): T => arr[Math.floor(rng() * arr.length)];

  const [bg1, bg2, spark] = pick(BG_PALETTES);
  const [skin, skinShade] = pick(SKIN_TONES);
  const [hair, hairHi] = pick(HAIR_COLORS);
  const [cloth, clothShade, trim] = pick(OUTFIT_COLORS);
  const hairStyle = Math.floor(rng() * 7);
  const eyeStyle = Math.floor(rng() * 5);
  const accessory = Math.floor(rng() * 8); // 0..3 none, 4..7 fun hat/crown/flower/glasses
  const hasBlush = rng() < 0.6;
  const outline = '#261a36';

  const g = createGrid(16);

  // 1. Background sky gradient + subtle checker/sparkle pixels
  g.rect(0, 0, 16, 10, bg1);
  g.rect(0, 10, 16, 6, bg2);
  g.set(1, 2, spark);
  g.set(14, 3, spark);
  if (rng() < 0.5) g.set(2, 13, spark);
  if (rng() < 0.5) g.set(13, 12, spark);

  // 2. Back hair layer for long / twin-bun / bob hairstyles
  if (hairStyle === 2) {
    // Long flowing hair behind shoulders
    g.rect(3, 5, 10, 8, hair);
    g.rect(2, 6, 12, 6, hair);
  } else if (hairStyle === 3) {
    // Twin buns / side puffs
    g.rect(1, 4, 3, 3, hair);
    g.rect(12, 4, 3, 3, hair);
    g.set(2, 4, hairHi);
    g.set(13, 4, hairHi);
  } else if (hairStyle === 4) {
    // Curly round halo hair
    g.rect(2, 3, 12, 7, hair);
    g.rect(3, 2, 10, 2, hair);
  }

  // 3. Shoulders & historical archivist outfit (rows 11..15)
  g.rect(4, 12, 8, 4, cloth);
  g.rect(3, 13, 10, 3, cloth);
  g.rect(3, 14, 2, 2, clothShade);
  g.rect(11, 14, 2, 2, clothShade);
  // Collar / scarf / medallion trim
  if (hairStyle % 2 === 0) {
    g.rect(6, 12, 4, 1, trim);
    g.rect(7, 13, 2, 2, trim);
  } else {
    g.rect(5, 12, 6, 2, trim);
    g.set(7, 14, trim);
  }
  // Neck
  g.rect(7, 11, 2, 1, skinShade);

  // 4. Head & ears (rows 4..11)
  g.rect(4, 5, 8, 6, skin);
  g.rect(5, 4, 6, 1, skin);
  g.rect(5, 11, 6, 1, skin);
  // Subtle jaw & ear shading
  g.set(3, 8, skinShade);
  g.set(12, 8, skinShade);
  g.rect(5, 11, 6, 1, skinShade);
  g.rect(6, 11, 4, 1, skin);

  // 5. Eyes, blush & mouth
  if (eyeStyle === 0) {
    // Classic bright eyes
    g.rect(5, 7, 2, 2, outline);
    g.rect(9, 7, 2, 2, outline);
    g.set(5, 7, '#ffffff');
    g.set(9, 7, '#ffffff');
  } else if (eyeStyle === 1) {
    // Cheerful crisp dot eyes
    g.set(6, 8, outline);
    g.set(9, 8, outline);
    g.set(6, 7, outline);
    g.set(9, 7, outline);
  } else if (eyeStyle === 2) {
    // Happy smiling eyes (^ ^)
    g.set(5, 8, outline);
    g.set(6, 7, outline);
    g.set(7, 8, outline);
    g.set(8, 8, outline);
    g.set(9, 7, outline);
    g.set(10, 8, outline);
  } else if (eyeStyle === 3) {
    // Playful wink
    g.rect(5, 7, 2, 2, outline);
    g.set(5, 7, '#ffffff');
    g.rect(9, 8, 2, 1, outline);
  } else {
    // Scholar glasses!
    g.rect(4, 7, 3, 2, '#eef7ff');
    g.rect(9, 7, 3, 2, '#eef7ff');
    g.set(5, 8, outline);
    g.set(10, 8, outline);
    g.set(7, 7, outline);
    g.set(8, 7, outline);
    g.rect(4, 6, 3, 1, outline);
    g.rect(9, 6, 3, 1, outline);
  }

  if (hasBlush) {
    g.set(4, 9, '#f49aa8');
    g.set(11, 9, '#f49aa8');
  }
  // Tiny warm smile
  g.rect(7, 10, 2, 1, '#9c5252');

  // 6. Front hair & bangs
  g.rect(4, 3, 8, 2, hair);
  g.rect(5, 2, 6, 1, hair);
  if (hairStyle === 0) {
    // Classic tidy bangs
    g.rect(4, 4, 8, 2, hair);
    g.set(6, 5, skin);
    g.set(9, 5, skin);
    g.rect(6, 3, 4, 1, hairHi);
  } else if (hairStyle === 1) {
    // Side-swept bangs
    g.rect(4, 4, 6, 2, hair);
    g.rect(10, 4, 2, 1, hair);
    g.rect(3, 5, 1, 3, hair);
    g.rect(12, 5, 1, 2, hair);
    g.rect(5, 3, 3, 1, hairHi);
  } else if (hairStyle === 2) {
    // Long straight bangs
    g.rect(4, 4, 8, 2, hair);
    g.rect(3, 5, 1, 7, hair);
    g.rect(12, 5, 1, 7, hair);
    g.rect(6, 3, 4, 1, hairHi);
  } else if (hairStyle === 3) {
    // Twin buns fringe
    g.rect(4, 4, 8, 2, hair);
    g.set(7, 5, skin);
    g.set(8, 5, skin);
    g.rect(6, 3, 4, 1, hairHi);
  } else if (hairStyle === 4) {
    // Curly fringe
    g.rect(4, 4, 8, 1, hair);
    g.set(5, 5, hair);
    g.set(8, 5, hair);
    g.set(10, 5, hair);
    g.rect(5, 2, 3, 1, hairHi);
  } else if (hairStyle === 5) {
    // Spiky adventurer hair
    g.set(4, 2, hair);
    g.set(7, 1, hair);
    g.set(10, 2, hair);
    g.rect(4, 4, 8, 1, hair);
    g.set(5, 5, hair);
    g.set(9, 5, hair);
    g.set(7, 2, hairHi);
  } else {
    // Center-part bob
    g.rect(3, 4, 2, 5, hair);
    g.rect(11, 4, 2, 5, hair);
    g.rect(5, 3, 2, 2, hair);
    g.rect(9, 3, 2, 2, hair);
    g.set(6, 3, hairHi);
    g.set(9, 3, hairHi);
  }

  // 7. Fun headwear / accessories (50% chance)
  if (accessory === 4) {
    // Mini gold crown
    g.rect(5, 2, 6, 1, '#f5b82e');
    g.set(5, 1, '#ffe678');
    g.set(8, 1, '#ffe678');
    g.set(10, 1, '#ffe678');
    g.set(7, 2, '#ff5c8a');
  } else if (accessory === 5) {
    // Cozy beret
    g.rect(4, 1, 8, 2, trim);
    g.rect(5, 0, 5, 1, trim);
    g.set(7, 0, cloth);
  } else if (accessory === 6) {
    // Sprout / leaf on head
    g.set(8, 1, '#4db86a');
    g.set(7, 0, '#7de08f');
    g.set(9, 0, '#7de08f');
  } else if (accessory === 7) {
    // Little hair flower clip
    g.set(11, 4, '#ff779c');
    g.set(12, 4, '#ffe169');
    g.set(11, 3, '#ff779c');
  }

  return g.toSvg(opts?.className ?? '', opts?.alt ?? '');
}
