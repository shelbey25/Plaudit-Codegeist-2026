import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { ActivitySummary } from '../../../../shared/schemas/api';
import { BreakdownCards, ConversationCard, LoggedWorkCard, ServiceTargetsCard } from './ActivityPanel';

const d = (median: number, n = 10) => ({ n, mean: median, median, p90: median, min: median, max: median });
const activity: ActivitySummary = {
  cases: 200,
  available: { work: true, conversation: true, links: true, serviceTargets: true, requestTypes: true, components: false, resolutions: true },
  work: { casesWithWork: 130, hours: 412.4, hoursPerCase: d(1.5, 120), byState: [{ state: { name: 'In progress', category: 'in_progress' }, hours: 300, visitsWithWork: 150, visits: 180, minutesPerVisit: 34.6 }] },
  conversation: { messages: 480, casesWithMessages: 190, messagesPerCase: d(2), requesterMessages: 150, casesWithRequesterReply: 100, firstResponseSeconds: d(7200), hiddenFromRequester: 12 },
  casesWithLinks: 30,
  links: [{ name: 'is blocked by', count: 8 }],
  resolutions: [{ name: 'Done', count: 170 }, { name: 'Duplicate', count: 6 }],
  components: [],
  requestTypes: [{ name: 'Get IT help', count: 120 }],
  serviceTargets: [{ name: 'Time to resolution', completed: 170, breached: 17, met: 0.9, running: 30, elapsedSeconds: d(36_000), goalSeconds: 86_400 }],
  truncatedCases: 3,
};

describe('work and conversations', () => {
  it('shows logged work beside where it happens', () => {
    render(<LoggedWorkCard activity={activity} />);
    expect(screen.getByText(/65% of issues created in the period log work, 412 hours in all, a median of 1.5 h per finished issue/)).toBeTruthy();
    const table = screen.getByRole('table', { name: 'Where logged work happens' });
    // Nearly every visit has work wherever work is logged, so that count is not shown.
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Status', 'Hours logged', 'Minutes per visit']);
  });

  it('shows responses and replies', () => {
    render(<ConversationCard activity={activity} />);
    expect(screen.getByText('2 h')).toBeTruthy();
    expect(screen.getByText('50%')).toBeTruthy();
    expect(screen.getByText('Of issues created in the period, the share where the requester added a comment')).toBeTruthy();
    expect(screen.getByText(/3 issues had more worklogs or comments/)).toBeTruthy();
  });

  it('leaves time to first response to the service target when there is one', () => {
    const targeted = { ...activity, serviceTargets: [...activity.serviceTargets, { ...activity.serviceTargets[0]!, name: 'Time to first response' }] };
    render(<ConversationCard activity={targeted} />);
    expect(screen.queryByRole('group', { name: 'Time to first response' })).toBeNull();
    expect(screen.getByRole('group', { name: 'Comments per issue' })).toBeTruthy();
  });

  it('names a breakdown that splits work exactly as work types do, instead of listing it again', () => {
    render(<BreakdownCards activity={{ ...activity, requestTypes: [{ name: 'Get IT help', count: 150 }] }} caseTypes={[{ name: 'Service request', count: 150 }]} />);
    expect(screen.queryByRole('table', { name: 'Request types' })).toBeNull();
    expect(screen.getByText(/Request types split the work the same way, so they are not listed separately\./)).toBeTruthy();
  });

  it('shows service targets', () => {
    render(<ServiceTargetsCard activity={activity} />);
    expect(within(screen.getByRole('table', { name: 'Service targets' })).getByText('90%')).toBeTruthy();
  });

  it('breaks issues down by type, ending, link, and request type, leaving out what is empty', () => {
    render(<BreakdownCards activity={activity} caseTypes={[{ name: 'Service request', count: 150 }]} />);
    expect(within(screen.getByRole('table', { name: 'Work types' })).getByText('Service request')).toBeTruthy();
    expect(within(screen.getByRole('table', { name: 'How issues ended' })).getByText('Duplicate')).toBeTruthy();
    expect(screen.getByText(/30 issues \(15%\) link to another/)).toBeTruthy();
    expect(screen.getByRole('table', { name: 'Request types' })).toBeTruthy();
    expect(screen.queryByRole('table', { name: 'Components' })).toBeNull();
  });

  it('shows work types alone for an import made before activity was read', () => {
    render(<BreakdownCards activity={undefined} caseTypes={[{ name: 'Task', count: 3 }]} />);
    expect(screen.getByRole('table', { name: 'Work types' })).toBeTruthy();
    expect(screen.queryByRole('table', { name: 'How issues ended' })).toBeNull();
  });
});
