/**
 * SYNTHETIC DATA. Generates records shaped like Jira Cloud REST v3 responses.
 *
 * Used by automated tests and the local UI preview. Never imported by `src/`, so
 * it cannot reach a deployed app. Every issue key starts with DEMO.
 */
export interface RawIssue {
  id: string;
  key: string;
  fields: Record<string, unknown>;
}
export interface RawHistory {
  id: string;
  created: string | number;
  author: Record<string, unknown>;
  items: Record<string, unknown>[];
}
export interface SyntheticIssue {
  issue: RawIssue;
  histories: RawHistory[];
}
/** Counted while generating, so tests do not rely on the code under test. */
export interface GroundTruth {
  issues: number;
  statusChanges: number;
  assignmentChanges: number;
  reopenedIssues: number;
  doneIssues: number;
  openIssues: number;
  /** Issues carrying each label. */
  labels: Record<string, number>;
}
export interface SyntheticProject {
  project: { id: string; key: string; name: string; projectTypeKey: string };
  statuses: { id: string; name: string; statusCategory: { key: string } }[];
  issues: SyntheticIssue[];
  truth: GroundTruth;
}

const STATUS = {
  open: { id: '1', name: 'Waiting for support', statusCategory: { key: 'new' } },
  triage: { id: '10', name: 'Triage', statusCategory: { key: 'indeterminate' } },
  progress: { id: '3', name: 'In progress', statusCategory: { key: 'indeterminate' } },
  customer: { id: '11', name: 'Waiting for customer', statusCategory: { key: 'indeterminate' } },
  escalated: { id: '12', name: 'Escalated', statusCategory: { key: 'indeterminate' } },
  review: { id: '13', name: 'Pending review', statusCategory: { key: 'indeterminate' } },
  resolved: { id: '5', name: 'Resolved', statusCategory: { key: 'done' } },
} as const;
type StatusKey = keyof typeof STATUS;

const CATEGORIES = [
  { id: '101', name: 'Password reset', weight: 0.3, escalate: 0.02, review: 0, speed: 0.35 },
  { id: '102', name: 'Account access', weight: 0.22, escalate: 0.06, review: 0.25, speed: 0.8 },
  { id: '103', name: 'Hardware problem', weight: 0.16, escalate: 0.12, review: 0.05, speed: 1.8 },
  { id: '104', name: 'Software installation', weight: 0.16, escalate: 0.05, review: 0.2, speed: 1.1 },
  { id: '105', name: 'Network issue', weight: 0.11, escalate: 0.22, review: 0.05, speed: 1.4 },
  { id: '106', name: 'Security escalation', weight: 0.05, escalate: 0.7, review: 0.6, speed: 1.6 },
] as const;
const PRIORITIES = [
  { id: '2', name: 'High', weight: 0.2 },
  { id: '3', name: 'Medium', weight: 0.55 },
  { id: '4', name: 'Low', weight: 0.25 },
] as const;

const LABELS = [
  { name: 'booking-client', chance: 0.18 },
  { name: 'onboarding', chance: 0.12 },
  { name: 'vip', chance: 0.06 },
  { name: 'Rückfrage / 確認', chance: 0.03 },
] as const;

const HOUR = 3_600_000;

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export interface GenerateOptions {
  seed: number;
  count: number;
  from: string;
  to: string;
}

export function generateProject(options: GenerateOptions): SyntheticProject {
  const random = mulberry32(options.seed);
  const start = Date.parse(options.from);
  const end = Date.parse(options.to);
  const truth: GroundTruth = { issues: 0, statusChanges: 0, assignmentChanges: 0, reopenedIssues: 0, doneIssues: 0, openIssues: 0, labels: {} };
  // A separate stream, so adding labels does not change the histories for a seed.
  const labelRandom = mulberry32(options.seed ^ 0x5f3759df);
  let historyId = 50_000;

  const exponential = (meanHours: number) => -Math.log(1 - random()) * meanHours * HOUR;
  const pick = <T extends { weight: number }>(options: readonly T[]): T => {
    let roll = random() * options.reduce((sum, option) => sum + option.weight, 0);
    for (const option of options) {
      roll -= option.weight;
      if (roll <= 0) return option;
    }
    return options[options.length - 1]!;
  };

  const issues: SyntheticIssue[] = [];
  for (let n = 1; n <= options.count; n += 1) {
    const category = pick(CATEGORIES);
    const priority = pick(PRIORITIES);
    const created = Math.floor(start + random() * (end - start));
    const histories: RawHistory[] = [];
    let at = created;
    let status: StatusKey = 'open';
    let assignee: string | null = null;
    let resolvedAt: number | null = null;
    let reopened = false;

    const record = (items: RawHistory['items'], author: string): void => {
      historyId += 1;
      histories.push({
        id: String(historyId),
        // Alternates the two timestamp shapes seen in official examples.
        created: historyId % 2 === 0 ? jiraDate(at) : at,
        author: { accountId: author, accountType: author.startsWith('app') ? 'app' : 'atlassian', displayName: 'Synthetic Person' },
        items,
      });
    };
    const agent = () => `agent-${Math.floor(random() * 9)}`;

    /** Returns false once the next step would fall after the end of the range. */
    const move = (to: StatusKey, meanHours: number, author = assignee ?? agent()): boolean => {
      const next = at + Math.max(60_000, Math.floor(exponential(meanHours * category.speed)));
      if (next > end) return false;
      at = next;
      const items: RawHistory['items'] = [
        { field: 'status', fieldId: 'status', fieldtype: 'jira', from: STATUS[status].id, fromString: STATUS[status].name, to: STATUS[to].id, toString: STATUS[to].name },
      ];
      if (to === 'resolved') {
        items.push({ field: 'resolution', fieldId: 'resolution', from: null, fromString: null, to: '1', toString: 'Done' });
        resolvedAt = at;
      } else if (status === 'resolved') {
        items.push({ field: 'resolution', fieldId: 'resolution', from: '1', fromString: 'Done', to: null, toString: null });
        resolvedAt = null;
        reopened = true;
      }
      record(items, author);
      status = to;
      truth.statusChanges += 1;
      return true;
    };
    const assign = (): void => {
      const next = agent();
      if (next === assignee) return;
      record([{ field: 'assignee', fieldId: 'assignee', from: assignee, fromString: assignee && 'Synthetic Person', to: next, toString: 'Synthetic Person' }], random() < 0.3 ? 'app-router' : next);
      assignee = next;
      truth.assignmentChanges += 1;
    };

    const work = (): boolean => {
      if (random() < 0.35 && !(move('customer', 5) && move('progress', 16))) return false;
      if (random() < category.escalate) {
        if (!move('escalated', 6)) return false;
        assign();
        if (!move('progress', 11)) return false;
      }
      if (random() < category.review) {
        if (!move('review', 6)) return false;
        if (random() < 0.18 && !(move('progress', 5) && move('review', 6))) return false;
        return move('resolved', 9);
      }
      return move('resolved', 8);
    };

    if (move('triage', 3.5)) {
      assign();
      if (move('progress', 5.5) && work() && random() < 0.07) {
        if (move('progress', 20)) work();
      }
    }

    const labels = LABELS.filter(({ chance }) => labelRandom() < chance).map(({ name }) => name);
    for (const label of labels) truth.labels[label] = (truth.labels[label] ?? 0) + 1;

    truth.issues += 1;
    if (reopened) truth.reopenedIssues += 1;
    if ((status as StatusKey) === 'resolved') truth.doneIssues += 1;
    else truth.openIssues += 1;

    issues.push({
      issue: {
        id: String(20_000 + n),
        key: `DEMO-${n}`,
        fields: {
          summary: 'SYNTHETIC: this text must never be stored',
          created: jiraDate(created),
          updated: jiraDate(at),
          resolutiondate: resolvedAt === null ? null : jiraDate(resolvedAt),
          status: STATUS[status],
          issuetype: { id: category.id, name: category.name },
          priority: { id: priority.id, name: priority.name },
          resolution: resolvedAt === null ? null : { name: 'Done' },
          assignee: assignee === null ? null : { accountId: assignee, accountType: 'atlassian', displayName: 'Synthetic Person', emailAddress: 'synthetic@example.invalid' },
          timespent: null,
          labels,
        },
      },
      histories,
    });
  }

  return {
    project: { id: '10042', key: 'DEMO', name: 'IT Support (synthetic)', projectTypeKey: 'service_desk' },
    statuses: Object.values(STATUS).map((s) => ({ ...s })),
    issues,
    truth,
  };
}

/** Jira's field format: milliseconds, and an offset without a colon. */
function jiraDate(ms: number): string {
  return new Date(ms + 11 * HOUR).toISOString().replace('Z', '+1100');
}
