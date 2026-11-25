import Button from '@atlaskit/button/new';
import Select from '@atlaskit/select';
import Textfield from '@atlaskit/textfield';
import { useState } from 'react';
import type { StartImportInput } from '../../../../shared/schemas/api';

const PRESETS = [
  { label: 'Last 30 days', value: 30 },
  { label: 'Last 90 days', value: 90 },
  { label: 'Last 180 days', value: 180 },
  { label: 'Last 365 days', value: 365 },
  { label: 'Custom range', value: 0 },
];

type Range = Pick<StartImportInput, 'days' | 'from' | 'to'>;

export function ImportControls({ canImport, busy, hasData, onImport }: { canImport: boolean; busy: boolean; hasData: boolean; onImport: (range: Range) => void }) {
  const [preset, setPreset] = useState(PRESETS[1]!);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const custom = preset.value === 0;
  const invalid = custom && (!from || !to || from > to);

  const submit = () =>
    onImport(
      custom
        ? { from: new Date(`${from}T00:00:00`).toISOString(), to: new Date(`${to}T23:59:59`).toISOString() }
        : { days: preset.value },
    );

  return (
    <div className="import-controls">
      <div className="range-select">
        <Select
          inputId="import-range"
          aria-label="Import period"
          options={PRESETS}
          value={preset}
          onChange={(option) => option && setPreset(option as (typeof PRESETS)[number])}
          isSearchable={false}
          isDisabled={!canImport || busy}
        />
      </div>
      {custom && (
        <>
          <div className="date-field"><Textfield type="date" aria-label="From date" value={from} onChange={(e) => setFrom(e.currentTarget.value)} /></div>
          <div className="date-field"><Textfield type="date" aria-label="To date" value={to} onChange={(e) => setTo(e.currentTarget.value)} /></div>
        </>
      )}
      <Button appearance="primary" isDisabled={!canImport || busy || invalid} onClick={submit}>
        {hasData ? 'Import again' : 'Import history'}
      </Button>
    </div>
  );
}
