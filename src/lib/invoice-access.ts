/**
 * Who may act on an invoice (approve, reject, push to SAP, re-extract, edit lines, delete).
 * Each login sees and acts only on the invoices it captured. A CLIENT_ADMIN also acts on invoices
 * saved before login tracking (no captured-by login). SUPER_ADMIN (Trustline) acts on any invoice.
 */
export type AccessSession = { role: string; clientId: string | null; userId: string };

export function canActOn(session: AccessSession, inv: { clientId: string; capturedById?: string | null }): boolean {
  if (session.role === 'SUPER_ADMIN') return true;
  if (inv.clientId !== session.clientId) return false;
  if (!inv.capturedById) return session.role === 'CLIENT_ADMIN';
  return inv.capturedById === session.userId;
}
