import { useEffect, useState } from 'react';
import { featuresApi, type FeatureFlags } from '../lib/api';

const DEFAULT_FLAGS: FeatureFlags = {
  face_mood_dj: false,
  class_mood_room: false,
};

let cachedFlags: FeatureFlags | null = null;
let inflight: Promise<FeatureFlags> | null = null;

export function clearFeatureFlagsCache(): void {
  cachedFlags = null;
  inflight = null;
}

/** BF01: Reads GET /api/features (both flags default to false until enabled on the server). */
export function useFeatureFlags(): { flags: FeatureFlags; loading: boolean } {
  const [flags, setFlags] = useState<FeatureFlags>(cachedFlags ?? DEFAULT_FLAGS);
  const [loading, setLoading] = useState<boolean>(cachedFlags === null);

  useEffect(() => {
    let alive = true;
    if (cachedFlags) {
      setFlags(cachedFlags);
      setLoading(false);
      return;
    }
    if (!inflight) {
      inflight = featuresApi.get().then((res) => {
        cachedFlags = res;
        inflight = null;
        return res;
      });
    }
    inflight.then((res) => {
      if (!alive) return;
      setFlags(res);
      setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, []);

  return { flags, loading };
}
