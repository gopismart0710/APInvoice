'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Script from 'next/script';

type PlanTier = 'STANDARD' | 'PREMIUM';

const PLANS: { tier: PlanTier; price: number; tagline: string; features: string[] }[] = [
  {
    tier: 'STANDARD',
    price: 1999,
    tagline: 'For single-store retailers getting started',
    features: ['Up to 200 invoices / month', 'Excel export', 'Item & Vendor master'],
  },
  {
    tier: 'PREMIUM',
    price: 4999,
    tagline: 'For larger operations needing more volume',
    features: ['Unlimited invoices', 'Excel export', 'Item & Vendor master', 'ERP integration (coming soon)'],
  },
];

declare global {
  interface Window {
    Razorpay: any;
  }
}

export default function SignupPage() {
  const router = useRouter();
  const [planTier, setPlanTier] = useState<PlanTier>('STANDARD');
  const [companyName, setCompanyName] = useState('');
  const [adminName, setAdminName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await fetch('/api/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyName, adminName, email, phone, password, planTier }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Signup failed');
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
        description: `${planTier} plan — monthly`,
        order_id: data.orderId,
        prefill: { name: data.companyName, email: data.email, contact: data.phone },
        theme: { color: '#0b2545' },
        handler: async function (response: any) {
          const verifyRes = await fetch('/api/signup/verify', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(response),
          });
          const verifyData = await verifyRes.json();
          if (!verifyRes.ok) {
            setError(verifyData.error || 'Payment verification failed. Contact support.');
            setLoading(false);
            return;
          }
          router.push('/');
        },
        modal: {
          ondismiss: function () {
            setLoading(false);
            setError('Payment was not completed. You can try again — your account is saved, just go to /billing after logging in.');
          },
        },
      });
      rzp.open();
    } catch (err) {
      console.error(err);
      setError('Something went wrong. Please try again.');
      setLoading(false);
    }
  }

  return (
    <>
      <Script src="https://checkout.razorpay.com/v1/checkout.js" strategy="afterInteractive" />
      <div style={{ maxWidth: 560, margin: '40px auto', padding: '0 20px', fontFamily: 'system-ui, sans-serif' }}>
        <h1 style={{ fontSize: 24, marginBottom: 4 }}>Start your TInvoice subscription</h1>
        <p style={{ color: '#555', marginBottom: 24 }}>AP invoice extraction for your store — pick a plan and pay to activate.</p>

        <div style={{ display: 'flex', gap: 12, marginBottom: 24 }}>
          {PLANS.map((p) => (
            <button
              key={p.tier}
              type="button"
              onClick={() => setPlanTier(p.tier)}
              style={{
                flex: 1,
                textAlign: 'left',
                padding: 16,
                borderRadius: 10,
                border: planTier === p.tier ? '2px solid #0b2545' : '1px solid #ddd',
                background: planTier === p.tier ? '#f2f6fb' : '#fff',
                cursor: 'pointer',
              }}
            >
              <div style={{ fontWeight: 700 }}>{p.tier}</div>
              <div style={{ fontSize: 22, fontWeight: 700, margin: '4px 0' }}>₹{p.price}<span style={{ fontSize: 13, fontWeight: 400 }}>/mo</span></div>
              <div style={{ fontSize: 12, color: '#666', marginBottom: 8 }}>{p.tagline}</div>
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, color: '#444' }}>
                {p.features.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'grid', gap: 12 }}>
          <input placeholder="Company / store name" value={companyName} onChange={(e) => setCompanyName(e.target.value)} required style={inputStyle} />
          <input placeholder="Your name" value={adminName} onChange={(e) => setAdminName(e.target.value)} required style={inputStyle} />
          <input type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} required style={inputStyle} />
          <input placeholder="Phone (optional)" value={phone} onChange={(e) => setPhone(e.target.value)} style={inputStyle} />
          <input type="password" placeholder="Choose a password" value={password} onChange={(e) => setPassword(e.target.value)} required style={inputStyle} />

          {error && <div style={{ color: '#b00020', fontSize: 13 }}>{error}</div>}

          <button type="submit" disabled={loading} style={{ padding: '12px 16px', borderRadius: 8, background: '#0b2545', color: '#fff', border: 'none', fontWeight: 600, cursor: 'pointer' }}>
            {loading ? 'Processing…' : `Pay ₹${PLANS.find((p) => p.tier === planTier)!.price} & activate`}
          </button>
        </form>

        <p style={{ fontSize: 12, color: '#777', marginTop: 16 }}>
          Already have an account? <a href="/login">Log in</a>
        </p>
      </div>
    </>
  );
}

const inputStyle: React.CSSProperties = {
  padding: '10px 12px',
  borderRadius: 8,
  border: '1px solid #ccc',
  fontSize: 14,
};
