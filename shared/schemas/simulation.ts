/**
 * What a person configures for a simulation, and what comes back. Validated at
 * the resolver boundary. Nothing here refers to Jira.
 */
import { z } from 'zod';
import type { DistributionSummary, SimulationReadiness } from './api';
import type { StateCategory } from './workflow';

export const SIMULATION_MODEL_VERSION = 2 as const;

export const technologyCategories = [
  'ai_support_agent',
  'ai_classification',
  'ai_document_processing',
  'ai_recommendation',
  'automation',
  'custom',
] as const;

/** How the technology changes the target activity. */
export const interventionModes = ['automate', 'assist', 'auto_resolve'] as const;
export type InterventionMode = (typeof interventionModes)[number];

const share = z.number().min(0).max(1);
const money = z.number().min(0).max(1e9);
const minutes = z.number().min(0).max(10_000);

/**
 * New time a technology brings with it, often missed in vendor estimates:
 *  - slower_work: people work more slowly at an activity, for example with a
 *    harder interface, until they learn it;
 *  - new_step: a new piece of work after an activity for some cases, for
 *    example handling complaints about an AI receptionist;
 *  - training: one-off hours per person.
 */
export const sideEffectKinds = ['slower_work', 'new_step', 'training'] as const;
export type SideEffectKind = (typeof sideEffectKinds)[number];
/** Which cases a new step follows: those the technology handled, those where it failed, or every case. */
export const appliesToOptions = ['handled', 'failed', 'all'] as const;
const effectLabel = z.string().trim().min(1).max(80);
const effectReason = z.string().max(500).optional();
export const sideEffectSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('slower_work'),
    label: effectLabel,
    reason: effectReason,
    /** Null means every activity. */
    stateId: z.string().min(1).max(64).nullable(),
    /** Extra hands-on time at go-live, as a share: 0.4 is 40% slower. */
    extraShare: z.number().min(0).max(5),
    /** Extra hands-on time that remains once people have learned. */
    lastingShare: z.number().min(0).max(5),
    /** Days for the extra time to fall from extraShare to lastingShare, starting on the first measured day. */
    learningDays: z.number().min(0).max(365),
  }),
  z.object({
    kind: z.literal('new_step'),
    label: effectLabel,
    reason: effectReason,
    afterStateId: z.string().min(1).max(64),
    appliesTo: z.enum(appliesToOptions),
    chance: share,
    workMinutes: minutes,
    /** Mean waiting before someone picks it up. */
    waitHours: z.number().min(0).max(2000),
  }),
  z.object({
    kind: z.literal('training'),
    label: effectLabel,
    reason: effectReason,
    hoursPerPerson: z.number().min(0).max(500),
    /** Can differ from the people concurrently staffing a shift. Older runs use peopleAvailable. */
    trainees: z.number().int().min(1).max(10000).optional(),
  }),
]);
export type SideEffect = z.infer<typeof sideEffectSchema>;
export const MAX_SIDE_EFFECTS = 8;

export const technologySchema = z.object({
  name: z.string().trim().min(1).max(80),
  category: z.enum(technologyCategories),
  targetStateId: z.string().min(1).max(64),
  mode: z.enum(interventionModes),
  /** Share of cases reaching the activity that the technology handles. */
  adoptionRate: share,
  /** Share of handled cases it completes correctly. */
  successRate: share,
  /** Technology processing time per case. */
  techMinutes: minutes,
  /** Assist only: share of human hands-on time it removes. */
  humanTimeSaved: share,
  /** Share of the non-work waiting in the activity that disappears when it succeeds. */
  waitingReduction: share,
  /** Share of successful outputs a person checks, and how long that takes. */
  reviewRate: share,
  reviewMinutes: minutes,
  /** Extra human time when it fails, on top of doing the work by hand. */
  recoveryMinutes: minutes,
  implementationCost: money,
  monthlyCost: money,
  costPerCase: z.number().min(0).max(10_000),
  /** Absent in runs saved before new time costs existed. */
  sideEffects: z.array(sideEffectSchema).max(MAX_SIDE_EFFECTS).optional(),
});
export type TechnologyConfig = z.infer<typeof technologySchema>;

/** When people work. Off by default: people are then available around the clock. */
export const scheduleSchema = z
  .object({
    enabled: z.boolean(),
    /** Monday first. */
    workingDays: z.array(z.boolean()).length(7).refine((days) => days.some(Boolean), 'choose at least one working day'),
    startHour: z.number().int().min(0).max(23),
    endHour: z.number().int().min(1).max(24),
    utcOffsetHours: z.number().min(-12).max(14),
  })
  .refine((s) => s.endHour > s.startHour, 'working hours must end after they start');
export type Schedule = z.infer<typeof scheduleSchema>;
export const DEFAULT_SCHEDULE: Schedule = { enabled: false, workingDays: [true, true, true, true, true, false, false], startHour: 9, endHour: 17, utcOffsetHours: 0 };

export const operationsSchema = z.object({
  /** People available to do hands-on work at any moment. */
  peopleAvailable: z.number().int().min(1).max(1000),
  /** Hands-on human minutes per visit, by state ID. */
  workMinutes: z.record(z.string().max(64), minutes),
  /** -0.5 means half the observed arrivals, 1 means double. */
  workloadChange: z.number().min(-0.9).max(5),
  resolutionTargetHours: z.number().min(0.25).max(10_000),
  hourlyCost: money,
  /** Share of released human time that becomes cash savings, for example by avoiding a hire. */
  savingsRealization: share,
  /** Runs saved before working hours existed have none, and keep their original behavior. */
  schedule: scheduleSchema.default(DEFAULT_SCHEDULE),
  /** Set when the people figure was taken from the size of the linked Atlassian teams. */
  peopleFrom: z.enum(['teams']).optional(),
  /** Work that cannot close until other work does, as history shows. Absent in older runs, which simulated none. */
  dependencies: z.object({ blocked: z.boolean(), children: z.boolean() }).optional(),
  /**
   * The team split into the roles found in history, each doing only its own statuses.
   * When enabled, peopleAvailable is the sum of people. Absent or disabled: one shared team.
   */
  roles: z
    .object({
      enabled: z.boolean(),
      people: z.record(z.string().regex(/^role-\d{1,2}$/), z.number().int().min(0).max(1000)),
    })
    .optional(),
});
export type OperationsConfig = z.infer<typeof operationsSchema>;

/** Most runs one simulation may have. Results stay the same size however many there are. */
export const MAX_REPLICATIONS = 500;

export const runSchema = z.object({
  days: z.number().int().min(7).max(180),
  replications: z.number().int().min(10).max(MAX_REPLICATIONS),
  seed: z.number().int().min(0).max(2_147_483_647),
});
export type RunConfig = z.infer<typeof runSchema>;

export const criteriaSchema = z.object({
  /** Median resolution time must fall by at least this share. */
  medianReduction: share.nullable(),
  /** Resolution target compliance must rise by at least this many points (0.1 = 10 points). */
  targetComplianceGain: share.nullable(),
  positiveNetBenefit: z.boolean(),
  /** Human hours must fall without more rework. */
  lessWorkNoMoreRework: z.boolean(),
});
export type SuccessCriteria = z.infer<typeof criteriaSchema>;

export const simulationConfigSchema = z.object({
  technology: technologySchema,
  operations: operationsSchema,
  run: runSchema,
  criteria: criteriaSchema,
});
export type SimulationConfig = z.infer<typeof simulationConfigSchema>;

/** Where a value came from, shown beside every input and assumption. */
/** atlassian: from Atlassian records, such as team membership in Teamwork Graph. */
export type ValueSource = 'measured' | 'assumed' | 'ai_estimate' | 'atlassian';

export interface ModelStateView {
  id: string;
  name: string;
  category: StateCategory;
  visitsMeasured: number;
  visitsPerDay: number;
  medianSojournSeconds: number | null;
  defaultWorkMinutes: number;
  /** Whether the default was measured from logged work. Absent for older models. */
  workSource?: ValueSource;
}

export interface SimulationSetup {
  aiFillEnabled?: boolean;
  importJobId: string;
  window: { from: string; to: string };
  states: ModelStateView[];
  defaults: Omit<SimulationConfig, 'technology'> & { technology: Omit<TechnologyConfig, 'targetStateId'> & { targetStateId: string | null } };
  sources: { peopleAvailable: ValueSource; workMinutes: ValueSource; arrivals: ValueSource };
  observed: { arrivalsPerDay: number; medianCycleSeconds: number | null; completionsPerDay: number; distinctActors: number };
  warnings: string[];
  /** Whether this history can be simulated. */
  readiness: SimulationReadiness;
  /** Blocked work, parent items, and roles found in history. Absent for imports made before they were read. */
  dependencies?: {
    blocked: { share: number; cases: number; heldHours: number | null; respected: number | null };
    children: { share: number; cases: number; heldHours: number | null; respected: number | null };
    roles: { id: string; states: string[]; people: number; share: number; suggested: number; shared: boolean }[];
  };
  /** Built from sample history Plaudit generated. */
  sample?: boolean;
}

export type RunStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

/** Mean and the middle 90% across replications. */
export interface Spread {
  mean: number;
  p5: number;
  p50: number;
  p95: number;
  /** Standard deviation across runs; its square is the variance. Absent in runs saved before it was kept. */
  sd?: number;
  /** Runs with a value. */
  n?: number;
  /**
   * 95% confidence interval for the mean, from Student's t. It measures the
   * simulation's own randomness given the inputs, not whether the inputs are right.
   */
  ci95?: [number, number];
}

/** hours is elapsed time, shown in hours or days; workHours is an amount of work, always in hours. */
export type PrecisionUnit = 'hours' | 'workHours' | 'money' | 'points' | 'count';

/** How precisely the runs pin down one change, technology minus baseline, paired run by run. */
export interface PrecisionRow {
  label: string;
  unit: PrecisionUnit;
  change: Spread;
  /** Runs where the change went the better way, as a share with its 95% Wilson interval. */
  improved: { share: number; low: number; high: number };
  /** Half the 95% interval as a share of the mean change. Null when the mean change is zero. */
  relativeHalfWidth: number | null;
  /** Runs needed for the interval to be within 5% of the mean either way. Null when the mean change is zero. */
  runsForFivePercent: number | null;
}

export type FactorLevel = 'good' | 'fair' | 'poor';
export interface ConfidenceFactor {
  label: string;
  level: FactorLevel;
  detail: string;
}

export interface ConfidenceReport {
  runs: number;
  precision: PrecisionRow[];
  /** 95% Wilson interval for the share of runs meeting every criterion. Null without criteria. */
  successInterval: [number, number] | null;
  /** 95% Wilson interval for the share of runs with a positive annual net benefit. */
  positiveInterval: [number, number];
  /** A heuristic summary of the data and inputs, never a probability. */
  data: { level: 'high' | 'medium' | 'low'; factors: ConfidenceFactor[] };
  notes: string[];
}

/** People who do the same statuses, found in history, and what the technology changes for them. */
export interface RoleResult {
  id: string;
  /** Group A, Group B, and so on, or Shared for people who work across groups. */
  label: string;
  /** Statuses they handle, by name. */
  states: string[];
  peopleInHistory: number;
  /** Null when one shared team was simulated. */
  peopleSimulated: number | null;
  /** Their share of moves out of the status the technology acts on. */
  shareOfTarget: number;
  handsOnHoursPerMonth: { baseline: Spread; technology: Spread; change: Spread };
  /** Share of their scheduled time spent busy. Only when roles were simulated separately. */
  utilization: { baseline: Spread; technology: Spread } | null;
}

export interface RelationResult {
  kind: 'blocked' | 'children';
  /** In history. */
  share: number;
  cases: number;
  outside: number;
  /** Median hours held up in history. */
  heldHours: number | null;
  /** Whether the simulation held these cases until the work they wait on closed. */
  simulated: boolean;
  /** Simulated cases a month in this relation. */
  casesPerMonth: Spread | null;
  /** Mean hours to resolve these cases. */
  resolutionHours: { baseline: Spread; technology: Spread; change: Spread } | null;
  /** In history, the share where the waiting case closed last. */
  respected?: number | null;
}

export interface DependencyReport {
  rolesSimulated: boolean;
  roles: RoleResult[];
  /** Other statuses that share people with the one the technology acts on, by share of their moves. */
  sharedWith: { state: string; share: number }[];
  relations: RelationResult[];
  /** Hours a month cases spent ready to close but waiting on other work. Null when none were held. */
  heldHoursPerMonth: { baseline: Spread; technology: Spread } | null;
  /** What it might interfere with, in plain sentences. */
  findings: string[];
  notes: string[];
}

export interface ScenarioResult {
  meanResolutionHours: Spread;
  medianResolutionHours: Spread;
  p90ResolutionHours: Spread;
  completedPerDay: Spread;
  backlogAtEnd: Spread;
  averageQueue: Spread;
  humanUtilization: Spread;
  humanHoursPerMonth: Spread;
  targetCompliance: Spread;
  reworkRate: Spread;
  escalationRate: Spread;
  techCasesPerMonth: Spread;
  operatingCostPerMonth: Spread;
}

export interface FinancialResult {
  releasedHoursPerMonth: Spread;
  releasedValuePerMonth: Spread;
  techCostPerMonth: Spread;
  monthlyNetBenefit: Spread;
  annualNetBenefit: Spread;
  /** Null when there is no technology cost to divide by. */
  firstYearRoi: Spread | null;
  /** Months. Null when no replication pays back. */
  paybackMonths: number | null;
  /** Share of released time that must become savings to break even. Null when no time is released. */
  breakEvenRealization: number | null;
  probabilityPositive: number;
  /** One-off training, counted in the first year with implementation. Absent in older runs. */
  trainingHours?: number;
  trainingCost?: number;
  /** Mean monthly net before setup and training, allowing for temporary learning. */
  learning?: { monthOne: number; monthTwelve: number; afterLearning: number; firstYearAdjustment: number };
}

/** What one new time cost added, in the technology scenario. */
export interface SideEffectResult {
  label: string;
  kind: SideEffectKind;
  /** Hands-on hours a month it added. Training is one-off and has none. */
  hoursPerMonth: Spread | null;
  /** Cases a month that took the new step. New steps only. */
  casesPerMonth: Spread | null;
}

export interface HoldoutMeasure {
  label: string;
  unit: 'hours' | 'per_day' | 'cases' | 'share';
  observed: number | null;
  simulated: number;
  error: number | null;
}

/** The model is built from the earlier part of the history and asked to reproduce the later part. */
export interface HoldoutValidation {
  trainingDays: number;
  holdoutDays: number;
  measures: HoldoutMeasure[];
  limitations: string[];
}

export interface Validation {
  observedMedianCycleHours: number | null;
  simulatedMedianResolutionHours: number;
  medianError: number | null;
  observedCompletionsPerDay: number;
  simulatedCompletionsPerDay: number;
  throughputError: number | null;
  limitations: string[];
  /** Null with a reason when the history is too short to split. */
  holdout: HoldoutValidation | null;
  holdoutUnavailable: string | null;
}

export type SensitivityKey = 'successRate' | 'adoptionRate' | 'techMinutes' | 'reviewRate' | 'costMultiplier' | 'workloadChange' | 'peopleAvailable';

export interface SensitivityPoint {
  value: number;
  annualNetBenefit: number;
  medianResolutionHours: number;
  probabilityOfSuccess: number | null;
}

export interface SensitivityParameter {
  key: SensitivityKey;
  label: string;
  unit: 'share' | 'minutes' | 'multiplier' | 'people';
  current: number;
  points: SensitivityPoint[];
  /** Where annual net benefit crosses zero. Null when it never does in the range tried. */
  breakEven: { value: number; direction: 'above' | 'below' } | null;
  summary: string;
}

export interface SensitivityResult {
  replicationsPerPoint: number;
  parameters: SensitivityParameter[];
}

export type Recommendation = 'proceed_to_pilot' | 'revise_technology' | 'gather_evidence';

export interface SimulationResults {
  baseline: ScenarioResult;
  technology: ScenarioResult;
  /** Technology minus baseline, paired by replication. */
  difference: ScenarioResult;
  financial: FinancialResult;
  probabilityOfSuccess: number | null;
  criteriaUsed: string[];
  validation: Validation;
  recommendation: { verdict: Recommendation; reasons: string[] };
  /** Null for runs saved before it existed. */
  sensitivity: SensitivityResult | null;
  /** Absent for runs saved before new time costs existed. */
  sideEffects?: SideEffectResult[];
  assumptions: { label: string; value: string; source: ValueSource }[];
  /** Absent for runs saved before they existed. */
  confidence?: ConfidenceReport;
  /** Null when the import predates dependency data. Absent for older runs. */
  dependencies?: DependencyReport | null;
}

export interface SimulationSummary {
  id: string;
  name: string;
  status: RunStatus;
  progress: number;
  createdAt: string;
  completedAt: string | null;
  headline: string | null;
  /** Saved with new list entries so a sample estimate stays labelled after real data replaces it. */
  sampleHistory?: boolean;
  importJobId?: string;
}

export interface SimulationRunView extends SimulationSummary {
  config: SimulationConfig;
  /** Technology inputs drafted by an AI and approved by running them. */
  aiEstimatedFields: string[];
  modelVersion: number;
  importJobId: string;
  error: string | null;
  results: SimulationResults | null;
}

/** A technology profile drafted by AI, waiting for a person to check it. */
export interface TechnologyDraft {
  id: string;
  createdAt: string;
  /** Plaudit Analyst in Rovo, or Fill in with AI on the Simulate tab. Absent on drafts saved before it was recorded. */
  source?: 'rovo' | 'fill';
  technology: TechnologyConfig;
  /** What the person asked for, in their words. */
  description: string;
  /** Fields whose values the AI estimated, and "sideEffects.<index>" for new time costs it drafted. The rest are Plaudit defaults. */
  aiFields: string[];
}

export type { DistributionSummary };
