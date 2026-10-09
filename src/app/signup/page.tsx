'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

type PlanTier = 'PACK_200' | 'PACK_500' | 'PACK_1000';

// GST-inclusive — must match PLAN_PRICES_WITH_GST in src/lib/razorpay.ts (799/1299/1499
// base + 18% GST, rounded), since this is what they'll actually be charged once they subscribe.
const PLANS: { tier: PlanTier; price: number; label: string; tagline: string; features: string[] }[] = [
  {
    tier: 'PACK_200',
    price: 943,
    label: '200 invoices / month',
    tagline: 'For small stores getting started',
    features: ['200 invoices every 30 days', 'Excel export', 'Item & Vendor master'],
  },
  {
    tier: 'PACK_500',
    price: 1533,
    label: '500 invoices / month',
    tagline: 'For growing stores',
    features: ['500 invoices every 30 days', 'Excel export', 'Item & Vendor master'],
  },
  {
    tier: 'PACK_1000',
    price: 1769,
    label: '1,000 invoices / month',
    tagline: 'For high-volume stores',
    features: ['1,000 invoices every 30 days', 'Excel export', 'Item & Vendor master', 'Top-ups: +100 invoices any time'],
  },
];

export default function SignupPage() {
  const router = useRouter();
  const [planTier, setPlanTier] = useState<PlanTier>('PACK_200');
  const [companyName, setCompanyName] = useState('');
  const [adminName, setAdminName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [gstin, setGstin] = useState('');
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
        body: JSON.stringify({ companyName, adminName, email, phone, password, planTier, gstin }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Signup failed');
        setLoading(false);
        return;
      }
      router.push('/');
      router.refresh();
    } catch (err) {
      console.error(err);
      setError('Something went wrong. Please try again.');
      setLoading(false);
    }
  }

  return (
    <div style={{ maxWidth: 560, margin: '40px auto', padding: '0 20px', fontFamily: 'system-ui, sans-serif' }}>
      <h1 style={{ fontSize: 24, marginBottom: 4 }}>Start your free 7-day trial</h1>
      <p style={{ color: '#555', marginBottom: 24 }}>
        AP invoice extraction for your store — full access, no payment needed to start. Subscribe anytime from your
        billing page once you're ready.
      </p>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginBottom: 24 }}>
        {PLANS.map((p) => (
          <button
            key={p.tier}
            type="button"
            onClick={() => setPlanTier(p.tier)}
            style={{
              flex: '1 1 160px',
              textAlign: 'left',
              padding: 16,
              borderRadius: 10,
              border: planTier === p.tier ? '2px solid #0b2545' : '1px solid #ddd',
              background: planTier === p.tier ? '#f2f6fb' : '#fff',
              cursor: 'pointer',
            }}
          >
            <div style={{ fontWeight: 700 }}>{p.label}</div>
            <div style={{ fontSize: 22, fontWeight: 700, margin: '4px 0' }}>₹{p.price}<span style={{ fontSize: 13, fontWeight: 400 }}>/mo incl. GST</span></div>
            <div style={{ fontSize: 12, color: '#666', marginBottom: 8 }}>{p.tagline}</div>
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, color: '#444' }}>
              {p.features.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          </button>
        ))}
      </div>
      <p style={{ fontSize: 12, color: '#777', marginTop: -16, marginBottom: 20 }}>
        Your trial runs on full Standard features either way — this just picks what you'll be billed for after.
      </p>

      <form onSubmit={handleSubmit} style={{ display: 'grid', gap: 12 }}>
        <input placeholder="Company / store name" value={companyName} onChange={(e) => setCompanyName(e.target.value)} required style={inputStyle} />
        <input placeholder="Your name" value={adminName} onChange={(e) => setAdminName(e.target.value)} required style={inputStyle} />
        <input type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} required style={inputStyle} />
        <input type="tel" placeholder="Phone number" value={phone} onChange={(e) => setPhone(e.target.value)} required style={inputStyle} />
        <input placeholder="Company GSTIN (optional — enables GST checks)" value={gstin} onChange={(e) => setGstin(e.target.value.toUpperCase())} maxLength={15} style={inputStyle} />
        <input type="password" placeholder="Choose a password" value={password} onChange={(e) => setPassword(e.target.value)} required style={inputStyle} />

        {error && <div style={{ color: '#b00020', fontSize: 13 }}>{error}</div>}

        <button type="submit" disabled={loading} style={{ padding: '12px 16px', borderRadius: 8, background: '#0b2545', color: '#fff', border: 'none', fontWeight: 600, cursor: 'pointer' }}>
          {loading ? 'Creating your account…' : 'Start free trial'}
        </button>
      </form>

      <p style={{ fontSize: 12, color: '#777', marginTop: 16 }}>
        Already have an account? <a href="/login">Log in</a>
      </p>
    </div>
  );
}

const inputStyle: React.CSSProperties = {
  padding: '10px 12px',
  borderRadius: 8,
  border: '1px solid #ccc',
  fontSize: 14,
};
