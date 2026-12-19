/**
 * Authentic Syncthing Device ID utilities ported from upstream
 * `lib/protocol/luhn.go` and `lib/protocol/deviceid.go` (MPL-2.0).
 *
 * Canonical format: 52 RFC 4648 Base32 chars split into 4 x 13-char groups,
 * each suffixed with a Luhn-32 check character (56 chars total), formatted into
 * 8 hyphen-separated 7-character chunks:
 *   AAAAAAA-BBBBBBB-CCCCCCC-DDDDDDD-EEEEEEE-FFFFFFF-GGGGGGG-HHHHHHH
 */

export const LUHN_BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function codepoint32(char: string): number {
  const code = char.charCodeAt(0);
  if (code >= 65 && code <= 90) {
    return code - 65; // 'A'..'Z' -> 0..25
  }
  if (code >= 50 && code <= 55) {
    return code - 50 + 26; // '2'..'7' -> 26..31
  }
  return -1;
}

/**
 * Computes the Syncthing Luhn-32 check character for a Base32 string.
 */
export function computeLuhn32CheckChar(chunk: string): string {
  let factor = 1;
  let sum = 0;
  const n = 32;

  for (let i = 0; i < chunk.length; i += 1) {
    const cp = codepoint32(chunk[i] ?? '');
    if (cp === -1) {
      throw new Error(`Invalid Base32 digit "${chunk[i] ?? ''}" in Device ID`);
    }
    let addend = factor * cp;
    factor = factor === 2 ? 1 : 2;
    addend = Math.floor(addend / n) + (addend % n);
    sum += addend;
  }

  const remainder = sum % n;
  const checkCodepoint = (n - remainder) % n;
  return LUHN_BASE32_ALPHABET[checkCodepoint] ?? 'A';
}

export function luhnifyRaw52(raw52: string): string {
  if (raw52.length !== 52) {
    throw new Error(`Expected 52 Base32 characters, got ${raw52.length}`);
  }
  let out = '';
  for (let i = 0; i < 4; i += 1) {
    const slice = raw52.slice(i * 13, (i + 1) * 13);
    out += slice + computeLuhn32CheckChar(slice);
  }
  return out;
}

export function chunkifyDeviceId(raw56: string): string {
  const parts: string[] = [];
  for (let i = 0; i < raw56.length; i += 7) {
    parts.push(raw56.slice(i, i + 7));
  }
  return parts.join('-');
}

export function untypeoifyDeviceId(input: string): string {
  return input.replace(/0/g, 'O').replace(/1/g, 'I').replace(/8/g, 'B');
}

export interface DeviceIdValidationResult {
  readonly valid: boolean;
  readonly normalized?: string;
  readonly shortId?: string;
  readonly error?: string;
}

/**
 * Validates a Syncthing Device ID string (56-char Luhn-32 or 52-char legacy Base32),
 * applying Syncthing's canonical typo corrections (`0->O`, `1->I`, `8->B`).
 */
export function validateDeviceId(input: string): DeviceIdValidationResult {
  const stripped = untypeoifyDeviceId(input.trim().toUpperCase())
    .replace(/=/g, '')
    .replace(/[-\s]/g, '');

  if (stripped.length === 0) {
    return { valid: false, error: 'Device ID cannot be empty.' };
  }

  for (let i = 0; i < stripped.length; i += 1) {
    if (codepoint32(stripped[i] ?? '') === -1) {
      return {
        valid: false,
        error: `Invalid character "${stripped[i] ?? ''}" — only Base32 (A-Z, 2-7) is allowed.`,
      };
    }
  }

  if (stripped.length === 52) {
    const luhnified = luhnifyRaw52(stripped);
    const normalized = chunkifyDeviceId(luhnified);
    return { valid: true, normalized, shortId: normalized.slice(0, 7) };
  }

  if (stripped.length !== 56) {
    return {
      valid: false,
      error: `Expected 56 Base32 characters (8 groups of 7), got ${stripped.length}.`,
    };
  }

  for (let group = 0; group < 4; group += 1) {
    const start = group * 14;
    const payload = stripped.slice(start, start + 13);
    const actualCheck = stripped[start + 13];
    const expectedCheck = computeLuhn32CheckChar(payload);
    if (actualCheck !== expectedCheck) {
      return {
        valid: false,
        error: `Check digit mismatch in group ${group + 1} (expected "${expectedCheck}", got "${actualCheck ?? ''}").`,
      };
    }
  }

  const normalized = chunkifyDeviceId(stripped);
  return { valid: true, normalized, shortId: normalized.slice(0, 7) };
}

export function getShortDeviceId(deviceId: string): string {
  const clean = deviceId.replace(/[-\s]/g, '').toUpperCase();
  return clean.slice(0, 7);
}

/**
 * Generates a deterministic or cryptographically random valid Luhn-32 Syncthing Device ID.
 */
export function generateValidDeviceId(seed?: string): string {
  const chars: string[] = [];
  if (seed !== undefined) {
    // Deterministic FNV-1a / xorshift32 stream for repeatable demo & test IDs
    let state = 0x811c9dc5;
    for (let i = 0; i < seed.length; i += 1) {
      state ^= seed.charCodeAt(i);
      state = Math.imul(state, 0x01000193) >>> 0;
    }
    if (state === 0) state = 0x9e3779b9;
    for (let i = 0; i < 52; i += 1) {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      state = state >>> 0;
      chars.push(LUHN_BASE32_ALPHABET[state & 31] ?? 'A');
    }
  } else {
    const bytes = new Uint8Array(52);
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i += 1) {
        bytes[i] = Math.floor(Math.random() * 256);
      }
    }
    for (let i = 0; i < 52; i += 1) {
      chars.push(LUHN_BASE32_ALPHABET[(bytes[i] ?? 0) & 31] ?? 'A');
    }
  }

  const luhnified = luhnifyRaw52(chars.join(''));
  return chunkifyDeviceId(luhnified);
}
