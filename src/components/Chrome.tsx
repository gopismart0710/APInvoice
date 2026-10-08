'use client';

import { useRouter } from 'next/navigation';

interface HeaderProps {
  clientName?: string;
  userName?: string;
  isAdmin?: boolean;
  showPlan?: boolean; // client logins: link to their plan / billing page
}

export function Header({ clientName, userName, isAdmin, showPlan }: HeaderProps) {
  const router = useRouter();

  const logout = async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    router.push('/login');
    router.refresh();
  };

  return (
    <header className="app-header">
      <div>
        <div className="logo">
          <span className="t">T</span>
          <span className="rest">Invoice</span>
        </div>
        <div className="logo-tagline">AP Invoice Extraction</div>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
        {clientName && <div className="client-badge">{clientName}</div>}
        {showPlan && (
          <a href="/billing" className="btn btn-outline btn-sm" style={{ textDecoration: 'none' }}>
            My Plan
          </a>
        )}
        {isAdmin && (
          <a href="/admin" className="btn btn-outline btn-sm" style={{ textDecoration: 'none' }}>
            Admin
          </a>
        )}
        {userName && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>{userName}</span>
            <button className="btn btn-outline btn-sm" onClick={logout}>Log out</button>
          </div>
        )}
      </div>
    </header>
  );
}

export function Footer() {
  return (
    <footer className="app-footer">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/powered-by-trustline.png" alt="Powered by Trustline" className="powered-by-logo" />
    </footer>
  );
}
