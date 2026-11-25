import type { StateCategory } from '../../../../shared/schemas/workflow';

/** Wraps long names. A lozenge would cut them off. */
export function StatusTag({ name, category }: { name: string; category: StateCategory }) {
  return <span className={`status-tag status-${category}`}>{name}</span>;
}
