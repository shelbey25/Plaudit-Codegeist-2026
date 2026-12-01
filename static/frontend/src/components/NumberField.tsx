import Textfield from '@atlaskit/textfield';
import { useId, type ReactNode } from 'react';

export interface NumberInputProps {
  id?: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  /** Shown as 0 to 100 and stored as 0 to 1. */
  percent?: boolean;
  /** Unit inside the box, after the number. Percentages show % unless told otherwise. */
  suffix?: string;
  isDisabled?: boolean;
  autoFocus?: boolean;
}

/** The number box alone, for a field that labels it some other way. */
export function NumberInput({ id, value, onChange, min = 0, max, step = 1, percent, suffix, isDisabled, autoFocus }: NumberInputProps) {
  const shown = percent ? Math.round(value * 1000) / 10 : value;
  return (
    <div className="field-input">
      <Textfield
        id={id}
        type="number"
        value={Number.isFinite(shown) ? shown : ''}
        min={percent ? min * 100 : min}
        max={max === undefined ? undefined : percent ? max * 100 : max}
        step={step}
        isDisabled={isDisabled}
        autoFocus={autoFocus}
        onChange={(event) => {
          const raw = Number((event.target as HTMLInputElement).value);
          if (!Number.isFinite(raw)) return;
          onChange(percent ? raw / 100 : raw);
        }}
        elemAfterInput={<span className="field-suffix">{suffix ?? (percent ? '%' : '')}</span>}
      />
    </div>
  );
}

/**
 * A labelled number field: the label, with where the value came from beside it, then the box, then help text.
 * Percentages are shown as 0 to 100 and stored as 0 to 1.
 */
export function NumberField({ label, tag, hint, ...input }: NumberInputProps & {
  label: string;
  /** Where the value came from, such as AI estimate or Measured. Sits on the label's line, never in the help text. */
  tag?: ReactNode;
  hint?: ReactNode;
}) {
  const id = useId();
  return (
    <div className="field">
      <div className="field-head">
        <label htmlFor={id}>{label}</label>
        {tag}
      </div>
      <NumberInput id={id} {...input} />
      {hint && <div className="field-hint">{hint}</div>}
    </div>
  );
}
