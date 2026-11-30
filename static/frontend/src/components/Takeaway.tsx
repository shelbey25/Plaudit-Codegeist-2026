import type { ReactNode } from 'react';

/**
 * What a page of figures means, before the figures: one plain answer, then the
 * one thing to do about it. Every detail page leads with one.
 */
export function Takeaway({ tone = 'neutral', next, children }: { tone?: 'good' | 'warning' | 'neutral'; next?: ReactNode; children: ReactNode }) {
  return (
    <div className={`takeaway takeaway-${tone}`}>
      <p className="takeaway-answer">{children}</p>
      {next && (
        <p className="takeaway-next">
          <span className="takeaway-label">Next step</span>
          <span>{next}</span>
        </p>
      )}
    </div>
  );
}
