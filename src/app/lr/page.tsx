'use client';

import { Fragment, useEffect, useState } from 'react';
import { Header, Footer } from '@/components/Chrome';

interface Row {
  lrNumber: string;
  transporter: string;
  status: 'PAID' | 'TO_PAY';
  boxes: number;
  lrAmount: string;
  allocated: string;
  balance: string;
  invoices: string[];
  fullyAllocated: boolean;
}

interface Allocation {
  id: string;
  lrId: string;
  invoiceId: string;
  amountPaise: number;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  enteredBy: string;
  approvedBy: string | null;
}

interface LrRecord {
  id: string;
  lrNumber: string;
  transporterName: string;
}

interface InvoiceOption {
  id: string;
  invoiceNumber: string;
  totalAmount: string | null;
}

const EMPTY = { lrNumber: '', lrDate: '', transporterName: '', amount: '', paymentType: 'PAID', boxes: '' };

export default function LrPage() {
  const [rows, setRows] = useState<Row[]>([]);
  const [allocations, setAllocations] = useState<Allocation[]>([]);
  const [lrs, setLrs] = useState<LrRecord[]>([]);
  const [invoices, setInvoices] = useState<InvoiceOption[]>([]);
  const [role, setRole] = useState<string>('');
  const [search, setSearch] = useState('');
  const [showOpenOnly, setShowOpenOnly] = useState(true);
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [alloc, setAlloc] = useState({ invoiceId: '', amount: '' });
  const [busy, setBusy] = useState(false);

  const load = async () => {
    const res = await fetch('/api/lrs', { cache: 'no-store' });
    const data = await res.json();
    setRows(data.rows ?? []);
    setAllocations(data.allocations ?? []);
    setLrs(data.lrRecords ?? []);
  };

  useEffect(() => {
    load();
    fetch('/api/auth/me', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((d) => setRole(d?.user?.role ?? ''));
    fetch('/api/invoices', { cache: 'no-store' }).then((r) => r.json()).then((d) => setInvoices(d.invoices ?? []));
  }, []);


  const createLr = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const res = await fetch('/api/lrs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(form),
    });
    const data = await res.json();
    setBusy(false);
    if (!res.ok) { setError(data.error ?? 'Could not save LR'); return; }
    setForm(EMPTY);
    load();
  };

  const allocate = async (lrId: string) => {
    setError(null);
    setBusy(true);
    const res = await fetch(`/api/lrs/${lrId}/allocations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(alloc),
    });
    const data = await res.json();
    setBusy(false);
    if (!res.ok) { setError(data.error ?? 'Could not allocate'); return; }
    setAlloc({ invoiceId: '', amount: '' });
    load();
  };

  const decide = async (allocationId: string, status: 'APPROVED' | 'REJECTED') => {
    const res = await fetch(`/api/lrs/allocations/${allocationId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    });
    const data = await res.json();
    if (!res.ok) { window.alert(data.error ?? 'Could not update'); return; }
    load();
  };

  const isAdmin = role === 'SUPER_ADMIN' || role === 'CLIENT_ADMIN';
  const q = search.trim().toLowerCase();
  const shown = rows.filter((r) => (!showOpenOnly || !r.fullyAllocated) && (!q || `${r.lrNumber} ${r.transporter}`.toLowerCase().includes(q)));

  return (
    <>
      <Header isAdmin={isAdmin} />
      <div className="container">
        <h1 style={{ fontSize: 22 }}>Lorry receipts (freight)</h1>

        <div className="card">
          <form onSubmit={createLr} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10 }}>
            <input placeholder="LR number" required value={form.lrNumber} onChange={(e) => setForm({ ...form, lrNumber: e.target.value })} />
            <input placeholder="LR date (optional)" value={form.lrDate} onChange={(e) => setForm({ ...form, lrDate: e.target.value })} />
            <input placeholder="Transport name" required value={form.transporterName} onChange={(e) => setForm({ ...form, transporterName: e.target.value })} />
            <input placeholder="LR amount (₹)" required inputMode="decimal" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
            <select value={form.paymentType} onChange={(e) => setForm({ ...form, paymentType: e.target.value })}>
              <option value="PAID">Paid (supplier paid freight)</option>
              <option value="TO_PAY">To pay (we pay freight)</option>
            </select>
            <input placeholder="Boxes received" inputMode="numeric" value={form.boxes} onChange={(e) => setForm({ ...form, boxes: e.target.value })} />
            <button className="btn btn-primary" type="submit" disabled={busy}>Add LR</button>
          </form>
          {error && <div style={{ color: 'var(--danger)', marginTop: 10, fontSize: 14 }}>{error}</div>}
        </div>

        <div className="card" style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <input placeholder="Search LR or transport" value={search} onChange={(e) => setSearch(e.target.value)} style={{ flex: 1, minWidth: 200 }} />
          <label style={{ fontSize: 14 }}>
            <input type="checkbox" checked={showOpenOnly} onChange={(e) => setShowOpenOnly(e.target.checked)} /> Open only
          </label>
        </div>

        <div className="card" style={{ padding: 0 }}>
          {shown.length === 0 ? (
            <div className="empty-state">No LRs to show.</div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>LR</th><th>Transport</th><th>Type</th><th>Boxes</th><th>LR amount</th><th>Allocated</th><th>Balance</th><th>Invoices</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => {
                  const rec = lrs.find((x) => x.lrNumber === r.lrNumber && x.transporterName === r.transporter);
                  const mine = rec ? allocations.filter((a) => a.lrId === rec.id) : [];
                  return (
                    <Fragment key={`${r.lrNumber}-${r.transporter}`}>
                      <tr className="clickable" onClick={() => setActive(active === rec?.id ? null : rec?.id ?? null)}>
                        <td>{r.lrNumber}</td>
                        <td>{r.transporter}</td>
                        <td>{r.status === 'PAID' ? 'Paid' : 'To pay'}</td>
                        <td>{r.boxes}</td>
                        <td>₹{r.lrAmount}</td>
                        <td>₹{r.allocated}</td>
                        <td><strong>₹{r.balance}</strong>{r.fullyAllocated ? ' ✓' : ''}</td>
                        <td>{r.invoices.length}</td>
                      </tr>
                      {rec && active === rec.id && (
                        <tr>
                          <td colSpan={8} style={{ background: '#f8fafc' }}>
                            <table>
                              <thead><tr><th>Invoice</th><th>Amount</th><th>Status</th><th>Entered by</th><th></th></tr></thead>
                              <tbody>
                                {mine.map((a) => {
                                  const inv = invoices.find((i) => i.id === a.invoiceId);
                                  return (
                                    <tr key={a.id}>
                                      <td>{inv?.invoiceNumber ?? a.invoiceId}</td>
                                      <td>₹{(a.amountPaise / 100).toFixed(2)}</td>
                                      <td>{a.status}{a.approvedBy ? ` (by ${a.approvedBy})` : ''}</td>
                                      <td>{a.enteredBy}</td>
                                      <td>
                                        {a.status === 'PENDING' && isAdmin && (
                                          <>
                                            <button className="btn btn-sm btn-secondary" onClick={() => decide(a.id, 'APPROVED')}>Approve</button>{' '}
                                            <button className="btn btn-sm btn-danger" onClick={() => decide(a.id, 'REJECTED')}>Reject</button>
                                          </>
                                        )}
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                            {!r.fullyAllocated && (
                              <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
                                <select value={alloc.invoiceId} onChange={(e) => setAlloc({ ...alloc, invoiceId: e.target.value })}>
                                  <option value="">Choose invoice</option>
                                  {invoices.map((i) => <option key={i.id} value={i.id}>{i.invoiceNumber}{i.totalAmount ? ` · ₹${i.totalAmount}` : ''}</option>)}
                                </select>
                                <input placeholder="Amount to allocate (₹)" inputMode="decimal" value={alloc.amount} onChange={(e) => setAlloc({ ...alloc, amount: e.target.value })} />
                                <button className="btn btn-sm" disabled={busy || !alloc.invoiceId || !alloc.amount} onClick={() => allocate(rec.id)}>Allocate</button>
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
      <Footer />
    </>
  );
}
