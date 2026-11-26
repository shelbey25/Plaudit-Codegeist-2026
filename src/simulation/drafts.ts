import { technologyCategories, interventionModes, technologySchema, type TechnologyConfig, type TechnologyDraft } from '../../shared/schemas/simulation';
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
  const aiFields: (keyof TechnologyConfig)[] = [];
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
