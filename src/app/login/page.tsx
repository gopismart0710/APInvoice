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
    <div className="login-shell" style={{ minHeight: '100vh', display: 'flex', fontFamily: 'inherit' }}>
      {/* Below 760px wide, stack the two panels instead of running the form off-screen to
          the right with no way to scroll to it (reported: login unreachable on mobile). */}
      <style>{`
        @media (max-width: 760px) {
          .login-shell { flex-direction: column; }
          .login-left { flex: none !important; max-width: 100% !important; padding: 32px 24px !important; }
          .login-left-bullets { display: none !important; }
          .login-right { padding: 32px 24px !important; }
        }
      `}</style>
      {/* Left brand panel — Trustline split-login standard (matches TAssist/TGarage etc.) */}
      <div
        className="login-left"
        style={{
          flex: '0 0 42%',
          maxWidth: 480,
          background: 'var(--navy)',
          color: '#fff',
          padding: '48px 44px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
        }}
      >
        <div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 2, fontWeight: 700, fontSize: 30 }}>
            <span style={{ color: '#fff' }}>T</span>
            <span style={{ color: 'var(--amber)' }}>Invoice</span>
          </div>
          <div style={{ width: 40, height: 3, background: 'var(--amber)', margin: '10px 0 10px' }} />
          <div style={{ fontSize: 11, letterSpacing: '0.08em', color: 'rgba(255,255,255,0.65)', textTransform: 'uppercase', marginBottom: 36 }}>
            AP Invoice Extraction
          </div>

          <div
            style={{
              width: 56,
              height: 56,
              border: '1px solid rgba(255,255,255,0.3)',
              borderRadius: 12,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 26,
              marginBottom: 28,
            }}
          >
            🧾
          </div>

          <h1 style={{ fontSize: 28, lineHeight: 1.3, margin: '0 0 28px', fontWeight: 700 }}>
            Scan a vendor invoice, get it entered in minutes.
          </h1>

          <div className="login-left-bullets" style={{ display: 'grid', gap: 14 }}>
            {[
              'AI-powered invoice data extraction',
              'Item & vendor master matching',
              'Review, approve, and export to Excel',
            ].map((line) => (
              <div key={line} style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 14, color: 'rgba(255,255,255,0.9)' }}>
                <span style={{ color: 'var(--amber)' }}>✓</span>
                {line}
              </div>
            ))}
          </div>
        </div>

        <div>
          <div style={{ fontSize: 10, letterSpacing: '0.08em', color: 'rgba(255,255,255,0.5)', marginBottom: 8 }}>POWERED BY</div>
          <div style={{ display: 'inline-block', background: '#fff', borderRadius: 8, padding: '6px 10px' }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/powered-by-trustline.png" alt="Powered by Trustline" style={{ height: 32, display: 'block' }} />
          </div>
        </div>
      </div>

      {/* Right form panel */}
      <div className="login-right" style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#fff', padding: '40px 24px' }}>
        <form onSubmit={submit} style={{ width: '100%', maxWidth: 360 }}>
          <h2 style={{ fontSize: 24, fontWeight: 700, margin: '0 0 4px' }}>Sign in to your account</h2>
          <p style={{ fontSize: 14, color: 'var(--text-muted)', margin: '0 0 28px' }}>Enter your details to continue.</p>

          <label style={{ fontSize: 13, fontWeight: 600, display: 'block', marginBottom: 6 }}>Email</label>
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            style={{ width: '100%', padding: '11px 12px', borderRadius: 8, border: '1px solid var(--border)', marginBottom: 16, fontFamily: 'inherit', fontSize: 14 }}
          />

          <label style={{ fontSize: 13, fontWeight: 600, display: 'block', marginBottom: 6 }}>Password</label>
          <input
            type="password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            style={{ width: '100%', padding: '11px 12px', borderRadius: 8, border: '1px solid var(--border)', marginBottom: 20, fontFamily: 'inherit', fontSize: 14 }}
          />

          {error && <div style={{ color: 'var(--danger)', fontSize: 13, marginBottom: 16 }}>{error}</div>}

          <button type="submit" disabled={loading} className="btn btn-primary" style={{ width: '100%', padding: '12px 0', fontSize: 15 }}>
            {loading ? 'Signing in…' : 'Sign In'}
          </button>

          <div style={{ textAlign: 'center', marginTop: 20, fontSize: 14 }}>
            <span style={{ color: 'var(--text-muted)' }}>New store? </span>
            <a href="/signup" style={{ color: 'var(--navy)', fontWeight: 600 }}>Create your account</a>
          </div>
          <div style={{ textAlign: 'center', marginTop: 10 }}>
            <a href="/forgot-password" style={{ fontSize: 14, color: 'var(--navy)', fontWeight: 600 }}>Forgot your password?</a>
          </div>
        </form>
      </div>
    </div>
  );
}
