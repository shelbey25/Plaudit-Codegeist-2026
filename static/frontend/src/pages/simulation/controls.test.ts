import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Simulate keeps two control heights: 40 px fields and 32 px bordered buttons. Subtle buttons have no border,
 * and compact buttons and fields break the heights, so none is used on any Simulate page.
 */
const here = import.meta.dirname;
const files = [
  ...readdirSync(here).filter((f) => f.endsWith('.tsx') && !f.includes('.test.')).map((f) => join(here, f)),
  join(here, '../SimulatePage.tsx'),
  join(here, '../../components/NumberField.tsx'),
  join(here, '../../components/DetailPages.tsx'),
];

describe('Simulate controls', () => {
  it.each(files.map((f) => [f.split('/src/')[1]!, f]))('%s uses only bordered, full-height buttons and fields', (_, file) => {
    const source = readFileSync(file, 'utf8');
    expect(source).not.toMatch(/appearance="subtle"/);
    expect(source).not.toMatch(/spacing="compact"/);
    expect(source).not.toMatch(/\bisCompact\b/);
  });
});
