import type { ParkedRow } from '../db.ts';

interface Props {
  rows: ParkedRow[];
  canResume: boolean;
  onResume: (basketId: string) => void;
}

export function ParkedList({ rows, canResume, onResume }: Props) {
  if (!rows.length) return null;
  return (
    <section className="panel parked" aria-label="Parked baskets">
      <p>Parked: {rows.length} basket(s) — waiting for stock check</p>
      <ul>
        {rows.map((r) => (
          <li key={r.basketId}>
            Lab Mug × {r.lines.reduce((n, l) => n + l.qty, 0)}, parked {new Date(r.parkedAt).toLocaleTimeString()}
            <button type="button" onClick={() => onResume(r.basketId)} disabled={!canResume}>
              Resume
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
