import { useId, useState, type ReactNode } from 'react';
import { useHeadingLevel } from './Section';

/**
 * A titled card. Given a summary, it is collapsible: closed, it shows only its
 * title and that one line, so a long page reads as a list of answers, and
 * every detail is one click away.
 */
export function Card({
  title,
  subtitle,
  action,
  children,
  summary,
  defaultOpen = false,
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
  children: ReactNode;
  /** Makes the card collapsible, with this line shown while closed. */
  summary?: ReactNode;
  defaultOpen?: boolean;
}) {
  const Heading = useHeadingLevel() === 3 ? 'h3' : 'h2';
  const [open, setOpen] = useState(defaultOpen);
  const body = useId();
  if (summary === undefined) {
    return (
      <section className="card" aria-label={title}>
        <header className="card-header">
          <Heading className="card-title">{title}</Heading>
          {action}
          {subtitle && <p className="card-subtitle">{subtitle}</p>}
        </header>
        {children}
      </section>
    );
  }
  return (
    <section className={`card card-collapsible${open ? ' card-open' : ''}`} aria-label={title}>
      <header className="card-header">
        <Heading className="card-title">
          <button type="button" className="disclosure-toggle" aria-expanded={open} aria-controls={body} onClick={() => setOpen(!open)}>
            <span className="disclosure-label">{title}</span>
            <span className="disclosure-chevron" aria-hidden="true" />
          </button>
        </Heading>
        {open && action}
        {open ? subtitle && <p className="card-subtitle">{subtitle}</p> : <p className="card-summary">{summary}</p>}
      </header>
      <div id={body} hidden={!open}>
        {children}
      </div>
    </section>
  );
}
