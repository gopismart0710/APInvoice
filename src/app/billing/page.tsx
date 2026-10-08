'use client';

import { useEffect, useState } from 'react';
import Script from 'next/script';
import { Header, Footer } from '@/components/Chrome';
import { SupportWidget } from '@/components/SupportWidget';

declare global {
  interface Window {
    Razorpay: any;
  }
}

interface BillingInfo {
  client: {
    name: string;
    planTier: 'STANDARD' | 'PREMIUM';
    status: string;
    invoiceLimit: number | null;
    currentPeriodEnd: string | null;
    trialEndsAt: string | null;
    graceEndsAt: string | null;
    subscriptionOverride?: boolean;
  };
  access: 'FULL' | 'GRACE' | 'LOCKED';
  price: number;
  planPrices: Record<'STANDARD' | 'PREMIUM', number>;
  invoicesThisPeriod: number;
  payments: { id: string; amount: number; status: string; method?: string; createdAt: string; periodEnd: string | null }[];
}

function daysLeft(iso: string | null): number {
  if (!iso) return 0;
  return Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / (24 * 60 * 60 * 1000)));
}

export default function BillingPage() {
  const [info, setInfo] = useState<BillingInfo | null>(null);
  const [me, setMe] = useState<{ name: string; email?: string; role?: string; clientId?: string | null; clientName?: string | null } | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [chosenPlan, setChosenPlan] = useState<'STANDARD' | 'PREMIUM' | null>(null);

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

  async function pay(planTier?: 'STANDARD' | 'PREMIUM') {
    setError('');
    setLoading(true);
    try {
      const res = await fetch('/api/billing/create-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ planTier }),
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
        name: 'TInvoice',
        description: 'Subscription payment',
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
            window.location.href = '/';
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
            <Row label="Plan" value={info.client.planTier} />
            <Row label="Status" value={info.client.status.replace('_', ' ')} />
            <Row label="Invoices used this period" value={`${info.invoicesThisPeriod}${info.client.invoiceLimit ? ` / ${info.client.invoiceLimit}` : ' (unlimited)'}`} />
            {info.client.status === 'ACTIVE' && (
              <Row label="Renews / expires" value={info.client.currentPeriodEnd ? new Date(info.client.currentPeriodEnd).toLocaleDateString() : '—'} />
            )}

            {info.client.subscriptionOverride && (
              <div style={{ marginTop: 10, padding: 14, background: '#eaf7ee', borderRadius: 8, border: '1px solid #b7e1c1' }}>
                <p style={{ margin: 0, fontSize: 13 }}>
                  Your account has <strong>complimentary full access</strong> set by Trustline. No payment is needed.
                </p>
              </div>
            )}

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
                <div style={{ display: 'flex', gap: 10, marginBottom: 12 }}>
                  {(['STANDARD', 'PREMIUM'] as const).map((tier) => (
                    <button
                      key={tier}
                      type="button"
                      onClick={() => setChosenPlan(tier)}
                      style={{
                        flex: 1,
                        textAlign: 'left',
                        padding: 10,
                        borderRadius: 8,
                        border: (chosenPlan ?? info.client.planTier) === tier ? '2px solid #0b2545' : '1px solid #ddd',
                        background: (chosenPlan ?? info.client.planTier) === tier ? '#f2f6fb' : '#fff',
                        cursor: 'pointer',
                      }}
                    >
                      <div style={{ fontWeight: 700, fontSize: 13 }}>{tier}</div>
                      <div style={{ fontSize: 15, fontWeight: 700 }}>₹{info.planPrices[tier]}<span style={{ fontSize: 11, fontWeight: 400 }}>/mo</span></div>
                    </button>
                  ))}
                </div>
                <button
                  onClick={() => pay(chosenPlan ?? info.client.planTier)}
                  disabled={loading}
                  style={{ padding: '10px 16px', borderRadius: 8, background: '#0b2545', color: '#fff', border: 'none', fontWeight: 600, cursor: 'pointer' }}
                >
                  {loading ? 'Processing…' : `Pay ₹${info.planPrices[chosenPlan ?? info.client.planTier]} & subscribe`}
                </button>
              </div>
            )}

            {!info.client.subscriptionOverride && info.client.status === 'ACTIVE' && (
              <div style={{ marginTop: 10, padding: 14, background: '#fff', borderRadius: 8, border: '1px solid #ddd' }}>
                <p style={{ margin: '0 0 10px', fontSize: 13, fontWeight: 600 }}>Renew or change plan</p>
                <div style={{ display: 'flex', gap: 10, marginBottom: 12 }}>
                  {(['STANDARD', 'PREMIUM'] as const).map((tier) => {
                    const sel = (chosenPlan ?? info.client.planTier) === tier;
                    return (
                      <button
                        key={tier}
                        type="button"
                        onClick={() => setChosenPlan(tier)}
                        style={{ flex: 1, textAlign: 'left', padding: 10, borderRadius: 8, border: sel ? '2px solid #0b2545' : '1px solid #ddd', background: sel ? '#f2f6fb' : '#fff', cursor: 'pointer' }}
                      >
                        <div style={{ fontWeight: 700, fontSize: 13 }}>{tier}{tier === info.client.planTier ? ' (current)' : ''}</div>
                        <div style={{ fontSize: 15, fontWeight: 700 }}>₹{info.planPrices[tier]}<span style={{ fontSize: 11, fontWeight: 400 }}>/mo</span></div>
                      </button>
                    );
                  })}
                </div>
                <button
                  onClick={() => pay(chosenPlan ?? info.client.planTier)}
                  disabled={loading}
                  style={{ padding: '10px 16px', borderRadius: 8, background: '#0b2545', color: '#fff', border: 'none', fontWeight: 600, cursor: 'pointer' }}
                >
                  {loading
                    ? 'Processing…'
                    : (chosenPlan ?? info.client.planTier) === info.client.planTier
                      ? `Renew early — pay ₹${info.planPrices[chosenPlan ?? info.client.planTier]}`
                      : `Switch to ${chosenPlan} — pay ₹${info.planPrices[chosenPlan ?? info.client.planTier]}`}
                </button>
                <p style={{ margin: '8px 0 0', fontSize: 11, color: '#666' }}>
                  Each payment starts a fresh 30-day period from today, on the plan you pick.
                </p>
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
