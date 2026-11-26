import { formatCount } from './format';
import type { SimulationReadiness } from './schemas/api';

/**
 * Why history can or cannot be simulated, in the same words on the dashboard,
 * in errors, and in the agent's answers.
 */
export function readinessText(r: SimulationReadiness): string {
  if (r.ready) return `Ready to simulate. ${formatCount(r.measuredVisits)} steps were timed from start to finish in this period.`;
  if (r.statusChanges === 0) {
    return 'No work item changed status in this period, so Plaudit has no step times to simulate from. Simulation times each step from the moment a work item enters a status to the moment it leaves.';
  }
  if (r.measuredVisits === 0) {
    return `Work items changed status ${r.statusChanges === null ? '' : `${formatCount(r.statusChanges)} ${r.statusChanges === 1 ? 'time' : 'times'} `}in this period, but no step could be timed from start to finish, and simulation needs at least ${formatCount(r.needed)}. A step is timed when a work item enters an open status and later leaves it, with a history that agrees with itself.`;
  }
  return `Only ${formatCount(r.measuredVisits)} ${r.measuredVisits === 1 ? 'step was' : 'steps were'} timed from start to finish in this period, and simulation needs at least ${formatCount(r.needed)}. A step is timed when a work item enters a status and later leaves it, both inside the period.`;
}

/** What a person can do about it. */
export const READINESS_HELP =
  'Jira cannot backdate status changes, so a new site gains history only as work moves through it. Import a longer period if older work exists, or load sample history to try simulation now.';
