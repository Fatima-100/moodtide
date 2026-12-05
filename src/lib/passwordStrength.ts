export interface PasswordStrength {
  score: 0 | 1 | 2 | 3 | 4;
  label: 'Weak' | 'Fair' | 'Good' | 'Strong';
}

/** Evaluate password strength from 0 (weak) to 4 (strong) for UI feedback. */
export function evaluatePasswordStrength(password: string): PasswordStrength {
  if (!password) return { score: 0, label: 'Weak' };
  let points = 0;
  if (password.length >= 6) points++;
  if (password.length >= 10) points++;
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
