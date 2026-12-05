import type { LabState } from '../../shared/types.ts';

interface Props {
  lab: LabState | null;
  persisted: 'yes' | 'no' | 'unknown';
  note: string;
  onRefresh: () => void;
  onReplay: () => void;
  onReset: () => void;
}

export function LabPanel({ lab, persisted, note, onRefresh, onReplay, onReset }: Props) {
  return (
    <section className="panel lab" aria-label="Lab panel">
      <h2>Lab panel</h2>
      <p className="figures">
        {lab
          ? `Server: on hand ${lab.product.onHand} · reserved ${lab.product.reserved} · available ${lab.product.available} · sales ${lab.counts.sales} · movements ${lab.counts.movements}`
          : 'Server figures unavailable'}
      </p>
      <p>Storage persisted: {persisted}</p>
      <div className="row">
        <button type="button" onClick={onRefresh}>
          Refresh
        </button>
        <button type="button" onClick={onReplay}>
          Replay last upload
        </button>
        <button type="button" onClick={onReset}>
          Reset lab
        </button>
      </div>
      {note && <p className="lab-note">{note}</p>}
    </section>
  );
}
