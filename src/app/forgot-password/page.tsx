'use client';

import { useState } from 'react';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setMessage(null);
    try {
      const res = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const data = await res.json();
      setMessage(data.message ?? "If an account exists with that email, we've sent a password reset link.");
    } catch {
      setMessage('Something went wrong. Please try again.');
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
        <div className="logo-tagline" style={{ marginBottom: 24 }}>Reset your password</div>

        {!message && (
          <>
            <label style={{ fontSize: 13, fontWeight: 600, display: 'block', marginBottom: 6 }}>Email</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              style={{ width: '100%', padding: '9px 12px', borderRadius: 6, border: '1px solid var(--border)', marginBottom: 20, fontFamily: 'inherit', fontSize: 14 }}
            />
            <button type="submit" disabled={loading} className="btn btn-primary" style={{ width: '100%' }}>
              {loading ? 'Sending…' : 'Send reset link'}
            </button>
          </>
        )}

        {message && <p style={{ fontSize: 14 }}>{message}</p>}

        <p style={{ fontSize: 12, color: 'var(--muted, #777)', marginTop: 16, textAlign: 'center' }}>
          <a href="/login">Back to login</a>
        </p>
      </form>
    </div>
  );
}
