import Button from '@atlaskit/button/new';
import Textfield from '@atlaskit/textfield';
import { useState } from 'react';
import type { StartImportInput } from '../../../../shared/schemas/api';
import { formatDate } from '../utils/format';
import { PickerList, PickerOption, PickerPage } from './Picker';

const PRESETS = [30, 90, 180, 365] as const;

/** The period the next import reads: a number of days back from now, or two dates (YYYY-MM-DD). */
export type Period = { days: number } | { from: string; to: string };
export const DEFAULT_PERIOD: Period = { days: 90 };

type Range = Pick<StartImportInput, 'days' | 'from' | 'to'>;

const day = (date: string) => formatDate(`${date}T12:00:00`);
export const periodLabel = (period: Period): string => ('days' in period ? `Last ${period.days} days` : `${day(period.from)} to ${day(period.to)}`);
export const importRange = (period: Period): Range =>
  'days' in period ? { days: period.days } : { from: new Date(`${period.from}T00:00:00`).toISOString(), to: new Date(`${period.to}T23:59:59`).toISOString() };

export function ImportButton({ canImport, busy, hasData, onImport }: { canImport: boolean; busy: boolean; hasData: boolean; onImport: () => void }) {
  return (
    <Button appearance="primary" isDisabled={!canImport || busy} onClick={onImport}>
      {hasData ? 'Import again' : 'Import history'}
    </Button>
  );
}

/** Chooses the period for the next import. It changes nothing shown until someone imports. */
export function PeriodPage({ period, coverage, now = Date.now(), onChoose, onBack }: { period: Period; coverage: string | null; now?: number; onChoose: (period: Period) => void; onBack: () => void }) {
  const [custom, setCustom] = useState('from' in period);
  const [from, setFrom] = useState('from' in period ? period.from : '');
  const [to, setTo] = useState('from' in period ? period.to : '');
  const invalid = !from || !to || from > to;
  const since = (days: number) => formatDate(new Date(now - days * 86_400_000).toISOString());

  return (
    <PickerPage
      title="Period to import"
      description={
        <>
          Plaudit reads history from this period the next time you import. Choosing one changes nothing shown until then.
          {coverage && ` The history shown now covers ${coverage}.`}
        </>
      }
      onBack={onBack}
    >
      <PickerList>
        {PRESETS.map((days) => (
          <PickerOption key={days} name={`Last ${days} days`} detail={`From ${since(days)} to today`} current={'days' in period && period.days === days} onSelect={() => onChoose({ days })} />
        ))}
        {/* Marked only once its dates are in use, so Selected always names what the next import reads. */}
        <PickerOption name="Custom range" detail={'from' in period ? periodLabel(period) : 'Choose the first and last day'} current={'from' in period} onSelect={() => setCustom(true)} />
      </PickerList>
      {custom && (
        <div className="picker-custom" role="group" aria-label="Custom range">
          <div className="field date-field">
            <label htmlFor="period-from">From</label>
            <Textfield id="period-from" type="date" value={from} onChange={(e) => setFrom((e.target as HTMLInputElement).value)} />
          </div>
          <div className="field date-field">
            <label htmlFor="period-to">To</label>
            <Textfield id="period-to" type="date" value={to} onChange={(e) => setTo((e.target as HTMLInputElement).value)} />
          </div>
          <Button appearance="primary" isDisabled={invalid} onClick={() => onChoose({ from, to })}>
            Use these dates
          </Button>
          {from && to && from > to && (
            <ul className="problems">
              <li>The first day must come before the last.</li>
            </ul>
          )}
        </div>
      )}
    </PickerPage>
  );
}
