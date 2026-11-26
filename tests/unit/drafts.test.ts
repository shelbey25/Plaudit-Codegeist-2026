import { describe, expect, it } from 'vitest';
import type { TechnologyDraft } from '../../shared/schemas/simulation';
import { draftFromInput, MAX_DRAFTS, parseOtherEstimates, saveDraft, type DraftStore } from '../../src/simulation/drafts';
import { branchingModel } from '../support/simulation';

const model = branchingModel();
const draft = (input: Parameters<typeof draftFromInput>[1]) => draftFromInput(model, input, 'd1', '2026-11-25T00:00:00.000Z');

describe('drafting a technology from the agent', () => {
  it('turns percentages into shares and records exactly the fields the AI chose', () => {
    const d = draft({ name: 'Router', targetActivity: 'review', mode: 'assist', handlesPercent: 75, correctPercent: 90, humanTimeSavedPercent: 40, monthlyCost: 200 });
    expect(d.technology).toMatchObject({ name: 'Router', targetStateId: 'r', mode: 'assist', adoptionRate: 0.75, successRate: 0.9, humanTimeSaved: 0.4, monthlyCost: 200 });
    expect([...d.aiFields].sort()).toEqual(['adoptionRate', 'humanTimeSaved', 'mode', 'monthlyCost', 'successRate', 'targetStateId']);
  });

  it('keeps Plaudit defaults for anything not given, and does not label them as AI estimates', () => {
    const d = draft({ name: 'Bare' });
    expect(d.aiFields).toEqual([]);
    expect(d.technology.reviewRate).toBe(0.2);
    expect(d.technology.targetStateId).toBe('t');
  });

  it('accepts 0 and 100 but nothing outside them', () => {
    expect(draft({ name: 'x', handlesPercent: 0, correctPercent: 100 }).technology).toMatchObject({ adoptionRate: 0, successRate: 1 });
    expect(() => draft({ name: 'x', handlesPercent: 101 })).toThrow(/handlesPercent must be a percentage from 0 to 100/);
    expect(() => draft({ name: 'x', correctPercent: -1 })).toThrow(/percentage/);
    expect(() => draft({ name: 'x', monthlyCost: -5 })).toThrow(/monthlyCost must be a number of zero or more/);
    expect(() => draft({ name: 'x', minutesPerCase: 'soon' })).toThrow(/minutesPerCase/);
  });

  it('refuses an activity that does not exist, and lists the real ones', () => {
    expect(() => draft({ name: 'x', targetActivity: 'Billing' })).toThrow(/Triage, Work, Escalated, Review/);
    // Done cannot be the target: nothing leaves it on purpose.
    expect(() => draft({ name: 'x', targetActivity: 'Done' })).toThrow(/No activity is called that/);
  });

  it('refuses unknown modes and categories rather than guessing', () => {
    expect(() => draft({ name: 'x', mode: 'magic' })).toThrow(/automate, assist, auto_resolve/);
    expect(() => draft({ name: 'x', category: 'robot' })).toThrow(/Category must be one of/);
  });

  it('needs a name, and strips control characters from text', () => {
    expect(() => draft({ name: '  ' })).toThrow(/name/);
    const d = draft({ name: 'A\u0000B', description: 'line\nbreak' });
    expect(d.technology.name).toBe('A B');
    expect(d.description).toBe('line break');
  });

  it('refuses a draft the simulator would reject', () => {
    expect(() => draft({ name: 'x', minutesPerCase: 1e9 })).toThrow(/outside the allowed ranges/);
  });
});

describe('figures sent as text', () => {
  it('reads name=value pairs separated by semicolons, commas, or lines', () => {
    expect(parseOtherEstimates('minutesPerCase=2; reviewedPercent: 20%\ncostPerCase=$0.05, category=automation')).toEqual({
      minutesPerCase: 2,
      reviewedPercent: 20,
      costPerCase: 0.05,
      category: 'automation',
    });
    expect(parseOtherEstimates('implementationCost = 15,000')).toEqual({ implementationCost: 15000 });
    expect(parseOtherEstimates(undefined)).toEqual({});
    expect(parseOtherEstimates('')).toEqual({});
  });

  it('refuses unknown names and unreadable text so a typo is never silently dropped', () => {
    expect(() => parseOtherEstimates('reviewPercent=20')).toThrow(/Unknown figure reviewPercent/);
    expect(() => parseOtherEstimates('twenty percent')).toThrow(/Could not read/);
    expect(() => parseOtherEstimates(5)).toThrow(/must be text/);
  });

  it('feeds the same checks as direct inputs, and direct inputs win', () => {
    const d = draft({ name: 'x', handlesPercent: 50, otherEstimates: 'handlesPercent=90; reviewMinutes=4' });
    expect(d.technology).toMatchObject({ adoptionRate: 0.5, reviewMinutes: 4 });
    expect(d.aiFields).toContain('reviewMinutes');
    expect(() => draft({ name: 'x', otherEstimates: 'reviewedPercent=' })).toThrow(/Could not read|percentage/);
    expect(() => draft({ name: 'x', otherEstimates: 'reviewedPercent=150' })).toThrow(/percentage/);
  });
});

describe('storing drafts', () => {
  const memory = (): DraftStore & { drafts: TechnologyDraft[] } => {
    const store = {
      drafts: [] as TechnologyDraft[],
      listDrafts: async () => store.drafts,
      putDrafts: async (_: string, drafts: TechnologyDraft[]) => {
        store.drafts = drafts;
      },
    };
    return store;
  };

  it('keeps the newest first and stops at the limit', async () => {
    const store = memory();
    for (let i = 0; i < MAX_DRAFTS; i++) await saveDraft(store, '1', { ...draft({ name: `n${i}` }), id: `d${i}` });
    expect(store.drafts[0]!.id).toBe(`d${MAX_DRAFTS - 1}`);
    await expect(saveDraft(store, '1', draft({ name: 'one more' }))).rejects.toThrow(/delete some/);
    expect(store.drafts).toHaveLength(MAX_DRAFTS);
  });
});
