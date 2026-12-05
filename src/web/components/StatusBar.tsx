export interface Contact {
  ok: boolean;
  at: string;
}

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

export function StatusBar({ tillId, contact, online }: { tillId: string; contact?: Contact; online: boolean }) {
  const reachable = online && contact?.ok === true;
  return (
    <header className="status-bar">
      <h1>
        Offline Checkout Lab <span className="till-id">· {tillId}</span>
      </h1>
      <p className={`connection ${reachable ? 'up' : 'down'}`}>
        <span aria-hidden="true">●</span> {reachable ? 'Server reachable' : 'Server unreachable'}
        {contact && <span className="checked"> (checked {time(contact.at)})</span>}
      </p>
    </header>
  );
}
