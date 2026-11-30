import Button from '@atlaskit/button/new';
import { useState } from 'react';

/** How a figure was calculated: there for anyone who checks, out of the way for everyone else. */
export function MethodNotes({ notes }: { notes: readonly string[] }) {
  const [open, setOpen] = useState(false);
  if (notes.length === 0) return null;
  return (
    <div className="method-notes">
      <Button appearance="subtle" spacing="compact" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? 'Hide method' : 'How this was calculated'}
      </Button>
      {open && (
        <ul className="limitations muted">
          {notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
