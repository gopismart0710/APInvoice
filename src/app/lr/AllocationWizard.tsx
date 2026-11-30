'use client';

import { useMemo, useState } from 'react';

export interface WizardLr {
  id: string;
  lrNumber: string;
  transporter: string;
  balance: string; // rupees, e.g. "1000.00"
}

export interface WizardInvoice {
  id: string;
  invoiceNumber: string;
  totalAmount: string | null;
}

const toPaise = (s: string): number | null => {
  const c = String(s ?? '').replace(/[,₹\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(c)) return null;
  const [r, p = ''] = c.split('.');
  return Number(r) * 100 + Number(p.padEnd(2, '0'));
};
const inr = (paise: number) => `₹${(paise / 100).toFixed(2)}`;

/**
 * Four-step wizard to split an LR's freight across invoices:
 * 1. Confirm the LR  2. Pick invoices  3. Enter amounts  4. Review and send for approval.
 * Amounts are typed by staff; the wizard only checks the totals.
 */
export default function AllocationWizard({
  lr,
  invoices,
  onClose,
  onDone,
}: {
  lr: WizardLr;
  invoices: WizardInvoice[];
  onClose: () => void;
  onDone: () => void;
}) {
  const [step, setStep] = useState(1);
  const [picked, setPicked] = useState<string[]>([]);
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<string[]>([]);

  const balancePaise = toPaise(lr.balance) ?? 0;
  const chosen = invoices.filter((i) => picked.includes(i.id));

  const parsed = useMemo(() => chosen.map((i) => ({ inv: i, paise: toPaise(amounts[i.id] ?? '') })), [chosen, amounts]);
  const totalPaise = parsed.reduce((s, x) => s + (x.paise ?? 0), 0);
  const remaining = balancePaise - totalPaise;

  const togglePick = (id: string) =>
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  const next = () => {
    setError(null);
    if (step === 2 && picked.length === 0) return setError('Pick at least one invoice.');
    if (step === 3) {
      if (parsed.some((x) => x.paise === null || (x.paise ?? 0) <= 0)) return setError('Enter a valid amount for every invoice (more than zero).');
      if (remaining < 0) return setError(`The amounts add up to ${inr(totalPaise)}, more than the LR balance ${inr(balancePaise)}.`);
    }
    setStep((s) => Math.min(4, s + 1));
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    const done: string[] = [];
    for (const x of parsed) {
      const res = await fetch(`/api/lrs/${lr.id}/allocations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ invoiceId: x.inv.id, amount: amounts[x.inv.id] }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBusy(false);
        setResults(done);
        setError(`${x.inv.invoiceNumber}: ${data.error ?? 'could not save'}. The lines above were saved; fix this one and try again.`);
        return;
      }
      done.push(x.inv.invoiceNumber);
    }
    setBusy(false);
    setResults(done);
    setStep(5);
  };

  return (
    <div className="detail-overlay" onClick={onClose}>
      <div className="detail-panel" style={{ maxWidth: 640 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h2 style={{ margin: 0, fontSize: 18 }}>Allocate freight — {lr.lrNumber}</h2>
          <button className="btn btn-outline btn-sm" onClick={onClose}>Close</button>
        </div>
        <div style={{ fontSize: 12, color: 'var(--text-muted)', margin: '6px 0 14px' }}>
          Step {Math.min(step, 4)} of 4 {step === 5 ? '· Saved' : ''}
        </div>

        {step === 1 && (
          <div>
            <p style={{ fontSize: 14 }}>
              Transport: <strong>{lr.transporter}</strong><br />
              LR balance to allocate: <strong>{inr(balancePaise)}</strong>
            </p>
            <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>
              The LR stays in the list until its full amount is allocated.
            </p>
          </div>
        )}

        {step === 2 && (
          <div>
            <p style={{ fontSize: 14 }}>Pick the invoices this freight covers.</p>
            {invoices.length === 0 ? (
              <div className="empty-state">No invoices yet. Upload an invoice first.</div>
            ) : (
              <div style={{ maxHeight: 300, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 6 }}>
                {invoices.map((i) => (
                  <label key={i.id} style={{ display: 'flex', gap: 8, padding: 8, borderBottom: '1px solid #f2f2f2', cursor: 'pointer' }}>
                    <input type="checkbox" checked={picked.includes(i.id)} onChange={() => togglePick(i.id)} />
                    <span>{i.invoiceNumber}{i.totalAmount ? ` · invoice total ₹${i.totalAmount}` : ''}</span>
                  </label>
                ))}
              </div>
            )}
          </div>
        )}

        {step === 3 && (
          <div>
            <p style={{ fontSize: 14 }}>Enter the freight amount for each invoice. Type the amount directly.</p>
            <table>
              <thead><tr><th>Invoice</th><th>Amount (₹)</th></tr></thead>
              <tbody>
                {chosen.map((i) => (
                  <tr key={i.id}>
                    <td>{i.invoiceNumber}</td>
                    <td>
                      <input
                        inputMode="decimal"
                        placeholder="0.00"
                        value={amounts[i.id] ?? ''}
                        onChange={(e) => setAmounts({ ...amounts, [i.id]: e.target.value })}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div style={{ marginTop: 12, fontSize: 14 }}>
              LR balance: <strong>{inr(balancePaise)}</strong> · Entered: <strong>{inr(totalPaise)}</strong> ·{' '}
              <strong style={{ color: remaining < 0 ? 'var(--danger)' : undefined }}>Left after this: {inr(remaining)}</strong>
            </div>
          </div>
        )}

        {step === 4 && (
          <div>
            <p style={{ fontSize: 14 }}>Check the split, then send it for approval.</p>
            <table>
              <thead><tr><th>Invoice</th><th>Amount</th></tr></thead>
              <tbody>
                {parsed.map((x) => (
                  <tr key={x.inv.id}><td>{x.inv.invoiceNumber}</td><td>{x.paise !== null ? inr(x.paise) : '—'}</td></tr>
                ))}
              </tbody>
            </table>
            <p style={{ fontSize: 13, marginTop: 10 }}>
              Total allocated: <strong>{inr(totalPaise)}</strong> · Left on the LR: <strong>{inr(remaining)}</strong>
            </p>
            <p style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              Allocations are pending until an admin approves them. Nothing goes to the ERP before that.
            </p>
          </div>
        )}

        {step === 5 && (
          <div>
            <p style={{ fontSize: 14 }}>
              Saved {results.length} allocation{results.length === 1 ? '' : 's'} as pending: {results.join(', ')}.
            </p>
          </div>
        )}

        {error && <div style={{ color: 'var(--danger)', marginTop: 12, fontSize: 14 }}>{error}</div>}

        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 18, gap: 8 }}>
          <button className="btn btn-outline" disabled={step === 1 || step === 5 || busy} onClick={() => { setError(null); setStep((s) => s - 1); }}>
            Back
          </button>
          {step < 4 && <button className="btn btn-primary" onClick={next}>Next</button>}
          {step === 4 && <button className="btn btn-primary" disabled={busy} onClick={submit}>{busy ? 'Saving…' : 'Send for approval'}</button>}
          {step === 5 && <button className="btn btn-primary" onClick={onDone}>Done</button>}
        </div>
      </div>
    </div>
  );
}
