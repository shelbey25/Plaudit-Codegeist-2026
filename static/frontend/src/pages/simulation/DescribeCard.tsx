import Button from '@atlaskit/button/new';
import SectionMessage from '@atlaskit/section-message';
import { useId, useState } from 'react';
import type { TechnologyDraft } from '../../../../../shared/schemas/simulation';
import Spinner from '@atlaskit/spinner';
import { Card } from '../../components/Card';
import { useElapsed } from '../../components/Loading';
import { api, type ApiRequestError } from '../../services/api';

const MAX = 4000;

/**
 * Fills the simulation form from a description, with Forge LLMs. It fills
 * inputs only; every figure it chooses is tagged an AI estimate on the form.
 */
export function DescribeCard({ projectId, onFilled, onBlank }: { projectId: string; onFilled: (draft: TechnologyDraft, notes: string[], pagesUsed: string[]) => void; onBlank: () => void }) {
  const [text, setText] = useState('');
  const [useConfluence, setUseConfluence] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  const tooShort = text.trim().length < 10;
  const seconds = useElapsed(busy);

  const fill = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await api.describe(projectId, text.trim(), useConfluence);
      onFilled(result.draft, result.notes, result.pagesUsed);
    } catch (cause) {
      setError((cause as ApiRequestError).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="Test a technology" subtitle="Find out whether it would pay off for this team before you pay for a pilot. Describe it in your own words or paste what the vendor says. AI fills in the simulation, and you check every figure before it runs.">
      <div className="field">
        <label htmlFor={id}>What it does</label>
        <textarea
          id={id}
          className="text-area"
          value={text}
          maxLength={MAX}
          rows={4}
          readOnly={busy}
          aria-busy={busy}
          placeholder="For example: an AI receptionist that answers calls, books appointments, and passes anything unusual to a person. About $900 a month."
          onChange={(e) => setText(e.target.value)}
        />
        <span className="field-hint">{`${text.length.toLocaleString('en-US')} of ${MAX.toLocaleString('en-US')} characters.`}</span>
      </div>
      <label className="schedule-toggle describe-option">
        <input type="checkbox" checked={useConfluence} onChange={(e) => setUseConfluence(e.target.checked)} /> Also read Confluence pages linked to this project, as you can see them
      </label>
      {error && (
        <SectionMessage appearance="warning" title="It could not be filled in">
          <p>{error}</p>
        </SectionMessage>
      )}
      <div className="actions">
        <Button appearance="primary" isDisabled={tooShort || busy} onClick={() => void fill()}>
          {busy ? 'Filling in…' : 'Fill in with AI'}
        </Button>
        {!busy && (
          <>
            <span className="muted actions-or">or</span>
            <Button appearance="subtle" onClick={onBlank}>
              Start from a blank form
            </Button>
          </>
        )}
        {busy && (
          <p className="wait-note" role="status" aria-live="polite">
            <span aria-hidden="true">
              <Spinner size="small" />
            </span>
            {waitMessage(seconds, useConfluence)}
          </p>
        )}
      </div>
      <p className="muted list-hint">
        Uses Forge LLMs, Claude models hosted by Atlassian. Your description stays on Atlassian and is saved with the draft. Each fill is billed to the app's Forge account, about one cent. You can also ask Plaudit Analyst in Rovo to draft one.
      </p>
    </Card>
  );
}

/** What is happening, in the order it happens, without pretending to know a percentage. */
export function waitMessage(seconds: number, useConfluence: boolean): string {
  if (useConfluence && seconds < 2) return 'Reading the Confluence pages linked to your recent work…';
  if (seconds < 6) return 'Asking the AI to fill in the inputs…';
  if (seconds < 12) return 'Choosing cautious figures, and the new time it might bring…';
  return `Still working, ${seconds} seconds so far. A long description can take up to 20 seconds.`;
}
