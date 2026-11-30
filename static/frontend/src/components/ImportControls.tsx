import Button from '@atlaskit/button/new';
import Select from '@atlaskit/select';
import Textfield from '@atlaskit/textfield';
import type { StartImportInput } from '../../../../shared/schemas/api';
import { formatDate } from '../utils/format';
import { OptionLabel, wrapStyles } from './SelectOption';

/** The period the next import reads: a number of days back from now, or, with days 0, two dates (YYYY-MM-DD). */
export interface Period {
  days: number;
  from: string;
  to: string;
}
export const DEFAULT_PERIOD: Period = { days: 90, from: '', to: '' };

interface Option {
  label: string;
  value: number;
}
const OPTIONS: Option[] = [30, 90, 180, 365].map((days) => ({ label: `Last ${days} days`, value: days })).concat({ label: 'Custom range', value: 0 });

type Range = Pick<StartImportInput, 'days' | 'from' | 'to'>;

/** Why the period cannot be imported yet, if it cannot. */
export const periodProblem = (period: Period): string | null =>
  period.days > 0 ? null : !period.from || !period.to ? 'Choose the first and last day.' : period.from > period.to ? 'The first day must come before the last.' : null;

export const importRange = (period: Period): Range =>
  period.days > 0 ? { days: period.days } : { from: new Date(`${period.from}T00:00:00`).toISOString(), to: new Date(`${period.to}T23:59:59`).toISOString() };

export function ImportButton({ canImport, busy, ready, hasData, onImport }: { canImport: boolean; busy: boolean; ready: boolean; hasData: boolean; onImport: () => void }) {
  return (
    <Button appearance={hasData ? 'default' : 'primary'} isDisabled={!canImport || busy || !ready} onClick={onImport}>
      {hasData ? 'Import again' : 'Import history'}
    </Button>
  );
}

/** Chooses the period for the next import. It changes nothing shown until someone imports. */
export function PeriodSelect({ period, disabled, now = Date.now(), onChange }: { period: Period; disabled: boolean; now?: number; onChange: (period: Period) => void }) {
  const since = (days: number) => `From ${formatDate(new Date(now - days * 86_400_000).toISOString())} to today`;
  const problem = periodProblem(period);
  return (
    <>
      <div className="scope-field scope-period">
        <label className="scope-label" htmlFor="import-range">
          Period to import
        </label>
        <Select<Option>
          inputId="import-range"
          options={OPTIONS}
          value={OPTIONS.find((o) => o.value === period.days)}
          onChange={(option) => option && onChange({ ...period, days: option.value })}
          formatOptionLabel={(option, { context }) =>
            context === 'menu' ? <OptionLabel name={option.label} detail={option.value > 0 ? since(option.value) : 'Choose the first and last day'} /> : option.label
          }
          styles={wrapStyles<Option>()}
          isSearchable={false}
          isDisabled={disabled}
        />
      </div>
      {period.days === 0 && (
        <>
          <div className="scope-field scope-date">
            <label className="scope-label" htmlFor="import-from">
              From
            </label>
            <Textfield id="import-from" type="date" value={period.from} isDisabled={disabled} onChange={(e) => onChange({ ...period, from: (e.target as HTMLInputElement).value })} />
          </div>
          <div className="scope-field scope-date">
            <label className="scope-label" htmlFor="import-to">
              To
            </label>
            <Textfield id="import-to" type="date" value={period.to} isDisabled={disabled} onChange={(e) => onChange({ ...period, to: (e.target as HTMLInputElement).value })} />
          </div>
          {period.from && period.to && problem && <p className="scope-note scope-problem">{problem}</p>}
        </>
      )}
    </>
  );
}
