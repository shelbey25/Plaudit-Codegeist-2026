import type { SideEffect, TechnologyConfig } from './schemas/simulation';

/**
 * Which inputs still hold the values an AI agent chose. Used by the server to
 * label results and by the form to tag fields, so both agree.
 *
 * Scalar fields are named as themselves. New time costs are named
 * "sideEffects.<index>" and match when an AI-drafted cost with the same
 * figures exists in the origin, wherever it now sits in the list.
 */
export function aiLabels(origin: { technology: TechnologyConfig; aiFields: readonly string[] }, technology: TechnologyConfig): string[] {
  const labels: string[] = [];
  for (const field of origin.aiFields) {
    if (field.startsWith('sideEffects')) continue;
    const key = field as keyof TechnologyConfig;
    if (Object.hasOwn(technology, key) && technology[key] === origin.technology[key]) labels.push(field);
  }
  const drafted = (origin.technology.sideEffects ?? []).filter((_, j) => origin.aiFields.includes(`sideEffects.${j}`));
  (technology.sideEffects ?? []).forEach((effect, i) => {
    if (drafted.some((candidate) => sameSideEffect(candidate, effect))) labels.push(`sideEffects.${i}`);
  });
  return labels;
}

/** Same kind and figures. The label and reason are words, so editing them keeps the AI label. */
export function sameSideEffect(a: SideEffect, b: SideEffect): boolean {
  const figures = (e: SideEffect) => {
    const { label: _label, reason: _reason, ...rest } = e;
    return JSON.stringify(Object.entries(rest).sort(([x], [y]) => (x < y ? -1 : 1)));
  };
  return figures(a) === figures(b);
}
