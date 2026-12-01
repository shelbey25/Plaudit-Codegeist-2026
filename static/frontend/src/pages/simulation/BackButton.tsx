import Button from '@atlaskit/button/new';
import type { ReactNode } from 'react';

/** Back to the page this one came from: a bordered secondary button, led by a chevron pointing back. */
export function BackButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <Button onClick={onClick}>
      <span className="back-button">
        <span className="back-chevron" aria-hidden="true" />
        {children}
      </span>
    </Button>
  );
}
