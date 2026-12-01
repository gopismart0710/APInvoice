'use client';

import { Fragment, useEffect, useRef, useState } from 'react';
import AllocationWizard from './AllocationWizard';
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

const EMPTY = { lrNumber: '', lrDate: '', transporterName: '', amount: '', paymentType: '', boxes: '', transporterCode: '' };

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
  const [wizardLr, setWizardLr] = useState<{ id: string; lrNumber: string; transporter: string; balance: string } | null>(null);
  const [reading, setReading] = useState(false);
  const [readNote, setReadNote] = useState<string | null>(null);
  const [matchNote, setMatchNote] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<{ vendorCode: string; vendorName: string }[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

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


  const readFile = async (file: File) => {
    setError(null);
    setReadNote(null);
    setMatchNote(null);
    setReading(true);
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
        r.onerror = reject;
        r.readAsDataURL(file);
      });
      const res = await fetch('/api/lrs/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ base64, mimeType: file.type }),
      });
      const data = await res.json();
      if (!res.ok) { setError(data.error ?? 'Could not read this LR'); return; }
      const f = data.fields;
      setForm({
        lrNumber: f.lrNumber,
        lrDate: f.lrDate,
        transporterName: f.transporterName,
        amount: f.amount,
        paymentType: f.paymentType === 'TO_PAY' || f.paymentType === 'PAID' ? f.paymentType : '',
        boxes: f.boxes,
        transporterCode: f.transporterCode ?? '',
      });
      setCandidates(data.candidates ?? []);
      setReadNote(f.confidenceNote || null);
      if (f.paymentType === 'UNKNOWN') setReadNote((n) => (n ? n + ' ' : '') + 'Payment type was not clear: choose Paid or To pay below.');
      if (data.transporterMatch === 'NOT_FOUND') setMatchNote('This transporter was not found in the ERP vendor master. Check the name before saving.');
      if (data.transporterMatch === 'AMBIGUOUS') setMatchNote('This name matches more than one ERP vendor. Choose the right one below.');
      if (data.transporterMatch === 'MATCHED') setMatchNote(`Matched to ERP vendor code ${f.transporterCode}.`);
      if (data.transporterMatch === 'NO_ERP') setMatchNote('ERP is not connected for this client, so the transporter code could not be checked.');
      if (data.transporterMatch === 'ERP_ERROR') setMatchNote('Could not reach the ERP vendor master just now. Try again, or save without a code and check later.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read this LR');
    } finally {
      setReading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const createLr = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (form.paymentType !== 'PAID' && form.paymentType !== 'TO_PAY') {
      setError('Choose Paid or To pay before saving.');
      return;
    }
    if (candidates.length > 1 && !form.transporterCode) {
      setError('This transporter matches more than one ERP vendor. Choose the right one first.');
      return;
    }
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
        <p style={{ marginTop: 0, marginBottom: 8 }}><a href="/" style={{ fontSize: 14 }}>&larr; Back to invoices</a></p>
        <h1 style={{ fontSize: 22 }}>Lorry receipts (freight)</h1>

        <div className="card">
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
            <button type="button" className="btn btn-outline btn-sm" disabled={reading} onClick={() => fileRef.current?.click()}>
              {reading ? 'Reading LR…' : 'Upload LR photo or PDF to fill the form'}
            </button>
            <input ref={fileRef} type="file" accept="image/*,application/pdf" style={{ display: 'none' }} onChange={(e) => { const f = e.target.files?.[0]; if (f) readFile(f); }} />
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>Check every field before saving.</span>
          </div>
          {readNote && <div style={{ fontSize: 13, background: '#fff6e5', border: '1px solid #f1d59b', borderRadius: 6, padding: 8, marginBottom: 8 }}>{readNote}</div>}
          {candidates.length > 1 && (
            <div style={{ fontSize: 13, marginBottom: 8 }}>
              <label>Choose ERP vendor: </label>
              <select value={form.transporterCode} onChange={(e) => setForm({ ...form, transporterCode: e.target.value })}>
                <option value="">Choose one</option>
                {candidates.map((c) => <option key={c.vendorCode} value={c.vendorCode}>{c.vendorCode} · {c.vendorName}</option>)}
              </select>
            </div>
          )}
          {matchNote && <div style={{ fontSize: 13, background: '#eef5ff', border: '1px solid #bcd6f5', borderRadius: 6, padding: 8, marginBottom: 8 }}>{matchNote}</div>}
          <form onSubmit={createLr} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10 }}>
            <input placeholder="LR number" required value={form.lrNumber} onChange={(e) => setForm({ ...form, lrNumber: e.target.value })} />
            <input placeholder="LR date (optional)" value={form.lrDate} onChange={(e) => setForm({ ...form, lrDate: e.target.value })} />
            <input placeholder="Transport name" required value={form.transporterName} onChange={(e) => setForm({ ...form, transporterName: e.target.value })} />
            <input placeholder="LR amount (₹)" required inputMode="decimal" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
            <select required value={form.paymentType} onChange={(e) => setForm({ ...form, paymentType: e.target.value })}>
              <option value="">Choose Paid or To pay</option>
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
                              <div style={{ marginTop: 10 }}>
                                <button className="btn btn-sm btn-primary" onClick={() => setWizardLr({ id: rec.id, lrNumber: r.lrNumber, transporter: r.transporter, balance: r.balance })}>
                                  Allocate freight (wizard)
                                </button>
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
      {wizardLr && (
        <AllocationWizard
          lr={wizardLr}
          invoices={invoices}
          onClose={() => setWizardLr(null)}
          onDone={() => { setWizardLr(null); load(); }}
        />
      )}
    </>
  );
}
