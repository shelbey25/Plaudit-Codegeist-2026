import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Guide } from './Guide';

afterEach(() => {
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe('first-visit guide', () => {
  it('names the three steps, and stays away once dismissed', async () => {
    const { unmount } = render(<Guide />);
    const guide = screen.getByRole('region', { name: 'How Plaudit works' });
    expect(guide.querySelectorAll('li')).toHaveLength(3);
    expect(screen.getByText(/^You are here/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Got it' }));
    expect(screen.queryByRole('region', { name: 'How Plaudit works' })).toBeNull();
    unmount();
    render(<Guide />);
    expect(screen.queryByRole('region', { name: 'How Plaudit works' })).toBeNull();
  });

  it('still shows, and still closes, when the browser blocks storage', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    render(<Guide />);
    await userEvent.click(screen.getByRole('button', { name: 'Got it' }));
    expect(screen.queryByRole('region', { name: 'How Plaudit works' })).toBeNull();
  });
});
