import Textfield from '@atlaskit/textfield';
import { useId, type ReactNode } from 'react';

/** A labelled number input. Percentages are shown as 0 to 100 and stored as 0 to 1. */
export function NumberField({ label, value, onChange, min = 0, max, step = 1, percent, suffix, hint }: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  percent?: boolean;
  suffix?: string;
  hint?: ReactNode;
}) {
  const id = useId();
  const shown = percent ? Math.round(value * 1000) / 10 : value;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="field-input">
        <Textfield
          id={id}
          type="number"
          value={Number.isFinite(shown) ? shown : ''}
          min={percent ? min * 100 : min}
          max={max === undefined ? undefined : percent ? max * 100 : max}
          step={step}
          isCompact
          onChange={(event) => {
            const raw = Number((event.target as HTMLInputElement).value);
            if (!Number.isFinite(raw)) return;
            onChange(percent ? raw / 100 : raw);
          }}
          elemAfterInput={<span className="field-suffix">{percent ? '%' : suffix}</span>}
        />
      </div>
      {hint && <div className="field-hint">{hint}</div>}
    </div>
  );
}
