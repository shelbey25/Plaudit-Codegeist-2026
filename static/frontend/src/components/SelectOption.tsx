import type { StylesConfig } from '@atlaskit/select';

/** Long names wrap instead of ending in an ellipsis, in the box and in the menu. */
export function wrapStyles<T>(): StylesConfig<T, false> {
  return {
    singleValue: (base) => ({ ...base, whiteSpace: 'normal', overflow: 'visible', textOverflow: 'clip', overflowWrap: 'anywhere' }),
    option: (base) => ({ ...base, whiteSpace: 'normal', overflowWrap: 'anywhere' }),
  };
}

/** A menu row with a quieter second line, so a long list is easy to read. The box shows only the name. */
export function OptionLabel({ name, detail }: { name: string; detail?: string }) {
  return (
    <span className="option-label">
      <span className="option-name">{name}</span>
      {/* The space keeps the two lines apart when read aloud; the layout ignores it. */}
      {detail && ' '}
      {detail && <span className="option-detail">{detail}</span>}
    </span>
  );
}
