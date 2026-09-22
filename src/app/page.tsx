'use client';

import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { Header, Footer } from '@/components/Chrome';

interface LineItem {
  id: string;
  vendorItemCode: string;
  matchedInternalCode: string | null;
  matched: boolean;
  description: string;
  hsn: string;
  qty: string;
  rate: string;
  mrp: string;
  discount: string;
  taxable: string;
  gstRate: string;
  cgst: string;
  sgst: string;
  igst: string;
  total: string;
}

interface Invoice {
  id: string;
  invoiceNumber: string;
  invoiceDate: string | null;
  poNumber: string | null;
  vendorGstin: string | null;
  buyerGstinMatched: boolean | null;
  taxableAmount: string | null;
  cgst: string | null;
  sgst: string | null;
  igst: string | null;
  totalAmount: string | null;
  status: string;
  approvedBy: string | null;
  pageCount: number;
  sourceFileName: string | null;
  createdAt: string;
  vendor: { name: string } | null;
  lineItems: LineItem[];
}

interface ClientRow {
  id: string;
  name: string;
}

interface SessionUser {
  name: string;
  email: string;
  role: 'SUPER_ADMIN' | 'CLIENT_STAFF';
  clientId: string | null;
  clientName: string | null;
}

const STATUS_LABEL: Record<string, string> = {
  EXTRACTED: 'Extracted',
  PENDING_REVIEW: 'Pending Review',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  EXPORTED: 'Exported',
};
const STATUS_CLASS: Record<string, string> = {
  EXTRACTED: 'badge-extracted',
  PENDING_REVIEW: 'badge-pending',
  APPROVED: 'badge-approved',
  REJECTED: 'badge-rejected',
  EXPORTED: 'badge-exported',
};

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      resolve(result.includes(',') ? result.split(',')[1] : result);
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export default function Home() {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [clients, setClients] = useState<ClientRow[]>([]);
  const [clientId, setClientId] = useState<string>('');
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Invoice | null>(null);
  const [dragging, setDragging] = useState(false);
  const [scanQrUrl, setScanQrUrl] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  /**
   * "Scan with camera" needs a working camera, which on a desktop/laptop usually means
   * a webcam pointed the wrong way (or none at all) — staff actually want to use their
   * phone. On a phone, jump straight into the capture page; on a desktop, show a QR
   * code so staff can scan it with their phone and land directly on /capture there,
   * pre-scoped to the currently selected client.
   */
  const isMobileDevice = () =>
    typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);

  const openScanFlow = async () => {
    if (isMobileDevice()) {
      window.location.href = '/capture';
      return;
    }
    const target = new URL('/capture', window.location.origin);
    if (clientId) target.searchParams.set('clientId', clientId);
    const dataUrl = await QRCode.toDataURL(target.toString(), { width: 320, margin: 1 });
    setScanQrUrl(dataUrl);
  };

  const loadSession = async () => {
    const res = await fetch('/api/auth/me', { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    setUser(data.user);
    // CLIENT_STAFF is locked to their own client — no dropdown, no other client visible.
    if (data.user?.role === 'CLIENT_STAFF' && data.user.clientId) {
      setClientId(data.user.clientId);
    }
  };

  const loadClients = async () => {
    const res = await fetch('/api/clients', { cache: 'no-store' });
    const data = await res.json();
    setClients(data.clients ?? []);
    if (!clientId && data.clients?.length) setClientId(data.clients[0].id);
  };

  const loadInvoices = async (cid: string) => {
    if (!cid) return;
    const res = await fetch(`/api/invoices?clientId=${cid}`, { cache: 'no-store' });
    const data = await res.json();
    setInvoices(data.invoices ?? []);
  };

  useEffect(() => { loadSession(); }, []);
  // Only SUPER_ADMIN sees/uses the client picker — CLIENT_STAFF's clientId comes from their session.
  useEffect(() => { if (user?.role === 'SUPER_ADMIN') loadClients(); }, [user]);
  useEffect(() => { if (clientId) loadInvoices(clientId); }, [clientId]);

  const deleteInvoice = async (invoiceId: string) => {
    if (!window.confirm('Delete this invoice permanently? This cannot be undone.')) return;
    const res = await fetch(`/api/invoices/${invoiceId}`, { method: 'DELETE' });
    if (res.ok) {
      setSelected(null);
      await loadInvoices(clientId);
    } else {
      const data = await res.json().catch(() => ({}));
      alert(data.error ?? 'Delete failed');
    }
  };

  const handleFiles = async (fileList: File[]) => {
    if (!clientId) { setUploadError('No client selected'); return; }
    if (fileList.length === 0) return;
    const pdfCount = fileList.filter((f) => f.type === 'application/pdf').length;
    if (pdfCount > 0 && fileList.length > 1) {
      setUploadError('A PDF already contains its own pages — select it alone, not alongside other files.');
      return;
    }
    setUploading(true);
    setUploadError(null);
    try {
      const files = await Promise.all(
        fileList.map(async (file) => ({ base64: await fileToBase64(file), mimeType: file.type })),
      );
      const fileName = fileList.map((f) => f.name).join(', ');
      const res = await fetch('/api/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientId, files, fileName }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail ? `${data.error}: ${data.detail}` : (data.error ?? 'Extraction failed'));
      await loadInvoices(clientId);
      setSelected(data.invoice);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
    }
  };

  const approve = async (invoiceId: string, approve: boolean) => {
    const approvedBy = window.prompt('Your name (for the approval record):', user?.name ?? '');
    if (!approvedBy) return;
    const res = await fetch('/api/approve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ invoiceId, approve, approvedBy }),
    });
    const data = await res.json();
    if (res.ok) {
      setSelected(data.invoice);
      await loadInvoices(clientId);
    } else {
      alert(data.error ?? 'Action failed');
    }
  };

  const exportExcel = async (invoiceId: string) => {
    const res = await fetch(`/api/export?invoiceId=${invoiceId}`);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      alert(data.error ?? 'Export failed');
      return;
    }
    const disposition = res.headers.get('Content-Disposition') ?? '';
    const filenameMatch = disposition.match(/filename="?([^"]+)"?/);
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filenameMatch?.[1] ?? 'invoice.xlsx';
    a.click();
    URL.revokeObjectURL(url);
    // Export marks the invoice EXPORTED server-side — refresh so the Delete option appears.
    await loadInvoices(clientId);
    setSelected((prev) => (prev && prev.id === invoiceId ? { ...prev, status: 'EXPORTED' } : prev));
  };

  return (
    <>
      <Header
        clientName={user?.role === 'SUPER_ADMIN' ? clients.find((c) => c.id === clientId)?.name : user?.clientName ?? undefined}
        userName={user?.name}
        isAdmin={user?.role === 'SUPER_ADMIN'}
      />
      <div className="container">
        {user?.role === 'SUPER_ADMIN' && clients.length > 1 && (
          <div style={{ marginBottom: 16 }}>
            <select value={clientId} onChange={(e) => setClientId(e.target.value)} className="btn-outline btn">
              {clients.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
        )}

        <div className="card">
          <div
            className={`upload-zone${dragging ? ' dragging' : ''}`}
            onClick={() => fileInputRef.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              const files = Array.from(e.dataTransfer.files ?? []);
              if (files.length) handleFiles(files);
            }}
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/*,application/pdf"
              onChange={(e) => { const files = Array.from(e.target.files ?? []); if (files.length) handleFiles(files); e.target.value = ''; }}
            />
            {uploading ? (
              <div><span className="spinner" style={{ borderTopColor: 'var(--amber)', borderColor: 'rgba(217,119,6,0.25)' }} /> &nbsp;Extracting invoice — this can take up to 30 seconds…</div>
            ) : (
              <>
                <div style={{ fontSize: 15, fontWeight: 600 }}>Drop an invoice here, or click to browse</div>
                <div style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 4 }}>
                  A multi-page PDF, or select/drop several photos (one per page) for the same invoice
                </div>
              </>
            )}
          </div>
          {uploadError && <div style={{ color: 'var(--danger)', marginTop: 12, fontSize: 14 }}>{uploadError}</div>}
          <div style={{ textAlign: 'center', marginTop: 14 }}>
            <button type="button" className="btn btn-outline btn-sm" onClick={openScanFlow}>
              📷 Or scan with camera instead
            </button>
          </div>
        </div>

        {scanQrUrl && (
          <div className="detail-overlay" onClick={() => setScanQrUrl(null)}>
            <div
              className="detail-panel"
              style={{ maxWidth: 380, textAlign: 'center' }}
              onClick={(e) => e.stopPropagation()}
            >
              <h3 style={{ marginTop: 0 }}>Scan with your phone</h3>
              <p style={{ fontSize: 14, color: 'var(--text-muted)' }}>
                Open your phone&apos;s camera and point it at this code — it&apos;ll take you straight to the invoice scan page.
              </p>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={scanQrUrl} alt="QR code to open the scan page on your phone" style={{ width: '100%', maxWidth: 280, margin: '0 auto' }} />
              <button className="btn btn-outline" style={{ marginTop: 16 }} onClick={() => setScanQrUrl(null)}>
                Close
              </button>
            </div>
          </div>
        )}

        <div className="card" style={{ padding: 0 }}>
          {invoices.length === 0 ? (
            <div className="empty-state">No invoices yet — upload one above to get started.</div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Invoice No</th>
                  <th>Vendor</th>
                  <th>Date</th>
                  <th>Total</th>
                  <th>Status</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {invoices.map((inv) => (
                  <tr key={inv.id} className="clickable" onClick={() => setSelected(inv)}>
                    <td>
                      {inv.invoiceNumber}
                      {inv.sourceFileName && (
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{inv.sourceFileName}</div>
                      )}
                    </td>
                    <td>{inv.vendor?.name ?? '—'}</td>
                    <td>{inv.invoiceDate ?? '—'}</td>
                    <td>₹{inv.totalAmount ?? '—'}</td>
                    <td><span className={`badge ${STATUS_CLASS[inv.status]}`}>{STATUS_LABEL[inv.status]}</span></td>
                    <td style={{ display: 'flex', gap: 6 }}>
                      {(inv.status === 'APPROVED' || inv.status === 'EXPORTED') && (
                        <button className="btn btn-outline btn-sm" onClick={(e) => { e.stopPropagation(); exportExcel(inv.id); }}>
                          Download Excel
                        </button>
                      )}
                      {inv.status === 'EXPORTED' && (
                        <button className="btn btn-danger btn-sm" onClick={(e) => { e.stopPropagation(); deleteInvoice(inv.id); }}>
                          Delete
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
      <Footer />

      {selected && (
        <div className="detail-overlay" onClick={() => setSelected(null)}>
          <div className="detail-panel" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <div>
                <h2 style={{ margin: 0 }}>Invoice {selected.invoiceNumber}</h2>
                <span className={`badge ${STATUS_CLASS[selected.status]}`}>{STATUS_LABEL[selected.status]}</span>
                {selected.pageCount > 1 && <span style={{ marginLeft: 8, fontSize: 12, color: 'var(--text-muted)' }}>{selected.pageCount} pages</span>}
                {selected.sourceFileName && (
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
                    Uploaded file: <strong>{selected.sourceFileName}</strong>
                  </div>
                )}
              </div>
              <button className="btn btn-outline btn-sm" onClick={() => setSelected(null)}>Close</button>
            </div>

            <div className="detail-grid">
              <div><div className="field-label">Vendor</div><div className="field-value">{selected.vendor?.name ?? '—'}</div></div>
              <div><div className="field-label">Vendor GSTIN</div><div className="field-value">{selected.vendorGstin ?? '—'}</div></div>
              <div><div className="field-label">Buyer GSTIN Match</div><div className="field-value">{selected.buyerGstinMatched === null ? '—' : selected.buyerGstinMatched ? '✓ Match' : '✗ Mismatch'}</div></div>
              <div><div className="field-label">PO No</div><div className="field-value">{selected.poNumber || '—'}</div></div>
              <div><div className="field-label">Date</div><div className="field-value">{selected.invoiceDate ?? '—'}</div></div>
              <div><div className="field-label">Total</div><div className="field-value">₹{selected.totalAmount ?? '—'}</div></div>
              <div><div className="field-label">Taxable</div><div className="field-value">₹{selected.taxableAmount ?? '—'}</div></div>
              <div><div className="field-label">CGST + SGST</div><div className="field-value">₹{selected.cgst ?? '0'} + ₹{selected.sgst ?? '0'}</div></div>
              <div><div className="field-label">IGST</div><div className="field-value">₹{selected.igst ?? '0'}</div></div>
            </div>

            <h3 style={{ marginBottom: 4, fontSize: 15 }}>Line Items ({selected.lineItems.length})</h3>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 8 }}>
              &quot;Internal Part No&quot; is your own item code, matched from the vendor&apos;s part number via the item master. It stays blank until an item master is uploaded for this client.
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table>
                <thead>
                  <tr>
                    <th>Item Code</th><th>Internal Part No</th><th>Description</th><th>HSN</th>
                    <th>Qty</th><th>Rate</th><th>MRP</th><th>GST%</th><th>Total</th>
                  </tr>
                </thead>
                <tbody>
                  {selected.lineItems.map((li) => (
                    <tr key={li.id}>
                      <td>{li.vendorItemCode}</td>
                      <td>{li.matched ? <span className="matched">{li.matchedInternalCode}</span> : ''}</td>
                      <td>{li.description}</td>
                      <td>{li.hsn}</td>
                      <td>{li.qty}</td>
                      <td>{li.rate}</td>
                      <td>{li.mrp}</td>
                      <td>{li.gstRate}%</td>
                      <td>₹{li.total}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div style={{ display: 'flex', gap: 10, marginTop: 24 }}>
              {selected.status === 'PENDING_REVIEW' && (
                <>
                  <button className="btn btn-secondary" onClick={() => approve(selected.id, true)}>Approve</button>
                  <button className="btn btn-danger" onClick={() => approve(selected.id, false)}>Reject</button>
                </>
              )}
              {(selected.status === 'APPROVED' || selected.status === 'EXPORTED') && (
                <button className="btn btn-primary" onClick={() => exportExcel(selected.id)}>Download Excel</button>
              )}
              {selected.status === 'EXPORTED' && (
                <button className="btn btn-danger" onClick={() => deleteInvoice(selected.id)}>Delete</button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
