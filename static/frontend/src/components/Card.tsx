import type { ReactNode } from 'react';
import { useHeadingLevel } from './Section';

export function Card({ title, subtitle, action, children }: { title: string; subtitle?: string; action?: ReactNode; children: ReactNode }) {
  const Heading = useHeadingLevel() === 3 ? 'h3' : 'h2';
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
