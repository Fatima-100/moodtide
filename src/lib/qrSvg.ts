/**
 * Pure zero-dependency helpers for friend invite links and deterministic QR code grids.
 */

export function parseInviteTokenFromPath(pathname: string): string | null {
  const match = String(pathname || '').match(/^\/invite\/([^/?#]+)/);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

export function buildInviteUrl(token: string, origin?: string): string {
  const base =
    origin ||
    (typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://moodtide.app');
  return `${base.replace(/\/$/, '')}/invite/${encodeURIComponent(token)}`;
}

function drawFinderPattern(grid: boolean[][], row0: number, col0: number): void {
  for (let r = 0; r < 7; r += 1) {
    for (let c = 0; c < 7; c += 1) {
      const border = r === 0 || r === 6 || c === 0 || c === 6;
      const core = r >= 2 && r <= 4 && c >= 2 && c <= 4;
      grid[row0 + r][col0 + c] = border || core;
    }
  }
}

function isReservedFinderZone(r: number, c: number, size: number): boolean {
  if (r < 8 && c < 8) return true;
  if (r < 8 && c >= size - 8) return true;
  if (r >= size - 8 && c < 8) return true;
  if (r === 6 || c === 6) return true;
  return false;
}

/**
 * Generates a crisp deterministic 21x21 QR-style matrix with 3 standard finder squares,
 * timing lines, and payload-seeded data cells for safe offline invite cards.
 */
export function buildDeterministicQrMatrix(payload: string, size = 21): boolean[][] {
  const dim = Math.max(21, size);
  const grid: boolean[][] = Array.from({ length: dim }, () => Array<boolean>(dim).fill(false));

  drawFinderPattern(grid, 0, 0);
  drawFinderPattern(grid, 0, dim - 7);
  drawFinderPattern(grid, dim - 7, 0);

  for (let i = 8; i < dim - 8; i += 1) {
    const bit = i % 2 === 0;
    grid[6][i] = bit;
    grid[i][6] = bit;
  }

  let seed = 2166136261;
  for (let i = 0; i < payload.length; i += 1) {
    seed ^= payload.charCodeAt(i);
    seed = Math.imul(seed, 16777619) >>> 0;
  }

  for (let r = 0; r < dim; r += 1) {
    for (let c = 0; c < dim; c += 1) {
      if (isReservedFinderZone(r, c, dim)) continue;
      seed ^= (r * 31 + c * 17 + 7) >>> 0;
      seed = Math.imul(seed ^ (seed >>> 13), 1597334677) >>> 0;
      grid[r][c] = (seed & 1) === 1;
    }
  }

  return grid;
}
