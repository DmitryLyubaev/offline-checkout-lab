import type { AllowanceRow } from '../db.ts';

export function Allowance({ rows, onCheckStock }: { rows: AllowanceRow[]; onCheckStock: () => void }) {
  const granted = rows.filter((r) => r.status === 'granted');
  const allocated = granted.reduce((n, r) => n + r.unitsAllocated, 0);
  const remaining = granted.reduce((n, r) => n + r.remaining, 0);
  return (
    <section className="panel allowance" aria-label="Stock allowance">
      <p>{granted.length ? `Stock allowance: ${remaining} of ${allocated} left` : 'Stock allowance: none'}</p>
      <button type="button" onClick={onCheckStock}>
        Check stock
      </button>
    </section>
  );
}
