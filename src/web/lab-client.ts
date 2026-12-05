import type { LabState } from '../shared/types.ts';

/** Server figures for the Lab panel, or null when the API cannot be reached. */
export async function fetchLabState(): Promise<LabState | null> {
  try {
    const res = await fetch('/api/lab/state');
    return res.ok ? ((await res.json()) as LabState) : null;
  } catch {
    return null;
  }
}

export async function resetLabServer(): Promise<boolean> {
  try {
    return (await fetch('/api/lab/reset', { method: 'POST' })).status === 204;
  } catch {
    return false;
  }
}
