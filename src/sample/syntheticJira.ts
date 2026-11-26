/**
 * SYNTHETIC DATA. Generates records shaped like Jira Cloud REST v3 responses.
 *
 * Used by the automated tests, the local preview, and the sample history a
 * person can load to try Plaudit on a site that has no history yet. Every
 * figure is invented. Keys start with DEMO, or with the prefix given.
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
  /** Present when activity was generated. */
  activity?: ActivityTruth;
}
export interface ActivityTruth {
  /** Logged seconds by the status the issue was in when the work started. */
  workSecondsByStatus: Record<string, number>;
  worklogs: number;
  issuesWithWork: number;
  comments: number;
  /** Comments by the person who raised the issue. */
  requesterComments: number;
  links: Record<string, number>;
  resolutions: Record<string, number>;
  /** Hours from creation to the first comment by someone other than the requester, per issue that has one. */
  firstResponseHours: number[];
  slaBreached: number;
  slaCompleted: number;
  /** Issues with a parent, and issues that are a parent. */
  children: number;
  parents: number;
  /** Issues blocked by another. */
  blocked: number;
}
/** Site-specific IDs, as Jira Service Management would create them. */
export const SERVICE_FIELDS = { requestType: 'customfield_10010', timeToResolution: 'customfield_10020', timeToFirstResponse: 'customfield_10021' } as const;
export interface SyntheticProject {
  project: { id: string; key: string; name: string; projectTypeKey: string };
  statuses: { id: string; name: string; statusCategory: { key: string } }[];
  issues: SyntheticIssue[];
  truth: GroundTruth;
}

const BASE_STATUS = {
  open: { id: '1', name: 'Waiting for support', statusCategory: { key: 'new' } },
  triage: { id: '10', name: 'Triage', statusCategory: { key: 'indeterminate' } },
  progress: { id: '3', name: 'In progress', statusCategory: { key: 'indeterminate' } },
  customer: { id: '11', name: 'Waiting for customer', statusCategory: { key: 'indeterminate' } },
  escalated: { id: '12', name: 'Escalated', statusCategory: { key: 'indeterminate' } },
  review: { id: '13', name: 'Pending review', statusCategory: { key: 'indeterminate' } },
  resolved: { id: '5', name: 'Resolved', statusCategory: { key: 'done' } },
} as const;
type StatusKey = keyof typeof BASE_STATUS;
type Status = { id: string; name: string; statusCategory: { key: string } };

/** A kind of work: how common it is and how it tends to move. */
export interface Category {
  id: string;
  name: string;
  weight: number;
  escalate: number;
  review: number;
  /** Multiplies every wait. Above 1 is slower. */
  speed: number;
  /** Chance of waiting for the customer once work starts. 0.35 unless given. */
  customerWait?: number;
  /** Chance of being reopened after it is done. 0.07 unless given. */
  reopen?: number;
}

/**
 * The business a generated project describes. The default is an IT service
 * desk, which the tests rely on; sample history uses its own.
 */
export interface Profile {
  name: string;
  statusNames?: Partial<Record<StatusKey, string>>;
  categories: readonly Category[];
  /** Labels for one issue, drawn with the label stream. */
  labels: (category: Category, roll: () => number) => string[];
  components: Record<string, string>;
  requestTypes: Record<string, string>;
  /** Arrivals rise by this share from the first day of the range to the last. 0 is flat. */
  growth?: number;
  /** When set, parents are chosen among issues of this kind rather than every twentieth. */
  parentCategory?: string;
}

const CATEGORIES: readonly Category[] = [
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

/** Front desk agents 0 to 3 move work out of the first-line statuses; agents 3 to 8 do the rest. Agent 3 does both. */
const FRONT_DESK = new Set<string>(['open', 'triage', 'customer']);
function roleAgent(from: string, k: number): string {
  return FRONT_DESK.has(from) ? `agent-${k % 4}` : `agent-${3 + (k % 6)}`;
}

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
  /** Adds worklogs, comments, links, components, resolutions, request types, and SLAs. Off by default, so older tests keep their data. */
  activity?: boolean;
  /** Issue IDs become this prefix and a number. By default they are numeric, like Jira's. */
  idPrefix?: string;
  /** Issue keys start with this. DEMO by default. */
  keyPrefix?: string;
  /** Replaces the generated project's ID, key, and name. */
  project?: Partial<SyntheticProject['project']>;
  /** The business it describes. An IT service desk by default. */
  profile?: Profile;
}

/** Hands-on minutes per visit, by status, for generated worklogs. */
export const LOGGED_MINUTES: Record<string, number> = { '10': 10, '3': 35, '12': 45, '13': 15 };
const COMPONENTS: Record<string, string> = { '101': 'Accounts', '102': 'Accounts', '103': 'Laptops', '104': 'Software', '105': 'Network', '106': 'Security' };
const REQUEST_TYPES: Record<string, string> = { '101': 'Reset my password', '102': 'Get access', '103': 'Report a broken device', '104': 'Request software', '105': 'Report a network problem', '106': 'Report a security concern' };

export const IT_SUPPORT: Profile = {
  name: 'IT Support (synthetic)',
  categories: CATEGORIES,
  labels: (_category, roll) => LABELS.filter(({ chance }) => roll() < chance).map(({ name }) => name),
  components: COMPONENTS,
  requestTypes: REQUEST_TYPES,
};

function statusesFor(profile: Profile): Record<StatusKey, Status> {
  return Object.fromEntries(Object.entries(BASE_STATUS).map(([key, s]) => [key, { ...s, name: profile.statusNames?.[key as StatusKey] ?? s.name }])) as Record<StatusKey, Status>;
}

/** Where in the range the u-th share of arrivals falls, when arrivals rise linearly by `growth`. */
function arrivalAt(u: number, growth: number): number {
  if (growth <= 0) return u;
  // Density proportional to 1 + growth * x, inverted.
  return (-1 + Math.sqrt(1 + 2 * growth * u * (1 + growth / 2))) / growth;
}

export function generateProject(options: GenerateOptions): SyntheticProject {
  const random = mulberry32(options.seed);
  const start = Date.parse(options.from);
  const end = Date.parse(options.to);
  const truth: GroundTruth = { issues: 0, statusChanges: 0, assignmentChanges: 0, reopenedIssues: 0, doneIssues: 0, openIssues: 0, labels: {} };
  // A separate stream, so adding labels does not change the histories for a seed.
  const labelRandom = mulberry32(options.seed ^ 0x5f3759df);
  // Likewise for activity.
  const activityRandom = mulberry32(options.seed ^ 0x2545f491);
  if (options.activity) {
    truth.activity = { workSecondsByStatus: {}, worklogs: 0, issuesWithWork: 0, comments: 0, requesterComments: 0, links: {}, resolutions: {}, firstResponseHours: [], slaBreached: 0, slaCompleted: 0, children: 0, parents: 0, blocked: 0 };
  }
  const idFor = (n: number) => (options.idPrefix ? `${options.idPrefix}${n}` : String(20_000 + n));
  const keyPrefix = options.keyPrefix ?? 'DEMO';
  const profile = options.profile ?? IT_SUPPORT;
  const STATUS = statusesFor(profile);
  const wantsBlocker = new Set<number>();
  let worklogId = 900_000;
  let commentId = 700_000;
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
    const category = pick(profile.categories);
    const priority = pick(PRIORITIES);
    const created = Math.floor(start + arrivalAt(random(), profile.growth ?? 0) * (end - start));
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
      // With activity, a front desk and a back office move work, sharing one person, so roles can be found.
      record(items, options.activity ? roleAgent(status, n + histories.length) : author);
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
      if (random() < (category.customerWait ?? 0.35) && !(move('customer', 5) && move('progress', 16))) return false;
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
      if (move('progress', 5.5) && work() && random() < (category.reopen ?? 0.07)) {
        if (move('progress', 20)) work();
      }
    }

    const labels = profile.labels(category, labelRandom);
    for (const label of labels) truth.labels[label] = (truth.labels[label] ?? 0) + 1;

    truth.issues += 1;
    if (reopened) truth.reopenedIssues += 1;
    if ((status as StatusKey) === 'resolved') truth.doneIssues += 1;
    else truth.openIssues += 1;

    const extra = options.activity ? activityFor(n, created, at, resolvedAt, histories, category.id, priority.name) : {};

    issues.push({
      issue: {
        id: idFor(n),
        key: `${keyPrefix}-${n}`,
        fields: {
          ...extra,
          summary: 'SYNTHETIC: this text must never be stored',
          created: jiraDate(created),
          updated: jiraDate(at),
          resolutiondate: resolvedAt === null ? null : jiraDate(resolvedAt),
          status: STATUS[status],
          issuetype: { id: category.id, name: category.name },
          priority: { id: priority.id, name: priority.name },
          resolution: resolvedAt === null ? null : { name: 'Done' },
          assignee: assignee === null ? null : { accountId: assignee, accountType: 'atlassian', displayName: 'Synthetic Person', emailAddress: 'synthetic@example.invalid' },
          timespent: (extra as { timespent?: number }).timespent ?? null,
          labels,
          ...(options.activity ? { resolution: (extra as { resolution?: unknown }).resolution } : {}),
        },
      },
      histories,
    });
  }

  /** Worklogs, comments, and the rest, derived from an issue's generated history. */
  function activityFor(n: number, created: number, last: number, resolvedAt: number | null, histories: RawHistory[], categoryId: string, priority: string): Record<string, unknown> {
    const t = truth.activity!;
    const r = activityRandom;
    const requester = `customer-${n % 60}`;
    const person = { accountId: requester, accountType: 'customer', displayName: 'Synthetic Customer', emailAddress: 'customer@example.invalid' };
    // Status intervals from the history.
    const intervals: { status: string; from: number; to: number }[] = [];
    let current = { status: STATUS.open.id as string, from: created };
    for (const h of histories) {
      const item = h.items.find((i) => i.fieldId === 'status');
      if (!item) continue;
      const at = typeof h.created === 'number' ? h.created : Date.parse(h.created);
      intervals.push({ ...current, to: at });
      current = { status: String(item.to), from: at };
    }
    intervals.push({ ...current, to: last });

    // Two in three people log their work.
    const logs = r() < 0.66;
    const worklogs: Record<string, unknown>[] = [];
    if (logs) {
      for (const interval of intervals) {
        const minutes = LOGGED_MINUTES[interval.status];
        if (!minutes || interval.to <= interval.from) continue;
        const seconds = Math.max(60, Math.round(minutes * 60 * (0.5 + r())));
        const started = interval.from + Math.floor(r() * (interval.to - interval.from));
        worklogs.push({ id: String((worklogId += 1)), started: jiraDate(started), timeSpentSeconds: seconds, author: { accountId: 'agent-1', displayName: 'Synthetic Person' }, comment: 'SYNTHETIC: never stored' });
        t.workSecondsByStatus[interval.status] = (t.workSecondsByStatus[interval.status] ?? 0) + seconds;
      }
      if (worklogs.length > 0) t.issuesWithWork += 1;
      t.worklogs += worklogs.length;
    }

    // An agent replies when work starts; customers answer requests for information.
    const comments: Record<string, unknown>[] = [];
    const comment = (at: number, byRequester: boolean, visible = true) => {
      comments.push({
        id: String((commentId += 1)),
        created: jiraDate(at),
        author: byRequester ? person : { accountId: `agent-${n % 9}`, accountType: 'atlassian', displayName: 'Synthetic Person' },
        body: 'SYNTHETIC: this text must never be stored',
        jsdPublic: visible,
      });
      t.comments += 1;
      if (byRequester) t.requesterComments += 1;
    };
    let firstResponse: number | null = null;
    for (const interval of intervals) {
      if (interval.status === STATUS.triage.id && firstResponse === null) {
        firstResponse = interval.from + Math.floor(r() * Math.min(interval.to - interval.from, 2 * HOUR));
        comment(firstResponse, false);
      }
      if (interval.status === STATUS.customer.id) {
        comment(interval.from, false);
        if (interval.to < last || r() < 0.5) comment(Math.max(interval.from, interval.to - 60_000), true);
      }
      if (interval.status === STATUS.escalated.id) comment(interval.from + 60_000, false, false);
    }
    if (r() < 0.25) comment(created + 30 * 60_000, true);
    comments.sort((a, b) => Date.parse(String(a.created)) - Date.parse(String(b.created)));
    const firstOther = comments.find((c) => (c.author as { accountId: string }).accountId !== requester);
    if (firstOther) t.firstResponseHours.push((Date.parse(String(firstOther.created)) - created) / HOUR);

    const links: Record<string, unknown>[] = [];
    const roll = r();
    const link = (inward: boolean, type: { inward: string; outward: string }) => {
      links.push({ id: String(n), type: { name: 'Synthetic', ...type }, ...(inward ? { inwardIssue: { id: idFor((n % 50) + 1), key: `${keyPrefix}-1` } } : { outwardIssue: { id: idFor((n % 50) + 2), key: `${keyPrefix}-2` } }) });
      const label = inward ? type.inward : type.outward;
      t.links[label] = (t.links[label] ?? 0) + 1;
    };
    if (roll < 0.08) link(false, { inward: 'relates to', outward: 'relates to' });
    else if (roll < 0.11) link(false, { inward: 'is duplicated by', outward: 'duplicates' });
    // Its blocker is chosen once every issue exists, among those raised just before it.
    else if (roll < 0.15) wantsBlocker.add(n);

    let resolution: { name: string } | null = null;
    if (resolvedAt !== null) {
      const end = r();
      resolution = { name: end < 0.03 ? 'Duplicate' : end < 0.07 ? "Won't Do" : 'Done' };
      t.resolutions[resolution.name] = (t.resolutions[resolution.name] ?? 0) + 1;
    }

    const goal = (priority === 'High' ? 8 : 24) * HOUR;
    const cycle = (elapsed: number, goalMs: number, done: boolean) => ({
      breached: elapsed > goalMs,
      goalDuration: { millis: goalMs, friendly: 'synthetic' },
      elapsedTime: { millis: elapsed, friendly: 'synthetic' },
      ...(done ? { stopTime: { epochMillis: created + elapsed } } : { paused: false }),
    });
    const resolutionSla =
      resolvedAt !== null
        ? { id: '1', name: 'Time to resolution', completedCycles: [cycle(resolvedAt - created, goal, true)] }
        : { id: '1', name: 'Time to resolution', completedCycles: [], ongoingCycle: cycle(last - created, goal, false) };
    if (resolvedAt !== null) {
      t.slaCompleted += 1;
      if (resolvedAt - created > goal) t.slaBreached += 1;
    }
    const responseSla =
      firstOther !== undefined
        ? { id: '2', name: 'Time to first response', completedCycles: [cycle(Date.parse(String(firstOther.created)) - created, 4 * HOUR, true)] }
        : { id: '2', name: 'Time to first response', completedCycles: [], ongoingCycle: cycle(last - created, 4 * HOUR, false) };

    return {
      reporter: person,
      worklog: { startAt: 0, maxResults: worklogs.length, total: worklogs.length, worklogs },
      comment: { startAt: 0, maxResults: comments.length, total: comments.length, comments },
      issuelinks: links,
      components: [{ id: categoryId, name: profile.components[categoryId] }],
      timespent: worklogs.length > 0 ? worklogs.reduce((sum, w) => sum + Number(w.timeSpentSeconds), 0) : null,
      resolution,
      [SERVICE_FIELDS.requestType]: { requestType: { id: categoryId, name: profile.requestTypes[categoryId] }, currentStatus: { status: 'synthetic' } },
      [SERVICE_FIELDS.timeToResolution]: resolutionSla,
      [SERVICE_FIELDS.timeToFirstResponse]: responseSla,
    };
  }

  if (options.activity) relate(issues, wantsBlocker, truth.activity!, idFor, keyPrefix, profile.parentCategory);

  return {
    project: { id: '10042', key: 'DEMO', name: profile.name, projectTypeKey: 'service_desk', ...options.project },
    statuses: Object.values(STATUS).map((s) => ({ ...s })),
    issues,
    truth,
  };
}

/**
 * Blocked work and parent items, as teams usually record them: a blocker was
 * raised shortly before the work it holds up and closed first; a parent was
 * raised before its parts and closed after them. Chosen from the finished
 * histories, so no random draw is needed and other data stays the same.
 */
function relate(issues: SyntheticIssue[], wantsBlocker: Set<number>, t: ActivityTruth, idFor: (n: number) => string, keyPrefix: string, parentCategory?: string): void {
  const at = (value: unknown) => (typeof value === 'number' ? value : Date.parse(String(value).replace(/([+-]\d{2})(\d{2})$/, '$1:$2')));
  const items = issues.map((item, i) => ({ n: i + 1, item, created: at(item.issue.fields.created), resolved: item.issue.fields.resolutiondate ? at(item.issue.fields.resolutiondate) : null }));
  const byCreated = [...items].sort((a, b) => a.created - b.created);
  const closesBefore = (a: (typeof items)[number], b: (typeof items)[number]) => a.resolved !== null && (b.resolved === null || a.resolved <= b.resolved);

  byCreated.forEach((dependent, k) => {
    if (!wantsBlocker.has(dependent.n)) return;
    const blocker = byCreated.slice(Math.max(0, k - 8), k).reverse().find((candidate) => closesBefore(candidate, dependent));
    if (!blocker) return;
    const links = (dependent.item.issue.fields.issuelinks as unknown[] | undefined) ?? [];
    links.push({ id: `b${dependent.n}`, type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' }, inwardIssue: { id: idFor(blocker.n), key: `${keyPrefix}-${blocker.n}` } });
    dependent.item.issue.fields.issuelinks = links;
    t.links['is blocked by'] = (t.links['is blocked by'] ?? 0) + 1;
    t.blocked += 1;
  });

  // Every twentieth issue raised, or every other one of the parent kind, is a parent of up to three raised after it that closed before it.
  let ofKind = 0;
  byCreated.forEach((parent, k) => {
    if (parentCategory) {
      if ((parent.item.issue.fields.issuetype as { id: string }).id !== parentCategory || ofKind++ % 2 !== 0) return;
    } else if (k % 20 !== 19) return;
    const parts = byCreated.slice(k + 1, k + 12).filter((child) => !child.item.issue.fields.parent && closesBefore(child, parent)).slice(0, 3);
    if (parts.length === 0) return;
    t.parents += 1;
    for (const child of parts) {
      child.item.issue.fields.parent = { id: idFor(parent.n), key: `${keyPrefix}-${parent.n}` };
      t.children += 1;
    }
  });
}

/** Jira's field format: milliseconds, and an offset without a colon. */
function jiraDate(ms: number): string {
  return new Date(ms + 11 * HOUR).toISOString().replace('Z', '+1100');
}
