import type { Category, Profile } from './syntheticJira';

/**
 * The sample history people load to try Plaudit: a client services desk that
 * books appointments, onboards new clients, answers billing questions, handles
 * complaints, and releases records. Every figure is invented, chosen so each
 * feature has something real to show:
 *
 * - demand doubles from the start of the quarter to the end, so the backlog grows and the question
 *   "hire, or try an AI receptionist?" is a live one;
 * - each kind of work moves differently: bookings are quick, onboarding waits
 *   on the client and is made of parts, billing is often reopened, complaints
 *   escalate;
 * - a front desk triages and a back office does the work, with one person in
 *   both, so roles and their workloads can be found.
 */
const BOOKING = '201';
const RESCHEDULE = '202';
const ONBOARDING = '203';
const BILLING = '204';
const COMPLAINT = '205';
const RECORDS = '206';

const CATEGORIES: readonly Category[] = [
  { id: BOOKING, name: 'Booking request', weight: 0.3, escalate: 0.02, review: 0, speed: 0.45, customerWait: 0.12, reopen: 0.03 },
  { id: RESCHEDULE, name: 'Reschedule or cancel', weight: 0.18, escalate: 0.01, review: 0, speed: 0.35, customerWait: 0.1, reopen: 0.04 },
  { id: ONBOARDING, name: 'New client onboarding', weight: 0.12, escalate: 0.06, review: 0.55, speed: 1.7, customerWait: 0.75, reopen: 0.05 },
  { id: BILLING, name: 'Billing question', weight: 0.18, escalate: 0.08, review: 0.3, speed: 0.9, customerWait: 0.45, reopen: 0.14 },
  { id: COMPLAINT, name: 'Complaint', weight: 0.1, escalate: 0.5, review: 0.35, speed: 1.3, customerWait: 0.4, reopen: 0.1 },
  { id: RECORDS, name: 'Records request', weight: 0.12, escalate: 0.03, review: 0.6, speed: 1, customerWait: 0.2, reopen: 0.04 },
];

/** Chance of each label by kind of work. Drawn in this order for every issue, so the data is the same each time. */
const LABEL_CHANCE: { name: string; chance: (id: string) => number }[] = [
  { name: 'booking-client', chance: (id) => (id === BOOKING ? 0.92 : id === RESCHEDULE ? 0.85 : 0.04) },
  { name: 'onboarding', chance: (id) => (id === ONBOARDING ? 0.95 : 0.02) },
  { name: 'billing', chance: (id) => (id === BILLING ? 0.9 : 0.03) },
  { name: 'vip', chance: (id) => (id === COMPLAINT ? 0.25 : 0.07) },
];

export const CLIENT_SERVICES: Profile = {
  name: 'Client Services (sample)',
  statusNames: { open: 'New request', customer: 'Waiting for client', review: 'Quality check', resolved: 'Done' },
  categories: CATEGORIES,
  labels: (category, roll) => LABEL_CHANCE.filter(({ chance }) => roll() < chance(category.id)).map(({ name }) => name),
  components: { [BOOKING]: 'Scheduling', [RESCHEDULE]: 'Scheduling', [ONBOARDING]: 'Onboarding', [BILLING]: 'Billing', [COMPLAINT]: 'Client care', [RECORDS]: 'Records' },
  requestTypes: {
    [BOOKING]: 'Book an appointment',
    [RESCHEDULE]: 'Change or cancel a booking',
    [ONBOARDING]: 'Start as a new client',
    [BILLING]: 'Question about a bill',
    [COMPLAINT]: 'Make a complaint',
    [RECORDS]: 'Request my records',
  },
  growth: 1,
  parentCategory: ONBOARDING,
};
