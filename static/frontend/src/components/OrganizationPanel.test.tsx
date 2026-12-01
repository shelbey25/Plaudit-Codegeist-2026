import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@forge/bridge', () => ({ invoke, router: { open: vi.fn() }, view: { theme: { enable: vi.fn() } }, rovo: { isEnabled: vi.fn(async () => false), open: vi.fn() } }));
const { OrganizationPanel } = await import('./OrganizationPanel');
const { clearOrganizationCache } = await import('../services/organization');

beforeEach(() => {
  invoke.mockReset();
  clearOrganizationCache();
});

describe('teams and goals around this work', () => {
  it('loads by itself, once a visit, then sets the context beside the baseline', async () => {
    invoke.mockResolvedValue({
      ok: true,
      data: {
        context: {
          fetchedAt: '2026-11-25T12:00:00.000Z', reachable: true, teams: [{ name: 'Service desk', members: 30, membersComplete: false }], people: null, sampledWorkItems: 20,
          workItemsWithGoals: 0, goals: [], workItemsWithPullRequests: 4, pullRequests: { open: 1, merged: 3, declined: 0, other: 0 }, workItemsWithDeployments: 0,
          deployments: { total: 0, production: 0, failed: 0 }, notes: ['Deployments are not available from Teamwork Graph here.'],
        },
        insights: ['Service desk is linked to this project, but their size could not be read.'],
      },
    });
    const { unmount } = render(<OrganizationPanel projectId="10042" />);
    expect(await screen.findByText(/their size could not be read/)).toBeTruthy();
    expect(invoke).toHaveBeenCalledWith('getOrganizationContext', { projectId: '10042' });
    expect(within(screen.getByRole('table', { name: 'Linked teams' })).getByText('30 or more')).toBeTruthy();
    // Imports made before projects were read have no column for them.
    expect(within(screen.getByRole('table', { name: 'Linked teams' })).queryByText('Also works in')).toBeNull();
    expect(screen.getByText('None of the 20 most recent work items is linked to a goal.')).toBeTruthy();
    // What stands out, then what could not be read, as one list under one heading, above the tables.
    const notes = screen.getByRole('heading', { level: 3, name: 'Notes on linked work' }).nextElementSibling as HTMLElement;
    expect(within(notes).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Service desk is linked to this project, but their size could not be read.',
      'Deployments are not available from Teamwork Graph here.',
    ]);
    expect(notes.compareDocumentPosition(screen.getByRole('table', { name: 'Linked teams' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    unmount();
    render(<OrganizationPanel projectId="10042" />);
    expect(screen.getByText(/their size could not be read/)).toBeTruthy();
    expect(invoke).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it('explains when Teamwork Graph cannot be read, and offers to try again', async () => {
    invoke.mockResolvedValue({ ok: false, error: { code: 'NOT_FOUND', message: 'Teamwork Graph is not available here.' } });
    render(<OrganizationPanel projectId="10042" />);
    expect(await screen.findByText('Teamwork Graph is not available here.')).toBeTruthy();
    expect(invoke).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(invoke).toHaveBeenCalledTimes(2);
  });
});
