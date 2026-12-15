import {
  appliesToOptions,
  interventionModes,
  MAX_SIDE_EFFECTS,
  sideEffectKinds,
  sideEffectSchema,
  technologyCategories,
  technologySchema,
  type SideEffect,
  type TechnologyConfig,
  type TechnologyDraft,
} from '../../shared/schemas/simulation';
import { AppError } from '../services/errors';
import type { WorkflowModel } from './model';
import { toSetup } from './setup';

/**
 * Technology profiles drafted by the Rovo agent (FR-009). The agent turns a
 * description into inputs; a person must check them in the Simulate tab, and
 * every figure it chose stays labelled as an AI estimate. Drafts never run on
 * their own.
 */
export const MAX_DRAFTS = 10;

export interface DraftStore {
  listDrafts(projectId: string): Promise<TechnologyDraft[]>;
  putDrafts(projectId: string, drafts: TechnologyDraft[]): Promise<void>;
}

/** What the agent may send. Percentages arrive as 0 to 100, as people say them. */
export interface DraftInput {
  name?: unknown;
  description?: unknown;
  /** "name=value" pairs for the figures that do not fit in Forge's ten action inputs. */
  otherEstimates?: unknown;
  category?: unknown;
  targetActivity?: unknown;
  mode?: unknown;
  handlesPercent?: unknown;
  correctPercent?: unknown;
  minutesPerCase?: unknown;
  humanTimeSavedPercent?: unknown;
  waitingRemovedPercent?: unknown;
  reviewedPercent?: unknown;
  reviewMinutes?: unknown;
  failureMinutes?: unknown;
  implementationCost?: unknown;
  monthlyCost?: unknown;
  costPerCase?: unknown;
}

const PERCENT_FIELDS: [keyof DraftInput, keyof TechnologyConfig][] = [
  ['handlesPercent', 'adoptionRate'],
  ['correctPercent', 'successRate'],
  ['humanTimeSavedPercent', 'humanTimeSaved'],
  ['waitingRemovedPercent', 'waitingReduction'],
  ['reviewedPercent', 'reviewRate'],
];
const NUMBER_FIELDS: [keyof DraftInput, keyof TechnologyConfig][] = [
  ['minutesPerCase', 'techMinutes'],
  ['reviewMinutes', 'reviewMinutes'],
  ['failureMinutes', 'recoveryMinutes'],
  ['implementationCost', 'implementationCost'],
  ['monthlyCost', 'monthlyCost'],
  ['costPerCase', 'costPerCase'],
];

/** Names the agent may use in otherEstimates. Anything else is refused so a typo is not silently dropped. */
export const OTHER_ESTIMATE_NAMES = ['minutesPerCase', 'humanTimeSavedPercent', 'waitingRemovedPercent', 'reviewedPercent', 'reviewMinutes', 'failureMinutes', 'costPerCase', 'category', 'handlesPercent', 'correctPercent', 'implementationCost', 'monthlyCost'] as const;

export function parseOtherEstimates(value: unknown): DraftInput {
  if (value === undefined || value === null || value === '') return {};
  if (typeof value !== 'string') throw new AppError('INVALID_INPUT', 'otherEstimates must be text such as "minutesPerCase=2; reviewedPercent=20".');
  const out: Record<string, unknown> = {};
  for (const part of value.split(/[;\n]+|,(?=\s*[A-Za-z]+\s*[=:])/)) {
    const pair = part.trim();
    if (!pair) continue;
    const match = /^([A-Za-z]+)\s*[=:]\s*(.+)$/.exec(pair);
    if (!match) throw new AppError('INVALID_INPUT', `Could not read "${pair.slice(0, 40)}". Use name=value pairs separated by semicolons.`);
    const name = match[1]!;
    const raw = match[2]!;
    if (!(OTHER_ESTIMATE_NAMES as readonly string[]).includes(name)) throw new AppError('INVALID_INPUT', `Unknown figure ${name.slice(0, 40)}. Use one of: ${OTHER_ESTIMATE_NAMES.join(', ')}.`);
    const text = raw.trim().replace(/[$,%]/g, '');
    out[name] = name === 'category' ? text : text === '' ? NaN : Number(text);
  }
  return out;
}

export function draftFromInput(model: WorkflowModel, given: DraftInput, id: string, now: string): TechnologyDraft {
  // Figures given as their own inputs win over the same figure inside otherEstimates.
  const direct = Object.fromEntries(Object.entries(given).filter(([key, value]) => key !== 'otherEstimates' && value !== undefined && value !== null && value !== ''));
  const input: DraftInput = { ...parseOtherEstimates(given.otherEstimates), ...direct };
  const defaults = toSetup(model).defaults.technology;
  const text = (value: unknown, max: number) => (typeof value === 'string' ? value.replace(/[\p{Cc}]+/gu, ' ').trim().slice(0, max) : '');
  const aiFields: string[] = [];
  const technology: Record<string, unknown> = { ...defaults };

  const name = text(input.name, 80);
  if (!name) throw new AppError('INVALID_INPUT', 'Give the technology a name.');
  technology.name = name;

  const activity = text(input.targetActivity, 120).toLowerCase();
  const candidates = model.states.filter((s) => s.category !== 'done' && s.exitChance > 0);
  if (activity) {
    const match = candidates.find((s) => s.name.toLowerCase() === activity);
    if (!match) throw new AppError('INVALID_INPUT', `No activity is called that. Choose one of: ${candidates.map((s) => s.name).join(', ')}.`);
    technology.targetStateId = match.id;
    aiFields.push('targetStateId');
  }
  if (!technology.targetStateId) throw new AppError('INVALID_INPUT', 'Say which activity the technology acts on.');

  const category = text(input.category, 40);
  if (category) {
    if (!(technologyCategories as readonly string[]).includes(category)) throw new AppError('INVALID_INPUT', `Category must be one of: ${technologyCategories.join(', ')}.`);
    technology.category = category;
    aiFields.push('category');
  }
  const mode = text(input.mode, 40);
  if (mode) {
    if (!(interventionModes as readonly string[]).includes(mode)) throw new AppError('INVALID_INPUT', `Mode must be one of: ${interventionModes.join(', ')}.`);
    technology.mode = mode;
    aiFields.push('mode');
  }
  for (const [from, to] of PERCENT_FIELDS) {
    if (input[from] === undefined || input[from] === null) continue;
    const value = Number(input[from]);
    if (!Number.isFinite(value) || value < 0 || value > 100) throw new AppError('INVALID_INPUT', `${String(from)} must be a percentage from 0 to 100.`);
    technology[to] = value / 100;
    aiFields.push(to);
  }
  for (const [from, to] of NUMBER_FIELDS) {
    if (input[from] === undefined || input[from] === null) continue;
    const value = Number(input[from]);
    if (!Number.isFinite(value) || value < 0) throw new AppError('INVALID_INPUT', `${String(from)} must be a number of zero or more.`);
    technology[to] = value;
    aiFields.push(to);
  }

  const parsed = technologySchema.safeParse(technology);
  if (!parsed.success) throw new AppError('INVALID_INPUT', `The draft is outside the allowed ranges: ${parsed.error.issues[0]?.path.join('.')} ${parsed.error.issues[0]?.message}.`);
  return { id, createdAt: now, technology: parsed.data, description: text(input.description, 2000), aiFields };
}

export async function saveDraft(store: DraftStore, projectId: string, draft: TechnologyDraft): Promise<void> {
  const drafts = await store.listDrafts(projectId);
  if (drafts.length >= MAX_DRAFTS) throw new AppError('INVALID_INPUT', `There are already ${MAX_DRAFTS} drafts. Ask the person to delete some in the Simulate tab first.`);
  await store.putDrafts(projectId, [draft, ...drafts]);
}

/** What the agent may send to add a new time cost to a draft. Percentages are 0 to 100. */
export interface SideEffectInput {
  kind?: unknown;
  label?: unknown;
  activity?: unknown;
  appliesTo?: unknown;
  percent?: unknown;
  minutes?: unknown;
  /** "name=value" pairs: lastingPercent, learningDays, waitHours, hoursPerPerson, trainees. */
  otherFigures?: unknown;
  reason?: unknown;
}

const EFFECT_FIGURES = ['lastingPercent', 'learningDays', 'waitHours', 'hoursPerPerson', 'trainees'] as const;
const EVERY_ACTIVITY = new Set(['all', 'every activity', 'all activities', 'everywhere', 'any']);

/**
 * Builds one new time cost from the agent's figures and adds it to the draft.
 * Returns the defaults it had to use, so the agent can say so.
 */
export function addSideEffect(model: WorkflowModel, draft: TechnologyDraft, input: SideEffectInput): { draft: TechnologyDraft; effect: SideEffect; defaults: string[] } {
  const existing = draft.technology.sideEffects ?? [];
  if (existing.length >= MAX_SIDE_EFFECTS) throw new AppError('INVALID_INPUT', `This draft already has ${MAX_SIDE_EFFECTS} new time costs, the most allowed.`);
  const text = (value: unknown, max: number) => (typeof value === 'string' ? value.replace(/[\p{Cc}]+/gu, ' ').trim().slice(0, max) : '');
  const kind = text(input.kind, 20);
  if (!(sideEffectKinds as readonly string[]).includes(kind)) throw new AppError('INVALID_INPUT', `kind must be one of: ${sideEffectKinds.join(', ')}.`);
  const label = text(input.label, 80);
  if (!label) throw new AppError('INVALID_INPUT', 'Give the new time cost a short label, for example "Handling complaints".');
  const reason = text(input.reason, 500);
  const figures = parseFigures(input.otherFigures);
  const defaults: string[] = [];
  const number = (value: unknown, name: string, max: number): number | undefined => {
    if (value === undefined || value === null || value === '') return undefined;
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0 || n > max) throw new AppError('INVALID_INPUT', `${name} must be a number from 0 to ${max}.`);
    return n;
  };
  const activities = model.states.filter((s) => s.category !== 'done' && s.exitChance > 0);
  const activity = (required: boolean, allowEvery: boolean): string | null => {
    const wanted = text(input.activity, 120).toLowerCase();
    if (allowEvery && (!wanted || EVERY_ACTIVITY.has(wanted))) {
      if (!wanted) defaults.push('every activity');
      return null;
    }
    const match = activities.find((s) => s.name.toLowerCase() === wanted);
    if (!match) throw new AppError('INVALID_INPUT', `${required && !wanted ? 'Say which activity.' : 'No activity is called that.'} Choose one of: ${activities.map((s) => s.name).join(', ')}.`);
    return match.id;
  };

  let effect: SideEffect;
  if (kind === 'slower_work') {
    const extra = number(input.percent, 'percent', 500);
    if (extra === undefined) throw new AppError('INVALID_INPUT', 'Give percent: how much longer hands-on work takes at first, for example 40.');
    let lasting = number(figures.lastingPercent, 'lastingPercent', 500);
    let days = number(figures.learningDays, 'learningDays', 365);
    if (lasting === undefined) {
      lasting = 0;
      defaults.push('no lasting slowdown once learned');
    }
    if (days === undefined) {
      days = 30;
      defaults.push('30 days to learn');
    }
    if (lasting > extra) throw new AppError('INVALID_INPUT', 'lastingPercent cannot be more than percent, the slowdown at first.');
    effect = { kind, label, reason, stateId: activity(false, true), extraShare: extra / 100, lastingShare: lasting / 100, learningDays: days };
  } else if (kind === 'new_step') {
    const chance = number(input.percent, 'percent', 100);
    const work = number(input.minutes, 'minutes', 10_000);
    if (chance === undefined || work === undefined) throw new AppError('INVALID_INPUT', 'Give percent, the share of cases that need the new step, and minutes, the hands-on time it takes.');
    const appliesRaw = text(input.appliesTo, 20) || 'handled';
    if (!input.appliesTo) defaults.push('follows cases the technology handled');
    if (!(appliesToOptions as readonly string[]).includes(appliesRaw)) throw new AppError('INVALID_INPUT', `appliesTo must be one of: ${appliesToOptions.join(', ')}.`);
    let wait = number(figures.waitHours, 'waitHours', 2000);
    if (wait === undefined) {
      wait = 0;
      defaults.push('no waiting before the new step');
    }
    effect = { kind, label, reason, afterStateId: activity(true, false)!, appliesTo: appliesRaw as (typeof appliesToOptions)[number], chance: chance / 100, workMinutes: work, waitHours: wait };
  } else {
    let hours = number(figures.hoursPerPerson, 'hoursPerPerson', 500);
    if (hours === undefined) {
      const minutes = number(input.minutes, 'minutes', 30_000);
      if (minutes === undefined) throw new AppError('INVALID_INPUT', 'Give hoursPerPerson in otherFigures, for example "hoursPerPerson=4".');
      hours = minutes / 60;
    }
    const trainees = number(figures.trainees, 'trainees', 10000);
    if (trainees == null) defaults.push('training headcount follows concurrent staffing until edited');
    effect = { kind: 'training', label, reason, hoursPerPerson: hours, ...(trainees == null ? {} : { trainees }) };
  }
  const parsed = sideEffectSchema.safeParse(effect);
  if (!parsed.success) throw new AppError('INVALID_INPUT', `The new time cost is outside the allowed ranges: ${parsed.error.issues[0]?.message}.`);
  const index = existing.length;
  return {
    draft: { ...draft, technology: { ...draft.technology, sideEffects: [...existing, parsed.data] }, aiFields: [...draft.aiFields, `sideEffects.${index}`] },
    effect: parsed.data,
    defaults,
  };
}

function parseFigures(value: unknown): Record<string, unknown> {
  if (value === undefined || value === null || value === '') return {};
  if (typeof value !== 'string') throw new AppError('INVALID_INPUT', 'otherFigures must be text such as "learningDays=30; lastingPercent=10".');
  const out: Record<string, unknown> = {};
  for (const part of value.split(/[;\n]+|,(?=\s*[A-Za-z]+\s*[=:])/)) {
    const pair = part.trim();
    if (!pair) continue;
    const match = /^([A-Za-z]+)\s*[=:]\s*(.+)$/.exec(pair);
    if (!match) throw new AppError('INVALID_INPUT', `Could not read "${pair.slice(0, 40)}". Use name=value pairs separated by semicolons.`);
    const name = match[1]!;
    if (!(EFFECT_FIGURES as readonly string[]).includes(name)) throw new AppError('INVALID_INPUT', `Unknown figure ${name.slice(0, 40)}. Use one of: ${EFFECT_FIGURES.join(', ')}.`);
    const text = match[2]!.trim().replace(/[$,%h]/g, '');
    out[name] = text === '' ? NaN : Number(text);
  }
  return out;
}

/** The named draft, or the newest. */
export function findDraft(drafts: readonly TechnologyDraft[], name: unknown): TechnologyDraft | undefined {
  const wanted = typeof name === 'string' ? name.trim().toLowerCase() : '';
  return wanted ? drafts.find((d) => d.technology.name.toLowerCase() === wanted) : drafts[0];
}
