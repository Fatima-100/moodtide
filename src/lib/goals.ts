export type ListeningGoal = 'match' | 'settle' | 'lift' | 'focus';

export interface ListeningGoalOption {
  id: ListeningGoal;
  label: string;
  shortLabel: string;
  description: string;
}

export const LISTENING_GOALS: ListeningGoalOption[] = [
  {
    id: 'match',
    label: 'Match my mood',
    shortLabel: 'Match',
    description: 'Stay close to how you feel right now',
  },
  {
    id: 'settle',
    label: 'Help me settle',
    shortLabel: 'Settle',
    description: 'Gradually soften energy into calmer tracks',
  },
  {
    id: 'lift',
    label: 'Lift my energy',
    shortLabel: 'Lift',
    description: 'Gradually build momentum and brightness',
  },
  {
    id: 'focus',
    label: 'Help me focus',
    shortLabel: 'Focus',
    description: 'Steady, low-distraction tracks for concentration',
  },
];

export const GOAL_REASON_LABELS: Record<string, string> = {
  MOOD_PROXIMITY: 'Selected for closeness to your mood',
  LOW_STIMULATION: 'Selected for a steady focus session',
  ENERGY_UP_TARGET: 'Aiming for a gradual lift in energy',
  ENERGY_DOWN_TARGET: 'Aiming for a gradual drop in energy',
  NEUTRAL_FALLBACK: 'Selected using available music preferences',
};

export function labelForGoal(goal: ListeningGoal | null | undefined): string {
  if (!goal) return '';
  return LISTENING_GOALS.find((g) => g.id === goal)?.label ?? '';
}

export function formatGoalReason(
  reasonCode?: string | null,
  fallbackReason?: string | null,
): string {
  if (reasonCode && GOAL_REASON_LABELS[reasonCode]) {
    return GOAL_REASON_LABELS[reasonCode];
  }
  return fallbackReason || '';
}
