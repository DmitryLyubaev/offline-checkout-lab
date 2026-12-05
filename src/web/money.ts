/** Parse what the cashier typed as tendered cash ("20", "$20", "12.50") into whole cents, or null. */
export function parseTendered(input: string): number | null {
  const match = /^\$?(\d+)(?:\.(\d{1,2}))?$/.exec(input.trim());
  if (!match) return null;
  const cents = Number(match[1]) * 100 + Number((match[2] ?? '0').padEnd(2, '0'));
  return Number.isSafeInteger(cents) ? cents : null;
}

export function formatCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}
