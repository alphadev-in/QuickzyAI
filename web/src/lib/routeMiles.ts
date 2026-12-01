// Browser helper: asks the server for road miles between pickup and dropoff postcodes.

export interface PostcodePairInput {
  pickupPostcode: string;
  dropoffPostcode: string;
}

export interface RouteMilesResult {
  miles: number | null;
  durationMinutes?: number | null;
  source?: 'osrm' | 'estimate';
  error?: string;
}

const memoryCache = new Map<string, RouteMilesResult>();
const STORAGE_PREFIX = 'qz_route_';

function cacheKey(p: PostcodePairInput): string {
  return `${p.pickupPostcode.trim().toUpperCase()}|${p.dropoffPostcode.trim().toUpperCase()}`;
}

function getCached(key: string): RouteMilesResult | null {
  const mem = memoryCache.get(key);
  if (mem) return mem;
  if (typeof window !== 'undefined' && window.sessionStorage) {
    try {
      const raw = window.sessionStorage.getItem(STORAGE_PREFIX + key);
      if (raw) {
        const parsed = JSON.parse(raw) as RouteMilesResult;
        memoryCache.set(key, parsed);
        return parsed;
      }
    } catch {
      // Ignore storage errors
    }
  }
  return null;
}

function setCached(key: string, value: RouteMilesResult): void {
  if (value.miles == null) return;
  memoryCache.set(key, value);
  if (typeof window !== 'undefined' && window.sessionStorage) {
    try {
      window.sessionStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(value));
    } catch {
      // Ignore quota/storage errors
    }
  }
}

export async function fetchRouteMiles(pairs: PostcodePairInput[]): Promise<RouteMilesResult[]> {
  if (pairs.length === 0) return [];

  const results = new Array<RouteMilesResult>(pairs.length);
  const missingIndices: number[] = [];
  const missingPairs: PostcodePairInput[] = [];

  pairs.forEach((pair, idx) => {
    const key = cacheKey(pair);
    const cached = getCached(key);
    if (cached) {
      results[idx] = cached;
    } else {
      missingIndices.push(idx);
      missingPairs.push(pair);
    }
  });

  if (missingPairs.length === 0) return results;

  const res = await fetch('/api/v1/distance', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pairs: missingPairs }),
  });
  const json = await res.json();
  if (!res.ok || !json.results) {
    throw new Error(json.error || 'Could not calculate route distance');
  }

  const fetched = json.results as RouteMilesResult[];
  missingIndices.forEach((origIdx, i) => {
    const item = fetched[i];
    results[origIdx] = item;
    if (item) {
      setCached(cacheKey(missingPairs[i]), item);
    }
  });

  return results;
}
