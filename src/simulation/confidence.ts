/**
 * Statistics across simulation runs. Runs are independent, and each technology
 * run is paired with the baseline run that used the same random draws, so a
 * paired difference has the usual Student's t interval for its mean.
 *
 * These intervals measure how precisely the runs pin down an average, given the
 * inputs. They say nothing about whether the inputs are right.
 */

const Z975 = 1.959963984540054;

/**
 * The 97.5th percentile of Student's t with df degrees of freedom: exact
 * values below 5, then the Cornish-Fisher expansion, within 0.0005 of exact
 * tables from 5 degrees of freedom up.
 */
export function t975(df: number): number {
  if (!Number.isFinite(df) || df <= 0) return Number.NaN;
  if (df === 1) return 12.706204736174705;
  if (df === 2) return 4.302652729749464;
  if (df === 3) return 3.182446305284263;
  if (df === 4) return 2.776445105197799;
  const z = Z975;
  const z3 = z ** 3;
  const z5 = z ** 5;
  const z7 = z ** 7;
  const z9 = z ** 9;
  return (
    z +
    (z3 + z) / (4 * df) +
    (5 * z5 + 16 * z3 + 3 * z) / (96 * df ** 2) +
    (3 * z7 + 19 * z5 + 17 * z3 - 15 * z) / (384 * df ** 3) +
    (79 * z9 + 776 * z7 + 1482 * z5 - 1920 * z3 - 945 * z) / (92160 * df ** 4)
  );
}

export interface MeanInterval {
  n: number;
  mean: number;
  /** Sample standard deviation, n - 1 in the denominator. Zero for a single value. */
  sd: number;
  /** 95% confidence interval for the mean. Equal to the mean when there is one value or no spread. */
  ci95: [number, number];
}

export function meanInterval(values: readonly number[]): MeanInterval {
  const finite = values.filter(Number.isFinite);
  const n = finite.length;
  if (n === 0) return { n: 0, mean: Number.NaN, sd: Number.NaN, ci95: [Number.NaN, Number.NaN] };
  const mean = finite.reduce((sum, v) => sum + v, 0) / n;
  if (n === 1) return { n, mean, sd: 0, ci95: [mean, mean] };
  const variance = finite.reduce((sum, v) => sum + (v - mean) ** 2, 0) / (n - 1);
  const sd = Math.sqrt(variance);
  const half = (t975(n - 1) * sd) / Math.sqrt(n);
  return { n, mean, sd, ci95: [mean - half, mean + half] };
}

/** 95% Wilson score interval for a share of runs. Stays inside 0 to 1, unlike the plain normal interval. */
export function wilson(successes: number, n: number): [number, number] {
  if (n <= 0) return [Number.NaN, Number.NaN];
  const p = successes / n;
  const z2 = Z975 ** 2;
  const centre = (p + z2 / (2 * n)) / (1 + z2 / n);
  const half = (Z975 * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / (1 + z2 / n);
  // At the extremes the bound is exactly 0 or 1; arithmetic would leave it a hair short.
  return [successes === 0 ? 0 : Math.max(0, centre - half), successes === n ? 1 : Math.min(1, centre + half)];
}

/** Half the interval as a share of the mean. Null when the mean is zero, where a relative width means nothing. */
export function relativeHalfWidth(m: MeanInterval): number | null {
  if (!Number.isFinite(m.mean) || Math.abs(m.mean) < 1e-12 || !Number.isFinite(m.ci95[0])) return null;
  return (m.ci95[1] - m.ci95[0]) / 2 / Math.abs(m.mean);
}

/** Runs needed for the interval to be within the given share of the mean either way, by the usual square-root rule. */
export function runsFor(m: MeanInterval, target = 0.05): number | null {
  const relative = relativeHalfWidth(m);
  if (relative === null) return null;
  return Math.max(m.n, Math.ceil(m.n * (relative / target) ** 2));
}
