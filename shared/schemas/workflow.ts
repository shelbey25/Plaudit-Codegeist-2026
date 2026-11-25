/**
 * Generic workflow schema (FR-003).
 *
 * Nothing in this file may reference Jira. Integrations translate their own
 * records into these types, and every downstream engine reads only these types.
 */
import { z } from 'zod';

export const WORKFLOW_SCHEMA_VERSION = 1 as const;

export const stateCategories = ['todo', 'in_progress', 'done', 'unknown'] as const;
export type StateCategory = (typeof stateCategories)[number];

export const stateRefSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  category: z.enum(stateCategories),
});
export type StateRef = z.infer<typeof stateRefSchema>;

export const workflowEventTypes = [
  'case.created',
  'state.changed',
  'assignment.changed',
  'priority.changed',
  'type.changed',
  'resolution.set',
  'resolution.cleared',
  'case.moved',
] as const;
export type WorkflowEventType = (typeof workflowEventTypes)[number];

export const actorTypes = ['human', 'automation', 'customer', 'unknown'] as const;
export type ActorType = (typeof actorTypes)[number];

/** Pseudonym format. The schema rejects anything that looks like a raw account ID. */
export const ACTOR_ID_PATTERN = /^act_[0-9a-f]{24}$/;
const actorIdSchema = z.string().regex(ACTOR_ID_PATTERN).nullable();

const isoUtc = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/, 'timestamp must be ISO 8601 in UTC');

export const workflowEventSchema = z.object({
  schemaVersion: z.literal(WORKFLOW_SCHEMA_VERSION),
  /** Deterministic: the same source change always yields the same ID. */
  id: z.string().min(1),
  installationId: z.string().min(1),
  projectId: z.string().min(1),
  caseId: z.string().min(1),
  eventType: z.enum(workflowEventTypes),
  /** Name of the activity the case is in immediately after this event. */
  activity: z.string().min(1),
  timestamp: isoUtc,
  /** Source order, used only to break ties between equal timestamps. */
  sequence: z.number().int().nonnegative(),
  actorId: actorIdSchema,
  actorType: z.enum(actorTypes),
  previousState: stateRefSchema.nullable(),
  newState: stateRefSchema.nullable(),
  metadata: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
  sourceSystem: z.string().min(1),
});
export type WorkflowEvent = z.infer<typeof workflowEventSchema>;

export const caseQualityFlags = [
  'discontinuous_history',
  'current_state_mismatch',
  'event_before_creation',
  'moved_between_projects',
  'unknown_state_category',
] as const;
export type CaseQualityFlag = (typeof caseQualityFlags)[number];

const namedRef = z.object({ id: z.string().min(1), name: z.string().min(1) });

export const workflowCaseSchema = z.object({
  schemaVersion: z.literal(WORKFLOW_SCHEMA_VERSION),
  installationId: z.string().min(1),
  projectId: z.string().min(1),
  caseId: z.string().min(1),
  /** Human-readable reference in the source system, such as a ticket key. */
  caseKey: z.string().min(1),
  caseType: namedRef.nullable(),
  priority: namedRef.nullable(),
  /** Labels people put on the case. Absent on records imported before tags existed. */
  tags: z.array(z.string().min(1).max(255)).default([]),
  createdAt: isoUtc,
  updatedAt: isoUtc.nullable(),
  resolvedAt: isoUtc.nullable(),
  currentState: stateRefSchema,
  assigneeId: actorIdSchema,
  /** Explicitly recorded effort. Null means not measured, never zero. */
  recordedEffortSeconds: z.number().nonnegative().nullable(),
  qualityFlags: z.array(z.enum(caseQualityFlags)),
  sourceSystem: z.string().min(1),
  syncedAt: isoUtc,
  importJobId: z.string().min(1),
});
export type WorkflowCase = z.infer<typeof workflowCaseSchema>;

/** A case with its full event history. This is the unit of storage. */
export interface CaseBundle {
  case: WorkflowCase;
  events: WorkflowEvent[];
}

/** Creation sorts first, then time, then source order, then ID so order is total. */
export function compareEvents(a: WorkflowEvent, b: WorkflowEvent): number {
  const aCreated = a.eventType === 'case.created' ? 0 : 1;
  const bCreated = b.eventType === 'case.created' ? 0 : 1;
  if (aCreated !== bCreated) return aCreated - bCreated;
  if (a.timestamp !== b.timestamp) return a.timestamp < b.timestamp ? -1 : 1;
  if (a.sequence !== b.sequence) return a.sequence - b.sequence;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Deduplicates by event ID and returns events in canonical order. */
export function canonicalizeEvents(events: readonly WorkflowEvent[]): WorkflowEvent[] {
  const byId = new Map<string, WorkflowEvent>();
  for (const event of events) byId.set(event.id, event);
  return [...byId.values()].sort(compareEvents);
}
