'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Login failed');
      // SUPER_ADMIN (Trustline) has no client of its own — its home is the admin
      // portal, not a single tenant's invoice screen. CLIENT_ADMIN/CLIENT_STAFF land
      // on their own store's invoice dashboard as before.
      router.push(data.user?.role === 'SUPER_ADMIN' ? '/admin' : '/');
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--gray-bg)' }}>
      <form onSubmit={submit} className="card" style={{ width: 340 }}>
        <div className="logo" style={{ marginBottom: 4 }}>
          <span className="t">T</span>
          <span className="rest">Invoice</span>
        </div>
        <div className="logo-tagline" style={{ marginBottom: 24 }}>AP Invoice Extraction</div>

        <label style={{ fontSize: 13, fontWeight: 600, display: 'block', marginBottom: 6 }}>Email</label>
        <input
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          style={{ width: '100%', padding: '9px 12px', borderRadius: 6, border: '1px solid var(--border)', marginBottom: 16, fontFamily: 'inherit', fontSize: 14 }}
        />

        <label style={{ fontSize: 13, fontWeight: 600, display: 'block', marginBottom: 6 }}>Password</label>
        <input
          type="password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          style={{ width: '100%', padding: '9px 12px', borderRadius: 6, border: '1px solid var(--border)', marginBottom: 20, fontFamily: 'inherit', fontSize: 14 }}
        />

        {error && <div style={{ color: 'var(--danger)', fontSize: 13, marginBottom: 16 }}>{error}</div>}

        <div style={{ textAlign: 'right', marginBottom: 16, marginTop: -10 }}>
          <a href="/forgot-password" style={{ fontSize: 12, color: 'var(--muted, #777)' }}>Forgot password?</a>
        </div>

        <button type="submit" disabled={loading} className="btn btn-primary" style={{ width: '100%' }}>
          {loading ? 'Signing in…' : 'Sign in'}
        </button>

        <p style={{ fontSize: 12, color: 'var(--muted, #777)', marginTop: 16, textAlign: 'center' }}>
          New store? <a href="/signup">Start your subscription</a>
        </p>
      </form>
    </div>
  );
}
