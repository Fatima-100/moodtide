import { clamp } from './util.js';

export function goalScore(goal, song, currentEnergy, moodFit) {
  if (!goal) return { fit: 0.5, code: 'WEIGHTED' };
  if (song.energy == null) return { fit: 0.5, code: 'NEUTRAL_FALLBACK' };
  if (goal === 'match') return { fit: moodFit, code: 'MOOD_PROXIMITY' };
  const target = goal === 'focus' ? 0.32 : clamp(Number(currentEnergy ?? 0.5) + (goal === 'lift' ? 0.12 : -0.12), 0, 1);
  const proximity = 1 - Math.abs(song.energy - target);
  return { fit: goal === 'focus' ? proximity * 0.8 + (1 - (song.danceability ?? 0.5)) * 0.2 : proximity,
    code: goal === 'focus' ? 'LOW_STIMULATION' : goal === 'lift' ? 'ENERGY_UP_TARGET' : 'ENERGY_DOWN_TARGET' };
}
