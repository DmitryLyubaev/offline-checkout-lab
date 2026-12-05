import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { TillDb } from './db.ts';
import './styles.css';

export type Persisted = 'yes' | 'no' | 'unknown';

const db = new TillDb();

/** Ask the browser not to evict this origin's storage. The answer is shown as-is in the Lab panel. */
async function requestPersistence(): Promise<Persisted> {
  if (!navigator.storage?.persist) return 'unknown';
  try {
    return (await navigator.storage.persist()) ? 'yes' : 'no';
  } catch {
    return 'unknown';
  }
}

const persisted = requestPersistence();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App db={db} persisted={persisted} />
  </StrictMode>,
);
