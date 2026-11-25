import { createHmac, randomBytes } from 'node:crypto';

/**
 * One-way, per-installation pseudonyms. The salt lives in Forge's encrypted
 * secret store, so the same person gets unrelated pseudonyms on different sites
 * and a pseudonym cannot be reversed by hashing known account IDs.
 */
export type Pseudonymizer = (accountId: string | null | undefined) => string | null;

export interface SaltStore {
  getSalt(): Promise<string | undefined>;
  /** Must not overwrite an existing salt. */
  createSalt(salt: string): Promise<void>;
}

export function createPseudonymizer(salt: string): Pseudonymizer {
  if (salt.length < 32) throw new Error('pseudonym salt is too short');
  return (accountId) => {
    if (!accountId) return null;
    const digest = createHmac('sha256', salt).update(accountId).digest('hex');
    return `act_${digest.slice(0, 24)}`;
  };
}

/** Two first imports can race. Re-reading after the write makes both use the winner. */
export async function loadPseudonymizer(store: SaltStore): Promise<Pseudonymizer> {
  let salt = await store.getSalt();
  if (!salt) {
    await store.createSalt(randomBytes(32).toString('hex'));
    salt = await store.getSalt();
  }
  if (!salt) throw new Error('pseudonym salt could not be created');
  return createPseudonymizer(salt);
}
