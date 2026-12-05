import { useLiveQuery } from 'dexie-react-hooks';
import { useCallback, useEffect, useState } from 'react';
import { PRODUCT, type LabState, type SaleLine } from '../shared/types.ts';
import { Allowance } from './components/Allowance.tsx';
import { Basket } from './components/Basket.tsx';
import { LabPanel } from './components/LabPanel.tsx';
import { ParkedList } from './components/ParkedList.tsx';
import { SalesList } from './components/SalesList.tsx';
import { StatusBar, type Contact } from './components/StatusBar.tsx';
import { TILL_ID } from './config.ts';
import type { TillDb } from './db.ts';
import { fetchLabState, resetLabServer } from './lab-client.ts';
import type { Persisted } from './main.tsx';
import { formatCents } from './money.ts';
import { checkServer, checkStock, replayLastUpload, syncPending } from './sync.ts';
import { clearLocalTill, NoAllowance, parkBasket, recordSale, resumeParked } from './till-store.ts';

const MUG_LINE: SaleLine = { productId: PRODUCT.productId, qty: 1, unitPriceCents: PRODUCT.priceCents };

const STOCK_MESSAGES = {
  granted: 'Stock allowance granted',
  already_have: 'This till still has stock allowance left',
  no_stock: 'No stock available',
  rejected: 'The server refused the stock request',
  unreachable: 'Server unreachable — try again',
} as const;

export function App({ db, persisted }: { db: TillDb; persisted: Promise<Persisted> }) {
  // Every tab of the till renders from IndexedDB, so all tabs show the same truth.
  const allowance = useLiveQuery(() => db.allowance.toArray(), [db], []);
  const sales = useLiveQuery(() => db.sales.orderBy('createdAt').toArray(), [db], []);
  const parked = useLiveQuery(() => db.parked.orderBy('parkedAt').toArray(), [db], []);
  const contact = useLiveQuery(async () => (await db.meta.get('lastContact'))?.value as Contact | undefined, [db]);

  const [basket, setBasket] = useState<SaleLine[]>([]);
  const [tendered, setTendered] = useState('');
  const [message, setMessage] = useState('');
  const [lab, setLab] = useState<LabState | null>(null);
  const [labNote, setLabNote] = useState('');
  const [persistedState, setPersistedState] = useState<Persisted>('unknown');
  const [online, setOnline] = useState(navigator.onLine);

  const refreshLab = useCallback(async () => setLab(await fetchLabState()), []);

  useEffect(() => {
    void persisted.then(setPersistedState);
    void checkServer(db).then(refreshLab);
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, [db, persisted, refreshLab]);

  const payCash = async (tenderedCents: number) => {
    const lines = basket;
    try {
      const sale = await recordSale(db, { tillId: TILL_ID, lines, tenderedCents });
      setMessage(`Sale ${sale.receiptNo} recorded — change ${formatCents(sale.payload.changeCents)}`);
    } catch (err) {
      if (!(err instanceof NoAllowance)) throw err;
      await parkBasket(db, lines);
      setMessage('No stock allowance — basket parked until stock is checked');
    }
    setBasket([]);
    setTendered('');
  };

  const onCheckStock = async () => {
    try {
      setMessage(STOCK_MESSAGES[await checkStock(db, { tillId: TILL_ID })]);
    } catch (err) {
      setMessage(`Stock check failed: ${(err as Error).message}`);
    }
    await refreshLab();
  };

  const onSync = async () => {
    try {
      const r = await syncPending(db);
      setMessage(`Sync: ${r.synced} synced, ${r.attention} need attention, ${r.stillPending} still pending`);
    } catch (err) {
      setMessage(`Sync failed: ${(err as Error).message}`);
    }
    await refreshLab();
  };

  const onResume = async (basketId: string) => {
    // Clear first: cash typed while the stored basket loads must survive.
    setTendered('');
    setBasket(await resumeParked(db, basketId));
  };

  const onReplay = async () => {
    try {
      const r = await replayLastUpload(db);
      if (!r) setLabNote('Nothing uploaded yet');
      else {
        const body = r.body as { replayed?: boolean; receipt?: { receiptNo: string }; error?: string } | null;
        setLabNote(
          body?.receipt
            ? `Replay: ${r.status}, replayed ${String(body.replayed)}, receipt ${body.receipt.receiptNo}`
            : `Replay: ${r.status} ${body?.error ?? ''}`.trim(),
        );
      }
    } catch {
      setLabNote('Replay failed: server unreachable');
    }
    await refreshLab();
  };

  const onReset = async () => {
    if (!(await resetLabServer())) {
      setLabNote('Reset failed: server unreachable');
      return;
    }
    await clearLocalTill(db);
    setBasket([]);
    setTendered('');
    setMessage('');
    setLabNote('Lab reset: server and this till are back to the start');
    await refreshLab();
  };

  return (
    <main className="till">
      <StatusBar tillId={TILL_ID} contact={contact} online={online} />
      {message && (
        <p className="message" role="status">
          {message}
        </p>
      )}
      <Allowance rows={allowance} onCheckStock={onCheckStock} />
      <Basket
        lines={basket}
        tendered={tendered}
        onAdd={() => setBasket([MUG_LINE])}
        onTendered={setTendered}
        onPay={payCash}
      />
      <ParkedList rows={parked} canResume={basket.length === 0} onResume={onResume} />
      <SalesList rows={sales} onSync={onSync} />
      <LabPanel
        lab={lab}
        persisted={persistedState}
        note={labNote}
        onRefresh={refreshLab}
        onReplay={onReplay}
        onReset={onReset}
      />
    </main>
  );
}
