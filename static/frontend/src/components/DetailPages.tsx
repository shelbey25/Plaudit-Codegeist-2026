import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useFullPage } from './FullPage';

export interface Detail {
  id: string;
  title: string;
  /** One line that answers the question before anyone opens it. */
  summary: string;
  /** The full detail, shown on a page of its own. Usually a Card with the same title. */
  page: ReactNode;
}

/**
 * Detail that opens as a page of its own rather than expanding in place: a list
 * of rows, each with its one-line answer, under what leads the page. A row opens
 * its page, which fills the whole app: the title, choices, and tabs are hidden
 * until Back or Escape returns to exactly where the person was, with focus on
 * the row they opened.
 */
export function DetailPages({ details, title, hint, backLabel, context, children }: { details: readonly Detail[]; title: string; hint?: string; backLabel: string; context?: string; children?: ReactNode }) {
  const [open, setOpen] = useState<string | null>(null);
  const full = useFullPage();
  // Both change in one render, so the row is visible again by the time it takes focus.
  const show = (id: string | null) => {
    setOpen(id);
    full?.show(id !== null);
  };
  useEffect(() => () => full?.show(false), [full]);
  const rows = useRef(new Map<string, HTMLButtonElement>());
  const opened = useRef<string | null>(null);
  const headingId = useId();
  const current = details.find((detail) => detail.id === open);

  useEffect(() => {
    if (open !== null || !opened.current) return;
    rows.current.get(opened.current)?.focus();
    opened.current = null;
  }, [open]);

  const page = current && (
    <DetailPage backLabel={backLabel} context={context} onBack={() => show(null)}>
      {current.page}
    </DetailPage>
  );
  return (
    <>
      {page && (full ? createPortal(page, full.target) : page)}
      {/* Hidden rather than removed while a page is open, so what was open above stays as it was. */}
      <div className="stack detail-hidden" hidden={current !== undefined}>
        {children}
        {details.length > 0 && (
          <>
            <h2 id={headingId} className="dash-section-title results-detail-title">
              {title}
            </h2>
            {hint && <p className="muted results-detail-hint">{hint}</p>}
            <ul className="detail-list" aria-labelledby={headingId}>
              {details.map((detail) => (
                <li key={detail.id}>
                  <button
                    type="button"
                    className="detail-row"
                    ref={(button) => {
                      if (button) rows.current.set(detail.id, button);
                      else rows.current.delete(detail.id);
                    }}
                    onClick={() => {
                      opened.current = detail.id;
                      show(detail.id);
                    }}
                  >
                    <span className="detail-row-text">
                      <span className="detail-row-title">{detail.title}</span>
                      {/* Keeps title and summary apart when read aloud; the layout ignores it. */}{' '}
                      <span className="detail-row-summary">{detail.summary}</span>
                    </span>
                    <span className="detail-chevron" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </>
  );
}

function DetailPage({ backLabel, context, onBack, children }: { backLabel: string; context?: string; onBack: () => void; children: ReactNode }) {
  const page = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // The page's own heading takes focus, so it is read first and in view.
    const heading = page.current?.querySelector<HTMLElement>('.card-title');
    if (!heading) return;
    heading.tabIndex = -1;
    heading.focus();
  }, []);
  return (
    <div
      ref={page}
      className="detail-page simulate"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          onBack();
        }
      }}
    >
      <button type="button" className="detail-page-back" onClick={onBack}>
        <span className="detail-page-back-chevron" aria-hidden="true" />
        {backLabel}
      </button>
      {/* What the page belongs to leads it, above the part's own heading. */}
      {context && <h1 className="detail-page-title">{context}</h1>}
      {children}
    </div>
  );
}
