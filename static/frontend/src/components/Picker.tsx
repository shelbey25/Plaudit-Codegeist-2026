import Textfield from '@atlaskit/textfield';
import { useEffect, useId, useRef, type ReactNode, type Ref } from 'react';

/**
 * A choice that gets a page of its own instead of a dropdown, so long names and
 * their details are easy to read. Back, or Escape, returns without changing anything.
 */
export function PickerPage({ title, description, onBack, children }: { title: string; description?: ReactNode; onBack: () => void; children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  return (
    <section
      className="picker"
      aria-labelledby="picker-title"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          onBack();
        }
      }}
    >
      <button type="button" className="picker-back" onClick={onBack}>
        <span className="picker-back-chevron" aria-hidden="true" />
        Back
      </button>
      <h2 id="picker-title" ref={heading} tabIndex={-1} className="picker-title">
        {title}
      </h2>
      {description && <p className="muted picker-description">{description}</p>}
      {children}
    </section>
  );
}

export function PickerList({ label, children }: { label?: string; children: ReactNode }) {
  const id = useId();
  return (
    <div className="picker-group">
      {label && (
        <h3 id={id} className="picker-group-title">
          {label}
        </h3>
      )}
      <ul className="picker-list" aria-labelledby={label ? id : undefined}>
        {children}
      </ul>
    </div>
  );
}

export function PickerOption({ name, detail, current, onSelect }: { name: string; detail?: string; current: boolean; onSelect: () => void }) {
  return (
    <li>
      <button type="button" className="picker-option" aria-current={current ? 'true' : undefined} onClick={onSelect}>
        <span className="picker-option-text">
          <span className="picker-option-name">{name}</span>
          {/* The space keeps name and detail apart when read aloud; the flex layout ignores it. */}
          {detail && ' '}
          {detail && <span className="picker-option-detail">{detail}</span>}
        </span>
        {current && (
          <span className="picker-current" aria-hidden="true">
            Selected
          </span>
        )}
      </button>
    </li>
  );
}

export function PickerSearch({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const id = useId();
  return (
    <div className="field picker-search">
      <label htmlFor={id}>{label}</label>
      <Textfield id={id} type="search" value={value} autoComplete="off" onChange={(event) => onChange((event.target as HTMLInputElement).value)} />
    </div>
  );
}

/** A labelled button in the line under the title, showing the current choice and opening its page. */
export function ScopeField({ id, label, value, onOpen, buttonRef, disabled = false }: { id: string; label: string; value: string; onOpen: () => void; buttonRef?: Ref<HTMLButtonElement>; disabled?: boolean }) {
  return (
    <div className="scope-field">
      <span className="scope-label" id={`${id}-label`}>
        {label}
      </span>
      <button type="button" id={id} ref={buttonRef} className="scope-button" aria-labelledby={`${id}-label ${id}-value`} onClick={onOpen} disabled={disabled}>
        <span id={`${id}-value`} className="scope-value">
          {value}
        </span>
        <span className="scope-chevron" aria-hidden="true" />
      </button>
    </div>
  );
}
