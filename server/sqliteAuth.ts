import crypto from 'node:crypto';

const TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days

function toBase64Url(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(input: string): Buffer {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(input.length / 4) * 4, '=');
  return Buffer.from(padded, 'base64');
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export interface SessionTokenPayload {
  sub: string;
  ver: number;
  iat: number;
  exp: number;
}

export function signSessionToken(userId: string, tokenVersion: number, secret: string): string {
  const now = Math.floor(Date.now() / 1000);
  const header = toBase64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = toBase64Url(
    JSON.stringify({
      sub: userId,
      ver: tokenVersion,
      iat: now,
      exp: now + TOKEN_TTL_SECONDS,
    } satisfies SessionTokenPayload),
  );
  const signingInput = `${header}.${payload}`;
  const sig = toBase64Url(crypto.createHmac('sha256', secret).update(signingInput).digest());
  return `${signingInput}.${sig}`;
}

export function verifySessionToken(token: string, secret: string): SessionTokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, payloadB64, sigB64] = parts;
  const signingInput = `${header}.${payloadB64}`;
  const expectedSig = crypto.createHmac('sha256', secret).update(signingInput).digest();
  let actualSig: Buffer;
  try {
    actualSig = fromBase64Url(sigB64);
  } catch {
    return null;
  }
  if (actualSig.length !== expectedSig.length || !crypto.timingSafeEqual(actualSig, expectedSig)) {
    return null;
  }

  try {
    const parsed = JSON.parse(fromBase64Url(payloadB64).toString('utf8')) as Partial<SessionTokenPayload>;
    if (
      typeof parsed.sub !== 'string' ||
      typeof parsed.ver !== 'number' ||
      typeof parsed.exp !== 'number' ||
      parsed.exp <= Math.floor(Date.now() / 1000)
    ) {
      return null;
    }
    return parsed as SessionTokenPayload;
  } catch {
    return null;
  }
}
