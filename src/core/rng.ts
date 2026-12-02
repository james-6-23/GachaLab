export const TOTAL = 100_000_000_000;
export const TOTAL_BIG = BigInt(TOTAL);

export const HISTORICAL_BONUS = 99;
export const PRESENT_MONTH = 2026 * 12 + 10;

export const CHIANG_ID = 88202537867;
export const BUFFETT_ID = 100_000_000_001;

export const TAU = Math.PI * 2;

export const number = (n: number): string => n.toLocaleString('zh-CN');

export const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value));

export const tokens = (value: string): string[] => value.split('/');

export const supportedPersonId = (id: number): boolean =>
  id === BUFFETT_ID || (id >= 1 && id <= TOTAL);

/** Deterministic PRNG seeded by person ID and salt (exact match with original demo). */
export const randomFor = (id: number, salt = 0): (() => number) => {
  const mix = (seed: number): number => {
    let x = Math.imul(seed ^ (seed >>> 16), 0x21f0aaad);
    x = Math.imul(x ^ (x >>> 15), 0x735a2d97);
    return x ^ (x >>> 15);
  };
  const high = Math.floor(id / 4294967296);
  let a = mix((id | 0) ^ salt);
  let b = mix(high ^ salt ^ 0x85ebca6b);
  let c = mix((id | 0) ^ 0x9e3779b9);
  let d = mix(high ^ 0x6d2b79f5);
  return () => {
    const value = (a + b + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (((c << 21) | (c >>> 11)) + value) | 0;
    return (value >>> 0) / 4294967296;
  };
};

export const pick = <T>(items: readonly T[], rng: () => number): T =>
  items[Math.floor(rng() * items.length)];

export function weighted<T>(items: ReadonlyArray<readonly [number, T]>, rng: () => number): T {
  let value = rng() * items.reduce((sum, item) => sum + item[0], 0);
  for (const [weight, item] of items) {
    if ((value -= weight) < 0) return item;
  }
  return items[items.length - 1][1];
}

export function inverseRankMultiplier(value: bigint): bigint {
  let coefficient = 0n;
  let nextCoefficient = 1n;
  let divisor = TOTAL_BIG;
  let nextDivisor = value;
  while (nextDivisor) {
    const quotient = divisor / nextDivisor;
    [divisor, nextDivisor] = [nextDivisor, divisor - quotient * nextDivisor];
    [coefficient, nextCoefficient] = [nextCoefficient, coefficient - quotient * nextCoefficient];
  }
  return (coefficient + TOTAL_BIG) % TOTAL_BIG;
}

export const hexRgb = (h: string): [number, number, number] => [
  parseInt(h.slice(1, 3), 16),
  parseInt(h.slice(3, 5), 16),
  parseInt(h.slice(5, 7), 16),
];

export const mixHex = (a: string, b: string, t: number): string => {
  const x = hexRgb(a);
  const y = hexRgb(b);
  return (
    '#' +
    x
      .map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0'))
      .join('')
  );
};

export const rgba = (h: string, a: number): string => {
  const [r, g, b] = hexRgb(h);
  return `rgba(${r},${g},${b},${a})`;
};
