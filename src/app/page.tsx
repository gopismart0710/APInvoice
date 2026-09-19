export default function Home() {
  return (
    <main style={{ maxWidth: 640, margin: '80px auto', padding: 24 }}>
      <h1>TInvoice</h1>
      <p>AP invoice extraction — powered by Trustline.</p>
      <p style={{ color: '#666' }}>
        MVP API endpoints are live: <code>POST /api/extract</code>,{' '}
        <code>POST /api/approve</code>, <code>GET /api/export?invoiceId=...</code>.
        Upload UI to be built next.
      </p>
    </main>
  );
}
