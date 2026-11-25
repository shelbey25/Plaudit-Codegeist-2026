import Button from '@atlaskit/button/new';
import { rovo } from '@forge/bridge';
import { useEffect, useState } from 'react';

/** Must match the rovo:agent module in manifest.yml. A test checks this. */
export const ANALYST = { agentName: 'Plaudit Analyst', agentKey: 'plaudit-analyst' } as const;

/** Appears only where Rovo is available. Everything else works without it. */
export function AskAnalyst({ projectKey, onError }: { projectKey: string; onError: (message: string) => void }) {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    let stopped = false;
    Promise.resolve()
      .then(() => rovo.isEnabled())
      .then((enabled) => !stopped && setAvailable(enabled === true))
      .catch(() => undefined);
    return () => {
      stopped = true;
    };
  }, []);
  if (!available) return null;

  return (
    <Button
      onClick={() =>
        void rovo
          .open({ type: 'forge', ...ANALYST, prompt: `Where does time accumulate in project ${projectKey}, and how reliable is that finding?` })
          .catch(() => onError('Rovo chat could not be opened. You can find Plaudit Analyst in the Rovo chat panel.'))
      }
    >
      Ask Plaudit Analyst
    </Button>
  );
}
