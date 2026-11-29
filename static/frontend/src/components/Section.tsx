import { createContext, useContext, useId, useState, type ReactNode } from 'react';

/** Cards inside a section sit one heading level below it. */
const HeadingLevel = createContext<2 | 3>(2);
export const useHeadingLevel = () => useContext(HeadingLevel);

/** A titled group of cards on the Overview. */
export function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="dash-section" aria-labelledby={id}>
      <div className="dash-section-head">
        <h2 id={id} className="dash-section-title">{title}</h2>
        {description && <p className="muted">{description}</p>}
      </div>
      <HeadingLevel.Provider value={3}>{children}</HeadingLevel.Provider>
    </section>
  );
}

/**
 * A section that starts closed, for detail most people need only now and then. The content stays on the
 * page, so find-in-page and tests still reach it; with lazy, it is not drawn until first opened, so
 * anything it fetches waits until someone asks.
 */
export function Disclosure({ title, description, defaultOpen = false, lazy = false, children }: { title: string; description?: string; defaultOpen?: boolean; lazy?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  const [opened, setOpened] = useState(defaultOpen);
  const id = useId();
  return (
    <section className="dash-section dash-disclosure" aria-labelledby={`${id}-title`}>
      <div className="dash-section-head">
        <h2 className="dash-section-title" id={`${id}-title`}>
          <button
            type="button"
            className="disclosure-toggle"
            aria-expanded={open}
            aria-controls={`${id}-body`}
            onClick={() => {
              setOpen(!open);
              setOpened(true);
            }}
          >
            <span className="disclosure-label">{title}</span>
            <span className="disclosure-chevron" aria-hidden="true" />
          </button>
        </h2>
        {description && <p className="muted">{description}</p>}
      </div>
      <div id={`${id}-body`} hidden={!open}>
        {(!lazy || opened) && <HeadingLevel.Provider value={3}>{children}</HeadingLevel.Provider>}
      </div>
    </section>
  );
}
