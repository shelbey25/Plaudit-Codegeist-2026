import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { Card } from './Card';

describe('Card', () => {
  it('shows a one-line answer while closed, and the detail and its action once opened', async () => {
    render(
      <Card title="Money" subtitle="How the figures add up." summary="Pays back in 7 months." action={<button type="button">Export</button>}>
        <p>The detail</p>
      </Card>,
    );
    const toggle = screen.getByRole('button', { name: 'Money' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByText('Pays back in 7 months.')).toBeTruthy();
    expect(screen.queryByText('The detail')!.closest('[hidden]')).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Export' })).toBeNull();
    expect(screen.queryByText('How the figures add up.')).toBeNull();

    await userEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('The detail').closest('[hidden]')).toBeNull();
    expect(screen.getByRole('button', { name: 'Export' })).toBeTruthy();
    expect(screen.getByText('How the figures add up.')).toBeTruthy();
    expect(screen.queryByText('Pays back in 7 months.')).toBeNull();
    // The toggle controls the body it opens.
    expect(document.getElementById(toggle.getAttribute('aria-controls')!)!.textContent).toBe('The detail');
  });

  it('can start open, and stays a plain card without a summary', () => {
    const { rerender } = render(
      <Card title="Open" summary="Short" defaultOpen>
        <p>Shown</p>
      </Card>,
    );
    expect(screen.getByRole('button', { name: 'Open' }).getAttribute('aria-expanded')).toBe('true');
    rerender(
      <Card title="Plain">
        <p>Always shown</p>
      </Card>,
    );
    expect(screen.queryByRole('button', { name: 'Plain' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Plain' })).toBeTruthy();
    expect(screen.getByText('Always shown')).toBeTruthy();
  });
});
