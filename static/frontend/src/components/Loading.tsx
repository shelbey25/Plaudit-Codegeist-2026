import Spinner from '@atlaskit/spinner';
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';

/**
 * Loading states that look like what is coming, appear only when a wait is
 * noticeable, and tell screen readers once rather than describing grey boxes.
 */

/** True once `active` has lasted `delay` ms, so quick answers never flash a placeholder. */
export function useDelayed(active: boolean, delay = 250): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!active) {
      setShown(false);
      return;
    }
    const timer = setTimeout(() => setShown(true), delay);
    return () => clearTimeout(timer);
  }, [active, delay]);
  return active && shown;
}

/** Seconds since `active` became true, for waits long enough to count. */
export function useElapsed(active: boolean): number {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    setSeconds(0);
    if (!active) return;
    const started = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return seconds;
}

/** A placeholder region: one polite status for assistive technology, shapes hidden from it. */
export function LoadingRegion({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={className} role="status" aria-live="polite" aria-busy="true">
      <span className="visually-hidden">{label}</span>
      <div aria-hidden="true">{children}</div>
    </div>
  );
}

export function SkeletonLine({ width = '100%', size = 'body', style }: { width?: string; size?: 'small' | 'body' | 'heading' | 'value'; style?: CSSProperties }) {
  return <span className={`sk sk-${size}`} style={{ width, ...style }} />;
}

export function SkeletonBlock({ height }: { height: number }) {
  return <span className="sk sk-block" style={{ height }} />;
}

/** A card with a title, a subtitle, and rows or a chart, the shape of most cards here. */
export function CardSkeleton({ rows = 4, chart = false, titleWidth = '40%' }: { rows?: number; chart?: boolean; titleWidth?: string }) {
  return (
    <div className="card sk-card">
      <SkeletonLine size="heading" width={titleWidth} />
      <SkeletonLine size="small" width="70%" />
      <div className="sk-rows">{chart ? <SkeletonBlock height={220} /> : Array.from({ length: rows }, (_, i) => <SkeletonLine key={i} width={`${92 - ((i * 17) % 30)}%`} />)}</div>
    </div>
  );
}

/** Rows of a table, with a lighter header. */
export function TableSkeleton({ rows = 5, columns = 4 }: { rows?: number; columns?: number }) {
  return (
    <div className="sk-table">
      {Array.from({ length: rows + 1 }, (_, r) => (
        <div key={r} className="sk-table-row" style={{ gridTemplateColumns: `2fr repeat(${Math.max(columns - 1, 1)}, minmax(0, 1fr))` }}>
          {Array.from({ length: columns }, (_, c) => (
            <SkeletonLine key={c} size={r === 0 ? 'small' : 'body'} width={c === 0 ? '80%' : `${50 + ((r * 13 + c * 7) % 40)}%`} />
          ))}
        </div>
      ))}
    </div>
  );
}

/** The Overview's own shape: summary, four tiles, then two chart cards. */
export function OverviewSkeleton() {
  return (
    <div className="stack overview">
      <div className="card summary sk-card">
        <SkeletonLine size="small" width="12%" />
        <SkeletonLine size="heading" width="78%" />
        <SkeletonLine size="heading" width="46%" />
        <div className="sk-rows">
          {[64, 52, 58, 40].map((w) => (
            <SkeletonLine key={w} width={`${w}%`} />
          ))}
        </div>
      </div>
      <div className="tiles tiles-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="tile sk-card">
            <SkeletonLine size="small" width="60%" />
            <SkeletonLine size="value" width="40%" />
            <SkeletonLine size="small" width="75%" />
          </div>
        ))}
      </div>
      <div className="grid-2">
        <CardSkeleton chart titleWidth="45%" />
        <CardSkeleton chart titleWidth="35%" />
      </div>
    </div>
  );
}

/** A finished simulation's shape: recommendation, headline figures, then a table. */
export function ResultsSkeleton() {
  return (
    <div className="stack">
      <div className="card sk-card">
        <SkeletonLine size="heading" width="55%" />
        <div className="sk-rows">
          {[88, 76, 82].map((w) => (
            <SkeletonLine key={w} width={`${w}%`} />
          ))}
        </div>
      </div>
      <div className="tiles tiles-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="tile sk-card">
            <SkeletonLine size="small" width="70%" />
            <SkeletonLine size="value" width="50%" />
          </div>
        ))}
      </div>
      <CardSkeleton rows={6} titleWidth="30%" />
    </div>
  );
}

/** A small note that fresh figures are on their way, while the current ones stay readable. */
export function UpdatingNote({ label = 'Updating' }: { label?: string }) {
  return (
    <span className="updating-note" role="status" aria-live="polite">
      <span aria-hidden="true">
        <Spinner size="small" />
      </span>
      <span>{label}</span>
    </span>
  );
}
