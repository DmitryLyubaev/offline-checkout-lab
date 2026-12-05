import { useState } from 'react';
import { PRODUCT, type SaleLine } from '../../shared/types.ts';
import { formatCents, parseTendered } from '../money.ts';

interface Props {
  lines: SaleLine[];
  tendered: string;
  onAdd: () => void;
  onTendered: (value: string) => void;
  onPay: (tenderedCents: number) => Promise<void>;
}

export function Basket({ lines, tendered, onAdd, onTendered, onPay }: Props) {
  const [busy, setBusy] = useState(false);
  const total = lines.reduce((n, l) => n + l.qty * l.unitPriceCents, 0);
  const cents = parseTendered(tendered);
  const enough = lines.length > 0 && cents !== null && cents >= total;
  const showError = tendered.trim() !== '' && lines.length > 0 && !enough;

  const pay = async () => {
    if (!enough || busy) return;
    setBusy(true);
    try {
      await onPay(cents);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel basket" aria-label="Basket">
      <div className="row">
        <button type="button" onClick={onAdd} disabled={lines.length > 0}>
          Add {PRODUCT.name}
        </button>
        <span className="basket-lines">
          {lines.length ? `Basket: ${PRODUCT.name} × ${lines[0].qty}  ${formatCents(total)}` : 'Basket is empty'}
        </span>
      </div>
      <div className="row">
        <label>
          Tendered <input value={tendered} onChange={(e) => onTendered(e.target.value)} inputMode="decimal" />
        </label>
        {enough && <span>Change {formatCents(cents - total)}</span>}
        <button type="button" className="primary" onClick={pay} disabled={!enough || busy}>
          Pay cash
        </button>
      </div>
      {showError && <p className="error">Tendered must be at least {formatCents(total)}</p>}
    </section>
  );
}
