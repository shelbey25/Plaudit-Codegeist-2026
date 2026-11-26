import { useState } from 'react';

const KEY = 'plaudit.guide.dismissed';

function dismissed(): boolean {
  try {
    return window.localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

/** Three steps for a first visit, so nobody has to work out where to start. Remembered per browser once dismissed. */
export function Guide() {
  const [hidden, setHidden] = useState(dismissed);
  if (hidden) return null;
  const close = () => {
    setHidden(true);
    try {
      window.localStorage.setItem(KEY, '1');
    } catch {
      // Storage blocked: the guide simply returns next time.
    }
  };
  return (
    <section className="guide" aria-label="How Plaudit works">
      <ol className="guide-steps">
        <li className="guide-now">
          <strong>1. See how work moves</strong>
          <span>You are here: how long work takes and where the time goes.</span>
        </li>
        <li>
          <strong>2. Describe a technology</strong>
          <span>Select Test a technology, then say what it does in your own words.</span>
        </li>
        <li>
          <strong>3. Get an answer you can trust</strong>
          <span>Pilot it, revise it, or not yet, and how sure Plaudit is.</span>
        </li>
      </ol>
      <div className="guide-actions">
        <button type="button" className="guide-close" onClick={close}>
          Got it
        </button>
      </div>
    </section>
  );
}
