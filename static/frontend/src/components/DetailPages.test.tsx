import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useMemo, useState } from 'react';
import { describe, expect, it } from 'vitest';
import { Card } from './Card';
import { DetailPages } from './DetailPages';
import { FullPageContext } from './FullPage';

const details = [
  { id: 'touches', title: 'What else it touches', summary: 'Group B get 78 hands-on hours a month back.', page: <Card title="What else it touches"><p>Roles by group</p></Card> },
  { id: 'money', title: 'Money, per month', summary: 'Does not pay back.', page: <Card title="Money, per month"><p>Payback never</p></Card> },
];

/** The app's arrangement: a slot for whole-page parts, and everything else hidden while one is open. */
function App() {
  const [target, setTarget] = useState<HTMLDivElement | null>(null);
  const [full, setFull] = useState(false);
  const slot = useMemo(() => (target ? { target, show: setFull } : null), [target]);
  return (
    <main>
      <div ref={setTarget} data-testid="slot" />
      <FullPageContext.Provider value={slot}>
        <div hidden={full}>
          <h1>Plaudit</h1>
          <div role="tablist" aria-label="Tabs" />
          <DetailPages details={details} title="The detail behind it" backLabel="Back to the answer" context="AI drafting assistant">
            <p>The answer</p>
          </DetailPages>
        </div>
      </FullPageContext.Provider>
    </main>
  );
}

describe('detail opened as a page', () => {
  it('fills the whole app, hiding the title and tabs, and returns to the row it came from', async () => {
    render(<App />);
    const row = screen.getByRole('button', { name: 'What else it touches Group B get 78 hands-on hours a month back.' });
    expect(screen.queryByText('Roles by group')).toBeNull();
    await userEvent.click(row);
    const slot = screen.getByTestId('slot');
    expect(within(slot).getByRole('heading', { name: 'What else it touches' })).toBe(document.activeElement);
    expect(within(slot).getByRole('heading', { level: 1, name: 'AI drafting assistant' })).toBeTruthy();
    expect(within(slot).getAllByRole('heading').map((h) => h.textContent)).toEqual(['AI drafting assistant', 'What else it touches']);
    expect(within(slot).getByText('Roles by group')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Plaudit' })).toBeNull();
    expect(screen.queryByRole('tablist')).toBeNull();
    await userEvent.keyboard('{Escape}');
    expect(slot.childElementCount).toBe(0);
    expect(screen.getByRole('heading', { name: 'Plaudit' })).toBeTruthy();
    expect(document.activeElement).toBe(row);
    await userEvent.click(screen.getByRole('button', { name: /^Money, per month/ }));
    await userEvent.click(within(slot).getByRole('button', { name: 'Back to the answer' }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Money, per month/ }));
  });

  it('draws in place, hiding only what it replaces, where there is no slot', async () => {
    render(
      <>
        <h1>Plaudit</h1>
        <DetailPages details={details} title="The detail behind it" backLabel="Back to the answer">
          <p>The answer</p>
        </DetailPages>
      </>,
    );
    await userEvent.click(screen.getByRole('button', { name: /^Money, per month/ }));
    expect(screen.getByText('Payback never')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Plaudit' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^What else it touches/ })).toBeNull();
  });
});
