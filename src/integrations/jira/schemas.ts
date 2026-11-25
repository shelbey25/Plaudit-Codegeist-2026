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
  }),
});
export type JiraIssue = z.infer<typeof jiraIssueSchema>;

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
