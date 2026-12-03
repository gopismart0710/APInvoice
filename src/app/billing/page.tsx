'use client';

import { useEffect, useState } from 'react';
import Script from 'next/script';
import { Header, Footer } from '@/components/Chrome';
import { SupportWidget } from '@/components/SupportWidget';
import { PackTier, normalizeTier, planLabel } from '@/lib/plan-labels';

declare global {
  interface Window {
    Razorpay: any;
  }
}

// Annual = 10 months' price, for a 365-day period. Keep in step with ANNUAL_PAID_MONTHS in src/lib/razorpay.ts.
const ANNUAL_PAID_MONTHS = 10;
// Annual invoice quota = monthly quota x this. Keep in step with ANNUAL_INVOICE_MULTIPLIER in src/lib/razorpay.ts.
const ANNUAL_INVOICE_MULTIPLIER = 12;

type Billing = 'MONTHLY' | 'ANNUAL';

interface BillingInfo {
  client: {
    name: string;
    planTier: string;
    status: string;
    invoiceLimit: number | null;
    topUpInvoices?: number;
    currentPeriodEnd: string | null;
    currentPeriodStart?: string | null;
    overrideEndsAt?: string | null;
    trialEndsAt: string | null;
    graceEndsAt: string | null;
    subscriptionOverride?: boolean;
  };
  access: 'FULL' | 'GRACE' | 'LOCKED';
  price: number;
  planPrices: Record<PackTier, number>;
  planLimits: Record<PackTier, number>;
  packTiers: PackTier[];
  topUp: { size: number; priceWithGst: number; maxUnits: number };
  invoicesThisPeriod: number;
  payments: { id: string; amount: number; status: string; method?: string; createdAt: string; periodEnd: string | null }[];
}

function fmtDate(iso: string | null | undefined): string {
  return iso ? new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
}

// Payment reminder shows this many days before the period ends.
const REMINDER_DAYS = 15;

function daysLeft(iso: string | null | undefined): number {
  if (!iso) return 0;
  return Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / (24 * 60 * 60 * 1000)));
}

export default function BillingPage() {
  const [info, setInfo] = useState<BillingInfo | null>(null);
  const [me, setMe] = useState<{ name: string; email?: string; role?: string; clientId?: string | null; clientName?: string | null } | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [chosenPlan, setChosenPlan] = useState<PackTier | null>(null);
  const [billing, setBilling] = useState<Billing>('MONTHLY');
  const [topUpUnits, setTopUpUnits] = useState(1);

  useEffect(() => {
    fetch('/api/billing', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => {
        setInfo(d);
        // Bounced here automatically by the middleware, but the live database says the
        // account is fine (stale cookie, now refreshed by /api/billing) — go straight back.
        if (d?.access === 'FULL' && new URLSearchParams(window.location.search).get('locked') === '1') {
          window.location.replace('/');
        }
      })
      .catch(() => setError('Could not load billing info'));
    fetch('/api/auth/me', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d?.user && setMe(d.user))
      .catch(() => {});
  }, []);

  function priceFor(tier: PackTier): number {
    if (!info) return 0;
    return billing === 'ANNUAL' ? info.planPrices[tier] * ANNUAL_PAID_MONTHS : info.planPrices[tier];
  }

  async function pay(planTier?: PackTier, topUp?: { units: number }) {
    setError('');
    setLoading(true);
    try {
      const res = await fetch('/api/billing/create-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(topUp ? { kind: 'TOPUP', units: topUp.units } : { planTier, billing }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not start payment');
        setLoading(false);
        return;
      }
      if (!window.Razorpay) {
        setError('Payment widget failed to load. Please refresh and try again.');
        setLoading(false);
        return;
      }
      const rzp = new window.Razorpay({
        key: data.keyId,
        amount: data.amount,
        currency: data.currency,
        name: 'APInvoice',
        description: topUp ? 'Invoice top-up' : billing === 'ANNUAL' ? 'Annual subscription' : 'Subscription payment',
        order_id: data.orderId,
        prefill: { name: data.companyName, email: data.email, contact: data.phone },
        theme: { color: '#0b2545' },
        handler: async function (response: any) {
          const verifyRes = await fetch('/api/billing/verify', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(response),
          });
          if (verifyRes.ok) {
            window.location.href = topUp ? '/billing' : '/';
          } else {
            const d = await verifyRes.json();
            setError(d.error || 'Payment verification failed. Contact support.');
            setLoading(false);
          }
        },
        modal: { ondismiss: () => setLoading(false) },
      });
      rzp.open();
    } catch {
      setError('Something went wrong. Please try again.');
      setLoading(false);
    }
  }

  const currentTier: PackTier = normalizeTier(info?.client.planTier);
  const selectedTier: PackTier = chosenPlan ?? currentTier;
  const periodWord = billing === 'ANNUAL' ? '/year incl. GST' : '/month incl. GST';

  const billingToggle = (
    <div style={{ display: 'flex', gap: 0, marginBottom: 12, border: '1px solid #ccc', borderRadius: 8, overflow: 'hidden', width: 'fit-content' }}>
      {(['MONTHLY', 'ANNUAL'] as Billing[]).map((b) => (
        <button
          key={b}
          type="button"
          onClick={() => setBilling(b)}
          style={{
            padding: '6px 12px',
            fontSize: 12,
            border: 'none',
            background: billing === b ? '#0b2545' : '#fff',
            color: billing === b ? '#fff' : '#333',
            fontWeight: 600,
            cursor: 'pointer',
          }}
        >
          {b === 'MONTHLY' ? 'Monthly' : 'Annual — pay for only 10 months'}
        </button>
      ))}
    </div>
  );

  return (
    <>
      <SupportWidget
        role={me?.role}
        clientId={me?.clientId}
        clientName={me?.clientName}
        userName={me?.name}
        userEmail={me?.email}
      />
      <Header userName={me?.name ?? 'Account'} />
      <Script src="https://checkout.razorpay.com/v1/checkout.js" strategy="afterInteractive" />
      <div style={{ maxWidth: 480, margin: '40px auto', padding: '0 20px', fontFamily: 'system-ui, sans-serif' }}>
        <h1 style={{ fontSize: 22 }}>Billing</h1>
        {info && info.access !== 'LOCKED' && (
          <p style={{ marginTop: -8, marginBottom: 16 }}>
            <a href="/" style={{ fontSize: 13 }}>&larr; Back to dashboard</a>
          </p>
        )}
        {!info && !error && <p>Loading…</p>}
        {error && <p style={{ color: '#b00020' }}>{error}</p>}
        {info && (
          <div style={{ display: 'grid', gap: 10, marginTop: 16 }}>
            <Row label="Company" value={info.client.name} />
            <Row label="Plan" value={planLabel(info.client.planTier)} />
            <Row label="Status" value={info.client.status.replace('_', ' ')} />
            <Row label="Invoices used this period" value={info.client.invoiceLimit ? `${info.invoicesThisPeriod} / ${info.client.invoiceLimit + (info.client.topUpInvoices ?? 0)}${info.client.topUpInvoices ? ` (incl. ${info.client.topUpInvoices} top-up)` : ''}` : `${info.invoicesThisPeriod} (unlimited)`} />
            {info.client.status === 'ACTIVE' && (
              <>
                <Row label="Subscription start" value={fmtDate(info.client.currentPeriodStart)} />
                <Row label="Subscription end" value={fmtDate(info.client.subscriptionOverride && info.client.overrideEndsAt ? info.client.overrideEndsAt : info.client.currentPeriodEnd)} />
                <Row label="Price" value={`₹${info.planPrices[normalizeTier(info.client.planTier)].toLocaleString('en-IN')} / month (incl. 18% GST)`} />
              </>
            )}

            {info.client.subscriptionOverride && (
              <div style={{ marginTop: 10, padding: 14, background: '#eaf7ee', borderRadius: 8, border: '1px solid #b7e1c1' }}>
                <p style={{ margin: 0, fontSize: 13 }}>
                  Your account has <strong>complimentary full access</strong> set by Trustline
                  {info.client.overrideEndsAt ? <> until <strong>{fmtDate(info.client.overrideEndsAt)}</strong>. No payment is needed until then.</> : '. No payment is needed.'}
                </p>
              </div>
            )}

            {info.client.status === 'ACTIVE' && (() => {
              // No reminder during complimentary access; only paid periods get one.
              if (info.client.subscriptionOverride) return null;
              const end = info.client.currentPeriodEnd;
              if (!end) return null;
              if (info.access === 'GRACE') {
                return (
                  <div style={{ marginTop: 10, padding: 14, background: '#fdeaea', borderRadius: 8, border: '1px solid #f0bcbc' }}>
                    <p style={{ margin: 0, fontSize: 13 }}>
                      Your plan ended on <strong>{fmtDate(end)}</strong>. The account is <strong>read-only</strong> — you can view and export
                      existing invoices, but new uploads are paused until you renew below.
                    </p>
                  </div>
                );
              }
              const left = daysLeft(end);
              if (left > REMINDER_DAYS) return null;
              return (
                <div style={{ marginTop: 10, padding: 14, background: '#fff6e5', borderRadius: 8, border: '1px solid #f1d59b' }}>
                  <p style={{ margin: 0, fontSize: 13 }}>
                    {info.client.subscriptionOverride ? 'Complimentary access ends' : 'Your plan ends'} on <strong>{fmtDate(end)}</strong>{' '}
                    ({left} day{left === 1 ? '' : 's'} left). After that the account becomes read-only until payment is made.
                  </p>
                </div>
              );
            })()}

            {!info.client.subscriptionOverride && info.client.status === 'TRIAL' && (
              <div style={{ marginTop: 10, padding: 14, background: '#eef5ff', borderRadius: 8, border: '1px solid #bcd6f5' }}>
                <p style={{ margin: 0, fontSize: 13 }}>
                  You're on a free trial — <strong>{daysLeft(info.client.trialEndsAt)} day{daysLeft(info.client.trialEndsAt) === 1 ? '' : 's'} left</strong>, full access.
                  Subscribe anytime below to keep uploading after it ends.
                </p>
              </div>
            )}

            {info.client.status === 'GRACE_PERIOD' && (
              <div style={{ marginTop: 10, padding: 14, background: '#fff6e5', borderRadius: 8, border: '1px solid #f1d59b' }}>
                <p style={{ margin: 0, fontSize: 13 }}>
                  Your trial has ended. You can still view and export existing invoices for{' '}
                  <strong>{daysLeft(info.client.graceEndsAt)} more day{daysLeft(info.client.graceEndsAt) === 1 ? '' : 's'}</strong>, but new uploads are
                  paused until you subscribe.
                </p>
              </div>
            )}

            {info.client.status === 'PENDING_PAYMENT' && (
              <div style={{ marginTop: 10, padding: 14, background: '#fdeaea', borderRadius: 8, border: '1px solid #f0bcbc' }}>
                <p style={{ margin: 0, fontSize: 13 }}>Your trial and grace period have ended. Subscribe to a plan to regain access.</p>
              </div>
            )}

            {info.client.status === 'SUSPENDED' && (
              <div style={{ marginTop: 10, padding: 14, background: '#fdeaea', borderRadius: 8, border: '1px solid #f0bcbc' }}>
                <p style={{ margin: 0, fontSize: 13 }}>Your subscription has lapsed. Renew to regain access.</p>
              </div>
            )}

            {!info.client.subscriptionOverride && info.client.status !== 'ACTIVE' && (
              <div style={{ marginTop: 10, padding: 14, background: '#fff', borderRadius: 8, border: '1px solid #ddd' }}>
                <p style={{ margin: '0 0 10px', fontSize: 13, fontWeight: 600 }}>Choose a plan to subscribe</p>
                {billingToggle}
                {billing === 'ANNUAL' && (
                  <p style={{ margin: '0 0 10px', fontSize: 12, color: '#1a7f37' }}>
                    Pay for 10 months, get 12 months — you save ₹{(info.planPrices[selectedTier] * 2).toLocaleString('en-IN')} (incl. GST).
                  </p>
                )}
                <div style={{ display: 'flex', gap: 10, marginBottom: 12 }}>
                  {info.packTiers.map((tier) => (
                    <button
                      key={tier}
                      type="button"
                      onClick={() => setChosenPlan(tier)}
                      style={{
                        flex: 1,
                        textAlign: 'left',
                        padding: 10,
                        borderRadius: 8,
                        border: selectedTier === tier ? '2px solid #0b2545' : '1px solid #ddd',
                        background: selectedTier === tier ? '#f2f6fb' : '#fff',
                        cursor: 'pointer',
                      }}
                    >
                      <div style={{ fontWeight: 700, fontSize: 13 }}>
                        {billing === 'ANNUAL' ? info.planLimits[tier] * ANNUAL_INVOICE_MULTIPLIER : info.planLimits[tier]} invoices{billing === 'ANNUAL' ? ' / year' : ''}
                      </div>
                      <div style={{ fontSize: 15, fontWeight: 700 }}>₹{priceFor(tier)}<span style={{ fontSize: 11, fontWeight: 400 }}>{periodWord}</span></div>
                    </button>
                  ))}
                </div>
                <button
                  onClick={() => pay(selectedTier)}
                  disabled={loading}
                  style={{ padding: '10px 16px', borderRadius: 8, background: '#0b2545', color: '#fff', border: 'none', fontWeight: 600, cursor: 'pointer' }}
                >
                  {loading ? 'Processing…' : `Pay ₹${priceFor(selectedTier)} & subscribe`}
                </button>
              </div>
            )}

            {info.client.status === 'ACTIVE' && (
              <div style={{ marginTop: 10, padding: 14, background: '#fff', borderRadius: 8, border: '1px solid #ddd' }}>
                <p style={{ margin: '0 0 10px', fontSize: 13, fontWeight: 600 }}>{info.client.subscriptionOverride ? 'Subscribe' : 'Renew or change plan'}</p>
                {billingToggle}
                {billing === 'ANNUAL' && (
                  <p style={{ margin: '0 0 10px', fontSize: 12, color: '#1a7f37' }}>
                    Pay for 10 months, get 12 months — you save ₹{(info.planPrices[selectedTier] * 2).toLocaleString('en-IN')} (incl. GST).
                  </p>
                )}
                <div style={{ display: 'flex', gap: 10, marginBottom: 12 }}>
                  {info.packTiers.map((tier) => {
                    const sel = selectedTier === tier;
                    return (
                      <button
                        key={tier}
                        type="button"
                        onClick={() => setChosenPlan(tier)}
                        style={{ flex: 1, textAlign: 'left', padding: 10, borderRadius: 8, border: sel ? '2px solid #0b2545' : '1px solid #ddd', background: sel ? '#f2f6fb' : '#fff', cursor: 'pointer' }}
                      >
                        <div style={{ fontWeight: 700, fontSize: 13 }}>{info.planLimits[tier]} invoices{tier === currentTier ? ' (current)' : ''}</div>
                        <div style={{ fontSize: 15, fontWeight: 700 }}>₹{priceFor(tier)}<span style={{ fontSize: 11, fontWeight: 400 }}>{periodWord}</span></div>
                      </button>
                    );
                  })}
                </div>
                <button
                  onClick={() => pay(selectedTier)}
                  disabled={loading}
                  style={{ padding: '10px 16px', borderRadius: 8, background: '#0b2545', color: '#fff', border: 'none', fontWeight: 600, cursor: 'pointer' }}
                >
                  {loading
                    ? 'Processing…'
                    : info.client.subscriptionOverride
                      ? `Pay ₹${priceFor(selectedTier).toLocaleString('en-IN')} & subscribe`
                      : selectedTier === currentTier
                      ? `Renew — pay ₹${priceFor(selectedTier).toLocaleString('en-IN')}`
                      : `Switch to ${info.planLimits[selectedTier]}-invoice pack — pay ₹${priceFor(selectedTier)}`}
                </button>
                <p style={{ margin: '8px 0 0', fontSize: 11, color: '#666' }}>
                  {billing === 'ANNUAL' ? 'Annual = 365 days, 12 months of invoices. ' : 'Monthly = 30 days. '}
                  Paying before your current period ends is fine — the new period starts the day after it ends, so you don't lose any days
                  {info.client.subscriptionOverride ? ' of complimentary access' : ''}. Unused invoices and top-ups do not carry over.
                </p>
              </div>
            )}

            {!info.client.subscriptionOverride && info.client.status === 'ACTIVE' && info.client.invoiceLimit != null && (
              <div style={{ marginTop: 10, padding: 14, background: '#fff', borderRadius: 8, border: '1px solid #ddd' }}>
                <p style={{ margin: '0 0 6px', fontSize: 13, fontWeight: 600 }}>Need more invoices this month?</p>
                <p style={{ margin: '0 0 10px', fontSize: 12, color: '#555' }}>
                  Add {info.topUp.size} invoices for ₹{info.topUp.priceWithGst} (incl. GST). Top-up invoices are valid until your current period ends.
                </p>
                <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                  <select value={topUpUnits} onChange={(e) => setTopUpUnits(Number(e.target.value))} style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #ccc' }}>
                    {Array.from({ length: info.topUp.maxUnits }, (_, i) => i + 1).map((n) => (
                      <option key={n} value={n}>+{n * info.topUp.size} invoices</option>
                    ))}
                  </select>
                  <button
                    onClick={() => pay(undefined, { units: topUpUnits })}
                    disabled={loading}
                    style={{ padding: '10px 16px', borderRadius: 8, background: '#0b2545', color: '#fff', border: 'none', fontWeight: 600, cursor: 'pointer' }}
                  >
                    {loading ? 'Processing…' : `Buy top-up — pay ₹${info.topUp.priceWithGst * topUpUnits}`}
                  </button>
                </div>
              </div>
            )}

            {info.payments.length > 0 && (
              <div style={{ marginTop: 20 }}>
                <h3 style={{ fontSize: 14, marginBottom: 8 }}>Payment history</h3>
                <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
                  <tbody>
                    {info.payments.map((p) => (
                      <tr key={p.id} style={{ borderBottom: '1px solid #eee' }}>
                        <td style={{ padding: '4px 0' }}>{new Date(p.createdAt).toLocaleDateString()}</td>
                        <td>₹{(p.amount / 100).toFixed(0)}</td>
                        <td>{p.status}</td>
                        <td style={{ color: '#888' }}>{p.method === 'BANK_TRANSFER' ? 'Bank transfer' : 'Razorpay'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
      <Footer />
    </>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14 }}>
      <span style={{ color: '#666' }}>{label}</span>
      <span style={{ fontWeight: 600 }}>{value}</span>
    </div>
  );
}
