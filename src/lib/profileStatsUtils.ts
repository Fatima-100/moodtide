export interface HourCurvePoint {
  hour: number;
  label: string;
  plays: number;
  energyPct: number;
}

export function fill24HourCurve(
  rows: Array<{ hour: number; plays: number; avg_energy: number | null }>
): HourCurvePoint[] {
  const byHour = new Map<number, { plays: number; avg_energy: number | null }>();
  for (const r of rows || []) {
    const h = Number(r.hour);
    if (Number.isInteger(h) && h >= 0 && h <= 23) {
      byHour.set(h, { plays: Number(r.plays || 0), avg_energy: r.avg_energy != null ? Number(r.avg_energy) : null });
    }
  }
  return Array.from({ length: 24 }, (_, hour) => {
    const match = byHour.get(hour);
    const label = hour === 0 ? '12a' : hour < 12 ? `${hour}a` : hour === 12 ? '12p' : `${hour - 12}p`;
    return {
      hour,
      label,
      plays: match?.plays ?? 0,
      energyPct: match?.avg_energy != null ? Math.round(match.avg_energy * 100) : 0,
    };
  });
}

function toLocalYmd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export interface MoodCalendarCell {
  key: string;
  dayNum: number;
  label: string;
  mood: string | null;
}

export function build30DayCalendar(
  moodMap: Array<{ day: string; mood: string; mood_score?: number }>,
  now = new Date()
): MoodCalendarCell[] {
  const byDay = new Map<string, string>();
  for (const entry of moodMap || []) {
    if (!entry?.day || !entry?.mood) continue;
    const key = String(entry.day).slice(0, 10);
    byDay.set(key, entry.mood);
  }

  const cells: MoodCalendarCell[] = [];
  for (let offset = 29; offset >= 0; offset--) {
    const d = new Date(now);
    d.setHours(12, 0, 0, 0);
    d.setDate(d.getDate() - offset);
    const key = toLocalYmd(d);
    cells.push({
      key,
      dayNum: d.getDate(),
      label: d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
      mood: byDay.get(key) ?? null,
    });
  }
  return cells;
}

export function topMoodFromMap(moodMap: Array<{ mood: string }>): string {
  const counts = new Map<string, number>();
  for (const m of moodMap || []) {
    if (!m?.mood) continue;
    counts.set(m.mood, (counts.get(m.mood) || 0) + 1);
  }
  let bestMood = 'calm';
  let bestCount = -1;
  for (const [mood, count] of counts.entries()) {
    if (count > bestCount) {
      bestMood = mood;
      bestCount = count;
    }
  }
  return bestMood;
}

export interface GentleBadge {
  key: string;
  title: string;
  description: string;
  unlocked: boolean;
}

export function computeGentleBadges(input: {
  plays: number;
  activeDays: number;
  distinctGenres: number;
  journalCount: number;
  hasJourney?: boolean;
}): GentleBadge[] {
  return [
    {
      key: 'first_steps',
      title: 'First Steps',
      description: 'Listened to your first song on MoodTide.',
      unlocked: input.plays >= 1,
    },
    {
      key: 'seven_day_listener',
      title: '7-Day Listener',
      description: 'Spent 7 or more days tuning in over the past month.',
      unlocked: input.activeDays >= 7,
    },
    {
      key: 'explorer_5_genres',
      title: 'Explorer of 5 Genres',
      description: 'Explored at least 5 different musical genres.',
      unlocked: input.distinctGenres >= 5,
    },
    {
      key: 'first_journal_note',
      title: 'First Journal Note',
      description: 'Attached a private memory line to a song.',
      unlocked: input.journalCount >= 1,
    },
    {
      key: 'first_mood_journey',
      title: 'First Mood Journey',
      description: 'Crafted or walked through a transitional Mood Journey.',
      unlocked: Boolean(input.hasJourney),
    },
  ];
}
