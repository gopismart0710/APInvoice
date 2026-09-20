'use client';

export function Header({ clientName }: { clientName?: string }) {
  return (
    <header className="app-header">
      <div>
        <div className="logo">
          <span className="t">T</span>
          <span className="rest">Invoice</span>
        </div>
        <div className="logo-tagline">AP Invoice Extraction</div>
      </div>
      {clientName && <div className="client-badge">{clientName}</div>}
    </header>
  );
}

export function Footer() {
  return (
    <footer className="app-footer">
      <span className="powered">POWERED BY</span>
      <span className="brand-trust">Trust</span>
      <span className="brand-line">line</span>
    </footer>
  );
}
