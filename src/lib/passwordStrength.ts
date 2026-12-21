export interface PasswordStrength {
  score: 0 | 1 | 2 | 3 | 4;
  label: 'Weak' | 'Fair' | 'Good' | 'Strong';
}

export const MIN_PASSWORD_LEN = 8;
export const MAX_PASSWORD_BYTES = 72;

export function utf8ByteLength(value: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(value).length;
  }
  return unescape(encodeURIComponent(value)).length;
}

/** SEC-09: Aligned with backend password policy (8 chars min, 72 UTF-8 bytes bcrypt max). */
export function validatePasswordPolicy(password: string): string | null {
  if (!password || password.length < MIN_PASSWORD_LEN) {
    return `Password must be at least ${MIN_PASSWORD_LEN} characters long.`;
  }
  if (utf8ByteLength(password) > MAX_PASSWORD_BYTES) {
    return `Password cannot exceed ${MAX_PASSWORD_BYTES} UTF-8 bytes.`;
  }
  return null;
}

/** Evaluate password strength from 0 (weak) to 4 (strong) for UI feedback. */
export function evaluatePasswordStrength(password: string): PasswordStrength {
  if (!password) return { score: 0, label: 'Weak' };
  let points = 0;
  if (password.length >= MIN_PASSWORD_LEN) points++;
  if (password.length >= 12) points++;
  if (/[A-Z]/.test(password) && /[a-z]/.test(password)) points++;
  if (/\d/.test(password) || /[^A-Za-z0-9]/.test(password)) points++;

  const clamped = Math.min(4, points) as 0 | 1 | 2 | 3 | 4;
  const labels: Record<0 | 1 | 2 | 3 | 4, PasswordStrength['label']> = {
    0: 'Weak',
    1: 'Weak',
    2: 'Fair',
    3: 'Good',
    4: 'Strong',
  };
  return { score: clamped, label: labels[clamped] };
}

export function isUnder18AgeBand(ageBand: string | null | undefined): boolean {
  return ageBand === 'under_18';
}
