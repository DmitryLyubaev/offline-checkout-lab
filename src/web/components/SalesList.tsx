import type { SaleRow } from '../db.ts';
import { formatCents } from '../money.ts';

const BADGES = {
  pending: { icon: '◐', label: 'Pending sync' },
  synced: { icon: '✓', label: 'Synced' },
  needs_attention: { icon: '!', label: 'Needs attention' },
} as const;

export function SalesList({ rows, onSync }: { rows: SaleRow[]; onSync: () => void }) {
  return (
    <section className="panel sales" aria-label="Sales panel">
      <h2>Sales</h2>
      <ul aria-label="Sales">
        {rows.map((s) => {
          const badge = BADGES[s.status];
          return (
            <li key={s.saleId} className={`sale ${s.status}`}>
              <span className="receipt-no">{s.receiptNo}</span>
              <span>{formatCents(s.payload.totalCents)}</span>
              <span className="sold-at">{new Date(s.payload.soldAt).toLocaleTimeString()}</span>
              <span className={`badge ${s.status}`}>
                <span aria-hidden="true">{badge.icon}</span> {badge.label}
                {s.status === 'needs_attention' && s.reason ? `: ${s.reason}` : ''}
              </span>
              {s.status === 'pending' && s.lastError && <span className="last-error">Last attempt failed</span>}
              {s.serverReceipt && (
                <span className="recorded">Recorded {new Date(s.serverReceipt.recordedAt).toLocaleTimeString()}</span>
              )}
            </li>
          );
        })}
      </ul>
      {!rows.length && <p className="empty">No sales yet</p>}
      <button type="button" onClick={onSync}>
        Sync now
      </button>
    </section>
  );
}
