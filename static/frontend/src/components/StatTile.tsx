export function StatTile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="tile" role="group" aria-label={label}>
      <div className="tile-label">{label}</div>
      <div className="tile-value">{value}</div>
      {note && <div className="tile-note">{note}</div>}
    </div>
  );
}
