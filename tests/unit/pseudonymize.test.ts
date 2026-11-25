import { describe, expect, it } from 'vitest';
import { ACTOR_ID_PATTERN } from '../../shared/schemas/workflow';
import { createPseudonymizer, loadPseudonymizer, type SaltStore } from '../../src/security/pseudonymize';

describe('pseudonymization', () => {
  const a = createPseudonymizer('a'.repeat(64));
  const b = createPseudonymizer('b'.repeat(64));

  it('is stable within an installation and unrelated across installations', () => {
    expect(a('user-1')).toBe(a('user-1'));
    expect(a('user-1')).not.toBe(a('user-2'));
    expect(a('user-1')).not.toBe(b('user-1'));
    expect(a('user-1')).toMatch(ACTOR_ID_PATTERN);
  });

  it('keeps "nobody" distinct from a person', () => {
    expect(a(null)).toBeNull();
    expect(a(undefined)).toBeNull();
    expect(a('')).toBeNull();
  });

  it('refuses a weak salt', () => {
    expect(() => createPseudonymizer('short')).toThrow();
  });

  it('two racing first uses agree on one salt', async () => {
    let salt: string | undefined;
    const store: SaltStore = {
      getSalt: async () => salt,
      createSalt: async (value) => {
        await Promise.resolve();
        salt ??= value;
      },
    };
    const [x, y] = await Promise.all([loadPseudonymizer(store), loadPseudonymizer(store)]);
    expect(x('user-1')).toBe(y('user-1'));
  });
});
