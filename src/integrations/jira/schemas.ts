/**
 * Validation for the Jira responses Plaudit reads. Fields not listed here are
 * dropped on parse, so summaries, descriptions, and user names never travel
 * past the client.
 */
import { z } from 'zod';

const text = z.string().min(1);

const statusSchema = z.object({
  id: text,
  name: text,
  statusCategory: z.object({ key: z.string() }).nullish(),
});

const userSchema = z.object({
  accountId: z.string().nullish(),
  accountType: z.string().nullish(),
});

const namedSchema = z.object({ id: text, name: text });

/** Worklog without its comment or author. */
export const worklogSchema = z.object({
  /** Used only to remove repeats across pages. */
  id: z.union([z.string(), z.number()]).transform(String).nullish(),
  started: z.unknown().optional(),
  timeSpentSeconds: z.number().nonnegative().nullish(),
});
/** Comment without its body. jsdPublic is set by Jira Service Management. */
export const commentSchema = z.object({
  id: z.union([z.string(), z.number()]).transform(String).nullish(),
  created: z.unknown().optional(),
  author: userSchema.nullish(),
  jsdPublic: z.boolean().nullish(),
});
/** Embedded lists arrive as pages. Entries are checked one by one later, so one odd entry is dropped, not the issue. */
export const worklogPageSchema = z.object({ worklogs: z.array(z.unknown()).default([]), total: z.number().int().nonnegative().nullish() });
export const commentPageSchema = z.object({ comments: z.array(z.unknown()).default([]), total: z.number().int().nonnegative().nullish() });

const linkSchema = z.object({
  type: z.object({ inward: z.string().nullish(), outward: z.string().nullish() }).nullish(),
  inwardIssue: z.object({ id: z.string() }).nullish(),
  outwardIssue: z.object({ id: z.string() }).nullish(),
});

export const jiraIssueSchema = z.object({
  id: text,
  key: text,
  fields: z.object({
    created: z.unknown().optional(),
    updated: z.unknown().optional(),
    resolutiondate: z.unknown().optional(),
    status: statusSchema.nullish(),
    issuetype: namedSchema.nullish(),
    priority: namedSchema.nullish(),
    resolution: z.object({ name: z.string() }).nullish(),
    assignee: userSchema.nullish(),
    timespent: z.number().nullish(),
    labels: z.array(z.string()).nullish(),
    parent: z.object({ id: z.union([z.string(), z.number()]).transform(String) }).nullish(),
    /** Read only to tell whether a comment came from the person who raised the issue. Never stored. */
    reporter: userSchema.nullish(),
    components: z.array(z.object({ name: z.string() })).nullish(),
    issuelinks: z.array(linkSchema.nullable().catch(null)).nullish(),
    worklog: worklogPageSchema.nullish(),
    comment: commentPageSchema.nullish(),
  }),
});
/** Values from Jira Service Management fields, whose IDs differ on every site. */
export interface ServiceFields {
  requestType: string | null;
  slas: { name: string; cycles: SlaCycle[] }[];
}
export interface SlaCycle {
  goalSeconds: number | null;
  elapsedSeconds: number | null;
  breached: boolean | null;
  completed: boolean;
}
export type JiraIssue = z.infer<typeof jiraIssueSchema> & { service?: ServiceFields };

/** Remote links on an issue. Only what is needed to recognise a Confluence page and name it. */
const remoteLinkSchema = z.object({
  application: z.object({ type: z.string().nullish(), name: z.string().nullish() }).nullish(),
  object: z.object({ url: z.string().nullish(), title: z.string().nullish() }).nullish(),
});
export const remoteLinksSchema = z.array(remoteLinkSchema.nullable().catch(null));
export type RemoteLink = z.infer<typeof remoteLinkSchema>;

/** Field catalog entries. Only the schema says which fields are Service Management ones. */
export const fieldListSchema = z.array(
  z.object({
    id: text,
    name: z.string().nullish(),
    schema: z.object({ custom: z.string().nullish() }).nullish(),
  }),
);

const millis = z.object({ millis: z.number().nullish() }).nullish();
const slaCycleSchema = z.object({
  breached: z.boolean().nullish(),
  goalDuration: millis,
  elapsedTime: millis,
});
export const slaValueSchema = z.object({
  completedCycles: z.array(slaCycleSchema.nullable().catch(null)).nullish(),
  ongoingCycle: slaCycleSchema.nullish(),
});
export const requestTypeValueSchema = z.object({ requestType: z.object({ name: z.string().min(1) }).nullish() });

export const searchResponseSchema = z.object({
  issues: z.array(z.unknown()).default([]),
  nextPageToken: z.string().nullish(),
  isLast: z.boolean().nullish(),
});

/**
 * `toString` is a real field name in Jira changelogs. Reading it off an object
 * that lacks it returns Object.prototype.toString, so it is copied only when it
 * is an own string property.
 */
export const changeItemSchema = z.preprocess(
  (raw) => {
    if (typeof raw !== 'object' || raw === null) return raw;
    const own = (key: string): unknown =>
      Object.hasOwn(raw, key) ? (raw as Record<string, unknown>)[key] : undefined;
    return {
      field: own('field'),
      fieldId: own('fieldId'),
      from: own('from'),
      fromLabel: own('fromString'),
      to: own('to'),
      toLabel: own('toString'),
    };
  },
  z.object({
    field: z.string().nullish(),
    fieldId: z.string().nullish(),
    from: z.string().nullish(),
    fromLabel: z.string().nullish(),
    to: z.string().nullish(),
    toLabel: z.string().nullish(),
  }),
);
export type JiraChangeItem = z.infer<typeof changeItemSchema>;

export const changeHistorySchema = z.object({
  id: z.union([z.string(), z.number()]).transform(String),
  created: z.unknown().optional(),
  author: userSchema.nullish(),
  items: z.array(changeItemSchema).default([]),
});
export type JiraChangeHistory = z.infer<typeof changeHistorySchema>;

export const bulkChangelogResponseSchema = z.object({
  issueChangeLogs: z
    .array(
      z.object({
        issueId: z.union([z.string(), z.number()]).transform(String),
        changeHistories: z.array(changeHistorySchema).default([]),
      }),
    )
    .default([]),
  nextPageToken: z.string().nullish(),
});

export const projectSchema = z.object({
  id: z.union([z.string(), z.number()]).transform(String),
  key: text,
  name: text,
  projectTypeKey: z.string().nullish(),
});

export const projectSearchSchema = z.object({
  values: z.array(projectSchema).default([]),
  isLast: z.boolean().nullish(),
});

export const projectStatusesSchema = z.array(
  z.object({ statuses: z.array(statusSchema).default([]) }),
);

export const myPermissionsSchema = z.object({
  permissions: z.record(z.string(), z.object({ havePermission: z.boolean() })),
});

export const bulkPermissionsSchema = z.object({
  projectPermissions: z
    .array(z.object({ permission: z.string(), issues: z.array(z.number()).default([]) }))
    .default([]),
});

export const countSchema = z.object({ count: z.number().int().nonnegative() });
