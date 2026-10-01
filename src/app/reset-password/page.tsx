'use client';

import { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';

function ResetPasswordForm() {
  const router = useRouter();
  const params = useSearchParams();
  const token = params.get('token') ?? '';

  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password !== confirm) {
      setError('Passwords do not match');
      return;
    }
    setLoading(true);
    try {
      const res = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, password }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Reset failed');
      setDone(true);
      setTimeout(() => router.push('/login'), 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reset failed');
    } finally {
      setLoading(false);
    }
  };

  if (!token) {
    return <p style={{ fontSize: 14 }}>This reset link is missing its token. Request a new one from the <a href="/forgot-password">forgot password</a> page.</p>;
  }

  if (done) {
    return <p style={{ fontSize: 14 }}>Password updated — redirecting you to login…</p>;
  }

  return (
    <form onSubmit={submit}>
      <label style={{ fontSize: 13, fontWeight: 600, display: 'block', marginBottom: 6 }}>New password</label>
      <input
        type="password"
        required
        minLength={8}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        style={{ width: '100%', padding: '9px 12px', borderRadius: 6, border: '1px solid var(--border)', marginBottom: 16, fontFamily: 'inherit', fontSize: 14 }}
      />
      <label style={{ fontSize: 13, fontWeight: 600, display: 'block', marginBottom: 6 }}>Confirm new password</label>
      <input
        type="password"
        required
        minLength={8}
        value={confirm}
        onChange={(e) => setConfirm(e.target.value)}
        style={{ width: '100%', padding: '9px 12px', borderRadius: 6, border: '1px solid var(--border)', marginBottom: 20, fontFamily: 'inherit', fontSize: 14 }}
      />
      {error && <div style={{ color: 'var(--danger)', fontSize: 13, marginBottom: 16 }}>{error}</div>}
      <button type="submit" disabled={loading} className="btn btn-primary" style={{ width: '100%' }}>
        {loading ? 'Saving…' : 'Set new password'}
      </button>
    </form>
  );
}

export default function ResetPasswordPage() {
  return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--gray-bg)' }}>
      <div className="card" style={{ width: 340 }}>
        <div className="logo" style={{ marginBottom: 4 }}>
          <span className="t">T</span>
          <span className="rest">Invoice</span>
        </div>
        <div className="logo-tagline" style={{ marginBottom: 24 }}>Choose a new password</div>
        <Suspense fallback={<p>Loading…</p>}>
          <ResetPasswordForm />
        </Suspense>
      </div>
    </div>
  );
}
