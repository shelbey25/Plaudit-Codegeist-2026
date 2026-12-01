import { useId, useState, type ReactNode } from 'react';
import { NumberInput, type NumberInputProps } from './NumberField';

/**
 * A value with a few common choices. The choices are the field's control, with Custom opening a number box for
 * anything else, so there is one control per value and nothing sits under the help text.
 */
export function PresetField({ label, value, presets, onChange, custom, hint, tag }: {
  label: string;
  value: number;
  presets: readonly { value: number; label: string }[];
  onChange: (value: number) => void;
  /** The number box Custom opens: its accessible name and limits. */
  custom: Omit<NumberInputProps, 'id' | 'value' | 'onChange' | 'autoFocus'> & { label: string };
  hint?: ReactNode;
  tag?: ReactNode;
}) {
  const id = useId();
  const matched = presets.some((p) => p.value === value);
  const [chosen, setChosen] = useState(!matched);
  const isCustom = chosen || !matched;
  const { label: customLabel, ...limits } = custom;
  return (
    <div className="field field-wide">
      <div className="field-head">
        <span className="field-label" id={`${id}-label`}>
          {label}
        </span>
        {tag}
      </div>
      <div className="field-control">
        <div className="segmented-control" role="group" aria-labelledby={`${id}-label`}>
          {presets.map((p) => (
            <button
              key={p.value}
              type="button"
              aria-pressed={!isCustom && value === p.value}
              onClick={() => {
                setChosen(false);
                onChange(p.value);
              }}
            >
              {p.label}
            </button>
          ))}
          <button type="button" aria-pressed={isCustom} onClick={() => setChosen(true)}>
            Custom
          </button>
        </div>
        {isCustom && (
          <div className="field-custom">
            <label className="visually-hidden" htmlFor={`${id}-custom`}>
              {customLabel}
            </label>
            <NumberInput id={`${id}-custom`} value={value} onChange={onChange} autoFocus={chosen && matched} {...limits} />
          </div>
        )}
      </div>
      {hint && <div className="field-hint">{hint}</div>}
    </div>
  );
}
