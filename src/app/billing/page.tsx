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
  client: { name: string; planTier: string; status: string; invoiceLimit: number | null; currentPeriodEnd: string | null };
  price: number;
  invoicesThisPeriod: number;
  payments: { id: string; amount: number; status: string; createdAt: string; periodEnd: string | null }[];
}

export default function BillingPage() {
  const [info, setInfo] = useState<BillingInfo | null>(null);
  const [me, setMe] = useState<{ name: string; email?: string; role?: string; clientId?: string | null; clientName?: string | null } | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    fetch('/api/billing', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => setInfo(d))
      .catch(() => setError('Could not load billing info'));
    fetch('/api/auth/me', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d?.user && setMe(d.user))
      .catch(() => {});
  }, []);

  async function pay() {
    setError('');
    setLoading(true);
    try {
      const res = await fetch('/api/billing/create-order', { method: 'POST' });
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
        {info?.client.status === 'ACTIVE' && (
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
            <Row label="Renews / expires" value={info.client.currentPeriodEnd ? new Date(info.client.currentPeriodEnd).toLocaleDateString() : '—'} />

            {info.client.status !== 'ACTIVE' && (
              <div style={{ marginTop: 10, padding: 14, background: '#fff6e5', borderRadius: 8, border: '1px solid #f1d59b' }}>
                <p style={{ margin: '0 0 10px', fontSize: 13 }}>
                  {info.client.status === 'PENDING_PAYMENT'
                    ? 'Your account is created but not yet active. Complete payment to start using TInvoice.'
                    : 'Your subscription has lapsed. Renew to regain access.'}
                </p>
                <button onClick={pay} disabled={loading} style={{ padding: '10px 16px', borderRadius: 8, background: '#0b2545', color: '#fff', border: 'none', fontWeight: 600, cursor: 'pointer' }}>
                  {loading ? 'Processing…' : `Pay ₹${info.price} now`}
                </button>
              </div>
            )}

            {info.client.status === 'ACTIVE' && (
              <button onClick={pay} disabled={loading} style={{ marginTop: 10, padding: '10px 16px', borderRadius: 8, background: '#fff', color: '#0b2545', border: '1px solid #0b2545', fontWeight: 600, cursor: 'pointer' }}>
                {loading ? 'Processing…' : `Renew early — pay ₹${info.price}`}
              </button>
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
