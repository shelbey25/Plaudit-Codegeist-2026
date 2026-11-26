/**
 * Deterministic random numbers. Every case gets its own streams, one per kind
 * of decision, so the baseline and the technology scenario see the same
 * arrivals, routes, and durations unless the technology changes them.
 */
export type Rng = () => number;

export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** Mixes integers into one well-spread 32-bit seed. */
export function mix(...values: number[]): number {
  let h = 0x9e3779b9;
  for (const value of values) {
    h = Math.imul(h ^ (value >>> 0), 0x85ebca6b);
    h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35);
    h ^= h >>> 16;
  }
  return h >>> 0;
}

export const STREAM = { arrivals: 1, route: 2, duration: 3, technology: 4, sideEffect: 5, dependency: 6, kind: 7 } as const;

export function stream(seed: number, replication: number, caseIndex: number, kind: number): Rng {
  return mulberry32(mix(seed, replication, caseIndex + 1, kind));
}

/** Poisson by inversion. Exact for any mean used here. */
export function poisson(rng: Rng, mean: number): number {
  if (mean <= 0) return 0;
  if (mean > 500) return Math.max(0, Math.round(mean + Math.sqrt(mean) * normal(rng)));
  let k = 0;
  let p = Math.exp(-mean);
  let cumulative = p;
  const u = rng();
  while (u > cumulative && k < 10_000) {
    k += 1;
    p *= mean / k;
    cumulative += p;
  }
  return k;
}

function normal(rng: Rng): number {
  const u = Math.max(rng(), 1e-12);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
}

/** Inverse transform over 101 quantiles, interpolating between them. */
export function fromQuantiles(points: readonly number[], u: number): number {
  const position = u * (points.length - 1);
  const low = Math.floor(position);
  const high = Math.min(low + 1, points.length - 1);
  return points[low]! + (points[high]! - points[low]!) * (position - low);
}
