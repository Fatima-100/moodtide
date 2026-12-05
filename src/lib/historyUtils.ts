export const SOURCE_CONTEXT_LABELS: Record<string, string> = {
  suggestion: 'Suggestion',
  search: 'Search',
  playlist: 'Playlist',
  shelf: 'Browse Shelf',
  autoplay: 'Autoplay',
  share: 'Friend Share',
  journey: 'Mood Journey',
  clip: 'Clips Feed',
};

export function formatListenedDuration(sec?: number | null): string {
  const n = Math.max(0, Math.round(Number(sec) || 0));
  if (n < 60) return `${n}s`;
  const m = Math.floor(n / 60);
  const rem = n % 60;
  return rem === 0 ? `${m}m` : `${m}m ${rem}s`;
}

function localDateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function groupHistoryByDay<T extends { played_at: string }>(
  items: T[],
  now = new Date()
): Array<{ key: string; label: string; items: T[] }> {
  const todayKey = localDateKey(now);
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayKey = localDateKey(yesterday);

  const groups: Array<{ key: string; label: string; items: T[] }> = [];
  const byKey = new Map<string, { key: string; label: string; items: T[] }>();

  for (const item of items) {
    const dt = new Date(item.played_at);
    const valid = !Number.isNaN(dt.getTime());
    const key = valid ? localDateKey(dt) : 'unknown';
    let label = 'Earlier';
    if (key === todayKey) label = 'Today';
    else if (key === yesterdayKey) label = 'Yesterday';
    else if (valid) {
      label = dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
    }

    let group = byKey.get(key);
    if (!group) {
      group = { key, label, items: [] };
      byKey.set(key, group);
      groups.push(group);
    }
    group.items.push(item);
  }

  return groups;
}
