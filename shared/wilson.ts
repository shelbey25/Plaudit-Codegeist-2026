export const Z975 = 1.959963984540054;

/** 95% Wilson score interval for a binomial proportion. Stays inside 0 to 1, unlike the plain normal interval. */
export function wilson(successes: number, n: number): [number, number] {
  if (n <= 0) return [Number.NaN, Number.NaN];
  const p = successes / n;
  const z2 = Z975 ** 2;
  const centre = (p + z2 / (2 * n)) / (1 + z2 / n);
  const half = (Z975 * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / (1 + z2 / n);
  // At the extremes the bound is exactly 0 or 1; arithmetic would leave it a hair short.
  return [successes === 0 ? 0 : Math.max(0, centre - half), successes === n ? 1 : Math.min(1, centre + half)];
}
