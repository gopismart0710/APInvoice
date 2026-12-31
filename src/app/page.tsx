'use client';

import { useEffect, useRef, useState } from 'react';

/** SHA-256 of a file's bytes, as hex. Used to recognise a file that was already read. */
async function sha256Hex(file: File): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}
import { createPortal } from 'react-dom';
import QRCode from 'qrcode';
import { indianNumber } from '@/lib/format';
import { Header, Footer } from '@/components/Chrome';
import { planLabel } from '@/lib/plan-labels';
import { invoiceWarnings } from '@/lib/gst-checks';
import { isChargeLine } from '@/lib/charge-line';
import { SupportWidget } from '@/components/SupportWidget';

interface LineItem {
  erpDesc?: string | null;
  id: string;
  vendorItemCode: string;
  poLineId?: string | null;
  matchedInternalCode: string | null;
  matched: boolean;
  matchStatus: string | null;
  matchReason: string | null;
  matchOptions: { internalCode: string; internalDesc: string; matchAttribute: string }[] | null;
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
  extractedBy?: string | null;
  extractedAt?: string | null;
  invoiceDate: string | null;
  buyerGstin?: string | null;
  poNumber: string | null;
  vendorGstin: string | null;
  billToAddress: string | null;
  shipToAddress: string | null;
  irn?: string | null;
  ewayBillNo?: string | null;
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
  exportedAt?: string | null;
  pdfFontWarning?: boolean;
  createdAt: string;
  vendorId?: string | null;
  vendor: { name: string; vendorType?: string; vendorCode?: string | null } | null;
  lineItems: LineItem[];
}

interface ClientRow {
  id: string;
  name: string;
  gstin?: string | null;
}

interface SessionUser {
  name: string;
  email: string;
  role: 'SUPER_ADMIN' | 'CLIENT_ADMIN' | 'CLIENT_STAFF' | 'SCANNER';
  clientId: string | null;
  clientName: string | null;
  clientStatus?: string;
  trialEndsAt?: string | null;
  graceEndsAt?: string | null;
  subscriptionOverride?: boolean;
  planTier?: string | null;
  currentPeriodEnd?: string | null;
  currentPeriodStart?: string | null;
  overrideEndsAt?: string | null;
  invoiceLimit?: number | null;
  clientGstin?: string | null;
}

/** Searches the client's vendor master and sets the vendor on the open invoice. */
function VendorPicker({ invoiceId, clientId, onDone, onCancel }: {
  invoiceId: string;
  clientId: string;
  onDone: (invoice: any) => void;
  onCancel: () => void;
}) {
  const [vendors, setVendors] = useState<{ id: string; name: string; gstin: string; vendorCode: string | null; vendorType?: string }[]>([]);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    fetch(`/api/vendors${clientId ? `?clientId=${encodeURIComponent(clientId)}` : ''}`)
      .then((r) => r.json())
      .then((d) => setVendors(d.vendors ?? []))
      .catch(() => setErr('Could not load vendors'));
  }, [clientId]);

  const term = q.trim().toLowerCase();
  const [erpHits, setErpHits] = useState<{ vendorCode: string; vendorName: string; gstin: string }[]>([]);

  // The ERP vendor master copy: searched on the server, so every ERP vendor is findable
  useEffect(() => {
    if (term.length < 2) { setErpHits([]); return; }
    const t = setTimeout(() => {
      fetch(`/api/erp-vendors?clientId=${encodeURIComponent(clientId)}&q=${encodeURIComponent(q.trim())}`)
        .then((r) => r.json())
        .then((d) => setErpHits(d.vendors ?? []))
        .catch(() => setErpHits([]));
    }, 200);
    return () => clearTimeout(t);
  }, [q, clientId]);

  type Shown = { key: string; name: string; gstin: string; vendorCode: string | null; go: () => void };
  const erpShown: Shown[] = erpHits.map((h) => ({
    key: `erp-${h.vendorCode}-${h.gstin}`,
    name: h.vendorName,
    gstin: h.gstin,
    vendorCode: h.vendorCode,
    go: () => pickErp(h.vendorCode, h.gstin),
  }));
  const erpGstins = new Set(erpHits.map((h) => h.gstin));
  const localShown: Shown[] = term.length < 2
    ? []
    : vendors
        .filter((v) => `${v.name} ${v.gstin} ${v.vendorCode ?? ''}`.toLowerCase().includes(term) && !erpGstins.has(v.gstin))
        .map((v) => ({ key: `local-${v.id}`, name: v.name, gstin: v.gstin, vendorCode: v.vendorCode, go: () => pick(v.id) }));
  const shown: Shown[] = [...erpShown, ...localShown].slice(0, 30);

  const send = async (body: Record<string, unknown>) => {
    setBusy(true);
    setErr(null);
    const res = await fetch(`/api/invoices/${invoiceId}/vendor`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setErr(data.error ?? 'Could not set the vendor');
      return;
    }
    onDone(data.invoice);
  };
  const pick = (vendorId: string) => send({ vendorId });
  const pickErp = (erpVendorCode: string, gstin: string) => {
    const local = vendors.find((v) => v.gstin === gstin);
    if (local?.vendorType === 'LOCAL') {
      const ok = window.confirm(
        `${local.name} is a local PO vendor (matched to POs). Switch it to a standard ERP vendor and use the ERP name?`,
      );
      if (!ok) return;
      return send({ erpVendorCode, gstin, confirmSwitchFromLocal: true });
    }
    return send({ erpVendorCode, gstin });
  };

  return (
    <div style={{ border: '1px solid #d0d5dd', borderRadius: 8, padding: 10 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <input
          autoFocus
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Vendor name, GSTIN or vendor code (type 2 or more letters)"
          style={{ flex: 1 }}
        />
        <button className="btn btn-sm btn-outline" onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
      {err && <div style={{ color: '#b42318', fontSize: 13, marginTop: 6 }}>{err}</div>}
      {shown.length > 0 && (
        <div style={{ marginTop: 8, maxHeight: 240, overflowY: 'auto' }}>
          {shown.map((v) => (
            <div key={v.key} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '6px 4px', borderTop: '1px solid #eaecf0', fontSize: 13 }}>
              <div>
                <div style={{ fontWeight: 600 }}>{v.name}</div>
                <div style={{ color: 'var(--text-muted)' }}>{v.gstin || 'no GSTIN in ERP'}{v.vendorCode ? ` · ${v.vendorCode}` : ' · no vendor code'}</div>
              </div>
              <button className="btn btn-sm btn-primary" disabled={busy || !v.gstin} onClick={v.go}>Select</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** When the AI last read the invoice, in Indian time, e.g. 26 Dec 2026, 09:28 am. Falls back to the first save for older invoices. */
function fmtReadTime(extractedAt: string | null | undefined, createdAt: string | null | undefined): string {
  const iso = extractedAt ?? createdAt;
  if (!iso) return '';
  return new Date(iso).toLocaleString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata',
  });
}

/** Indian digit grouping with two decimals, e.g. 4,48,077.00 */
function fmtInr(n: number | string | null | undefined): string {
  const v = Number(n);
  return Number.isFinite(v) ? v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—';
}

/** Totals for the abstract of an upload: item lines, quantity and invoice total. */
function invoiceTotals(list: Invoice[]) {
  let lines = 0;
  let qty = 0;
  let amount = 0;
  for (const inv of list) {
    lines += inv.lineItems?.length ?? 0;
    for (const li of inv.lineItems ?? []) qty += Number(li.qty) || 0;
    amount += Number(inv.totalAmount) || 0;
  }
  return { lines, qty, amount };
}

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  // A date the browser cannot read (for example 24-Dec-2026) is shown as it was read
  return Number.isNaN(d.getTime()) ? String(iso) : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

/** The abstract of an upload: one row per invoice, with a total row. Used live and at the end.
 *  compact = only invoice number, date, vendor, lines, qty and total (no S.No. or Status). */
function AbstractTable({ invoices, compact = false }: { invoices: Invoice[]; compact?: boolean }) {
  const t = invoiceTotals(invoices);
  return (
    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
      <thead>
        <tr style={{ textAlign: 'left', borderBottom: '1px solid #d0d5dd' }}>
          {!compact && <th style={{ padding: '8px 6px' }}>S.No.</th>}
          <th style={{ padding: '8px 6px' }}>Invoice</th>
          <th style={{ padding: '8px 6px' }}>Date</th>
          <th style={{ padding: '8px 6px' }}>Vendor</th>
          {!compact && <th style={{ padding: '8px 6px' }}>Status</th>}
          <th style={{ padding: '8px 6px', textAlign: 'right' }}>Lines</th>
          <th style={{ padding: '8px 6px', textAlign: 'right' }}>Qty</th>
          <th style={{ padding: '8px 6px', textAlign: 'right' }}>Total ₹</th>
        </tr>
      </thead>
      <tbody>
        {invoices.map((inv, k) => {
          const qty = (inv.lineItems ?? []).reduce((s, li) => s + (Number(li.qty) || 0), 0);
          const status = (inv as Invoice & { batchStatus?: string }).batchStatus ?? 'Saved';
          return (
            <tr key={inv.id} style={{ borderBottom: '1px solid #eaecf0' }}>
              {!compact && <td style={{ padding: '8px 6px' }}>{k + 1}</td>}
              <td style={{ padding: '8px 6px' }}>{inv.invoiceNumber}</td>
              <td style={{ padding: '8px 6px' }}>{fmtDate(inv.invoiceDate)}</td>
              <td style={{ padding: '8px 6px' }}>{inv.vendor?.name ?? '—'}</td>
              {!compact && <td style={{ padding: '8px 6px', color: status === 'Saved' ? '#067647' : 'var(--text-muted)' }}>{status}</td>}
              <td style={{ padding: '8px 6px', textAlign: 'right' }}>{inv.lineItems?.length ?? 0}</td>
              <td style={{ padding: '8px 6px', textAlign: 'right' }}>{qty.toLocaleString('en-IN')}</td>
              <td style={{ padding: '8px 6px', textAlign: 'right' }}>{fmtInr(inv.totalAmount)}</td>
            </tr>
          );
        })}
      </tbody>
      <tfoot>
        <tr style={{ fontWeight: 700 }}>
          <td style={{ padding: '8px 6px' }} colSpan={compact ? 3 : 5}>Total</td>
          <td style={{ padding: '8px 6px', textAlign: 'right' }}>{t.lines}</td>
          <td style={{ padding: '8px 6px', textAlign: 'right' }}>{t.qty.toLocaleString('en-IN')}</td>
          <td style={{ padding: '8px 6px', textAlign: 'right' }}>{fmtInr(t.amount)}</td>
        </tr>
      </tfoot>
    </table>
  );
}

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
// Payment reminder shows this many days before the period ends.
const REMINDER_DAYS = 15;

/** Yesterday's date (YYYY-MM-DD) in Indian time. */
function yesterdayIst(): string {
  return new Date(Date.now() + 5.5 * 3600 * 1000 - 24 * 3600 * 1000).toISOString().slice(0, 10);
}

function daysLeft(iso: string | null | undefined): number {
  if (!iso) return 0;
  return Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / (24 * 60 * 60 * 1000)));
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

// Numbers as stored on a line (strings, possibly with commas). Blank or unreadable counts as 0.
const amountValue = (v: string | null | undefined): number => parseFloat(String(v ?? '').replace(/,/g, '')) || 0;
// Tax on a line: CGST + SGST + IGST, only when the invoice printed GST against this line.
const lineTax = (li: { cgst?: string | null; sgst?: string | null; igst?: string | null }): number =>
  amountValue(li.cgst) + amountValue(li.sgst) + amountValue(li.igst);

const PAGE_SIZE = 25;

/** m:ss for an elapsed time in milliseconds. */
function fmtElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export default function Home() {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [clients, setClients] = useState<ClientRow[]>([]);
  const [clientId, setClientId] = useState<string>('');
  const [draftDate, setDraftDate] = useState<string>(yesterdayIst);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Invoice | null>(null);
  const [vendorPickOpen, setVendorPickOpen] = useState(false);
  const [itemSyncBusy, setItemSyncBusy] = useState(false);
  const [itemSyncResult, setItemSyncResult] = useState<{ itemsRead: number; added: number; descriptionsUpdated: number; conflicts: { partNo: string; detail: string }[]; finishedAt: string } | null>(null);
  const [itemSyncError, setItemSyncError] = useState<string | null>(null);
  const syncItemsNow = async () => {
    setItemSyncBusy(true);
    setItemSyncError(null);
    try {
      const res = await fetch('/api/items/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clientId }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setItemSyncError(data.error || 'Item sync failed'); return; }
      setItemSyncResult(data);
      if (data.conflicts?.length) {
        alert(`Items synced. ${data.conflicts.length} part number(s) need a decision:\n\n` + data.conflicts.slice(0, 15).map((c: { partNo: string; detail: string }) => `${c.partNo}: ${c.detail}`).join('\n'));
      }
    } catch {
      setItemSyncError('Could not reach the server');
    } finally {
      setItemSyncBusy(false);
    }
  };
  const [dragging, setDragging] = useState(false);
  const [scanQrUrl, setScanQrUrl] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [warnOnly, setWarnOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [lineNeedsOnly, setLineNeedsOnly] = useState(false);
  const [dateFilter, setDateFilter] = useState<string>(''); // '' = all dates, else YYYY-MM-DD
  const [summary, setSummary] = useState<Record<string, number>>({});
  const [pendingUpload, setPendingUpload] = useState<{ files: { base64: string; mimeType: string }[]; fileName: string } | null>(null);
  const [duplicateInfo, setDuplicateInfo] = useState<{ invoiceNumber: string; status: string; totalAmount: string | null; savedBy?: string | null } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // A batch upload waits here for the user's choice on a duplicate (see handleFiles)
  const duplicateResolver = useRef<((choice: 'cancel' | 'skipOne' | 'skipAll') => void) | null>(null);
  const [duplicateInBatch, setDuplicateInBatch] = useState(false);
  // Live list of a multi-file upload: each file's status, filled in as it is read
  type BatchRowStatus = 'waiting' | 'reading' | 'saved' | 'skipped' | 'failed' | 'duplicate';
  const [batchLive, setBatchLive] = useState<{ name: string; status: BatchRowStatus; detail?: string }[]>([]);
  const [batchLiveInvoices, setBatchLiveInvoices] = useState<Invoice[]>([]);
  // The invoice a duplicate upload matched, so a skipped file can be fingerprinted against it
  const lastDuplicateId = useRef<string | null>(null);
  // Records a file's fingerprint on an invoice that does not have one yet (server ignores it otherwise)
  const recordFingerprint = (invoiceId: string | null, sha: string | undefined) => {
    if (!invoiceId || !sha) return;
    void fetch(`/api/invoices/${invoiceId}/fingerprint`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sha256: sha }),
    });
  };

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
    // One-time link (valid 5 minutes): scanning it signs the phone in for capture only, no password.
    const res = await fetch('/api/capture/pair', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientId }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.url) {
      alert(data.error || 'Could not make a QR code. Try again.');
      return;
    }
    const dataUrl = await QRCode.toDataURL(data.url, { width: 320, margin: 1 });
    setScanQrUrl(dataUrl);
  };

  const loadSession = async () => {
    const res = await fetch('/api/auth/me', { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    setUser(data.user);
    if (data.user?.role === 'SCANNER') { window.location.replace('/capture'); return; }
    // CLIENT_STAFF/CLIENT_ADMIN are locked to their own client — no dropdown, no other
    // client visible.
    if (data.user?.role !== 'SUPER_ADMIN' && data.user?.clientId) {
      setClientId(data.user.clientId);
    }
  };

  const loadClients = async () => {
    const res = await fetch('/api/clients', { cache: 'no-store' });
    const data = await res.json();
    setClients(data.clients ?? []);
    if (!clientId && data.clients?.length) setClientId(data.clients[0].id);
  };

  const loadInvoices = async (cid: string, status = statusFilter, date = dateFilter) => {
    if (!cid) return;
    const params = new URLSearchParams({ clientId: cid });
    if (status && status !== 'ALL') params.set('status', status);
    if (date) params.set('date', date);
    const res = await fetch(`/api/invoices?${params.toString()}`, { cache: 'no-store' });
    const data = await res.json();
    setInvoices(data.invoices ?? []);
    setSummary(data.summary ?? {});
  };

  useEffect(() => { loadSession(); }, []);
  // Only SUPER_ADMIN sees/uses the client picker — CLIENT_STAFF/CLIENT_ADMIN's clientId
  // comes from their session.
  useEffect(() => { if (user?.role === 'SUPER_ADMIN') loadClients(); }, [user]);
  useEffect(() => { if (clientId) loadInvoices(clientId); }, [clientId, statusFilter, dateFilter]);
  useEffect(() => { setPage(1); }, [clientId, statusFilter, dateFilter, warnOnly]);

  // The client's own GSTIN: a client login carries it; Trustline admin picks a client.
  const ownGstin = user?.role === 'SUPER_ADMIN' ? clients.find((c) => c.id === clientId)?.gstin ?? null : user?.clientGstin ?? null;
  const warningsFor = (inv: Invoice) => [
    ...(inv.pdfFontWarning ? ['Font missing in the PDF, so the page picture may be blank or wrong. Check the original PDF.'] : []),
    ...invoiceWarnings(inv, ownGstin),
  ];
  const filteredInvoices = warnOnly ? invoices.filter((inv) => inv.status !== 'EXPORTED' && warningsFor(inv).length > 0) : invoices;
  const pageCount = Math.max(1, Math.ceil(filteredInvoices.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount);
  const pageRows = filteredInvoices.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);
  const [pageImgs, setPageImgs] = useState<{ id: string; pageNumber: number }[]>([]);
  const [pdfId, setPdfId] = useState<string | null>(null);
  // The original PDF opens on the left only when asked for; closed by default
  const [showPdf, setShowPdf] = useState(false);
  useEffect(() => { setShowPdf(false); }, [selected?.id]);
  const [reextracting, setReextracting] = useState(false);

  // Scanned page image(s) are kept until the invoice is exported — load their ids when an
  // invoice is opened so the detail view can show the original next to the extracted data.
  useEffect(() => {
    setPageImgs([]);
    if (!selected || selected.status === 'EXPORTED') return;
    let cancelled = false;
    fetch(`/api/invoices/${selected.id}/images`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : { pages: [] }))
      .then((d) => { if (!cancelled) { setPageImgs(d.pages ?? []); setPdfId(d.pdfId ?? null); } })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [selected?.id, selected?.status]);

  const reextract = async (invoiceId: string) => {
    if (!window.confirm('Read this invoice again from the saved scan? The current extracted data will be replaced and the invoice goes back to review.')) return;
    setReextracting(true);
    try {
      const res = await fetch(`/api/invoices/${invoiceId}/reextract`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail ? `${data.error}: ${data.detail}` : (data.error ?? 'Re-extraction failed'));
      setSelected(data.invoice);
      await loadInvoices(clientId);
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Re-extraction failed');
    } finally {
      setReextracting(false);
    }
  };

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

  // Returns null when saved, 'duplicate' when the duplicate prompt is open, or the error message.
  const submitExtract = async (files: { base64: string; mimeType: string }[], fileName: string, confirmDuplicate = false, collected?: Invoice[], quietDuplicate = false): Promise<string | null> => {
    setUploading(true);
    setUploadError(null);
    try {
      const res = await fetch('/api/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientId, files, fileName, confirmDuplicate }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail ? `${data.error}: ${data.detail}` : (data.error ?? 'Extraction failed'));
      // Staff sometimes scan the same invoice twice by accident — server flags it
      // instead of silently overwriting. Hold the upload and ask before proceeding.
      if (data.duplicate) {
        lastDuplicateId.current = data.existing?.id ?? null;
        if (!quietDuplicate) {
          setPendingUpload({ files, fileName });
          setDuplicateInfo(data.existing);
        }
        return 'duplicate';
      }
      await loadInvoices(clientId);
      // Saved invoices are listed; the popup does not open. A batch collects them for its abstract.
      if (collected) collected.push(...(Array.isArray(data.invoices) ? data.invoices : [data.invoice]));
      // A PDF with several invoices: say which parts were not saved, so staff can deal with them.
      if (Array.isArray(data.skipped) && data.skipped.length > 0) {
        const lines = data.skipped.map((s: { pages: string; reason: string }) => `• ${s.pages}: ${s.reason}`).join('\n');
        alert(`${data.invoices?.length ?? 1} invoice(s) saved from this PDF. Not saved:\n${lines}`);
      }
      return null;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Upload failed';
      setUploadError(message);
      return message;
    } finally {
      setUploading(false);
    }
  };

  const [batchProgress, setBatchProgress] = useState<string | null>(null);
  // When the batch and each file started, for the elapsed times and the time-left estimate.
  const batchStartRef = useRef<number>(0);
  const fileStartRef = useRef<Map<string, number>>(new Map());
  const [batchAbstract, setBatchAbstract] = useState<{ invoices: Invoice[]; notes: string[]; skipped: string[] } | null>(null);
  // The finished batch, shown on the page below the live list (not in a popup)
  const [batchDone, setBatchDone] = useState<{ invoices: Invoice[]; notes: string[]; skipped: string[]; alreadySaved: number } | null>(null);
  // The last abstract of this page session, so it can be opened again after it is closed
  const [lastAbstract, setLastAbstract] = useState<{ invoices: Invoice[]; notes: string[]; skipped: string[] } | null>(null);

  // Opens a zip in the browser and returns its PDFs and photos. Other files are listed as skipped.
  const expandZip = async (zipFile: File): Promise<{ files: File[]; skipped: string[] }> => {
    const JSZip = (await import('jszip')).default;
    const zip = await JSZip.loadAsync(zipFile);
    const entries = Object.values(zip.files)
      .filter((e) => !e.dir && !e.name.startsWith('__MACOSX/') && !(e.name.split('/').pop() ?? '').startsWith('.'))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    const files: File[] = [];
    const skipped: string[] = [];
    for (const e of entries) {
      const name = e.name.split('/').pop() ?? e.name;
      const ext = (name.toLowerCase().split('.').pop() ?? '');
      const type = ext === 'pdf' ? 'application/pdf'
        : (ext === 'jpg' || ext === 'jpeg') ? 'image/jpeg'
        : ext === 'png' ? 'image/png'
        : null;
      if (!type) { skipped.push(name); continue; }
      const blob = await e.async('blob');
      files.push(new File([blob], name, { type }));
    }
    return { files, skipped };
  };

  // A batch is read on the server in the background. This screen only sends it and follows its progress.
  const batchStatus = (s: string): BatchRowStatus => s.toLowerCase() as BatchRowStatus;

  const finishServerBatch = (job: { invoices: Invoice[]; files: { status: string; name: string; detail: string | null; invoiceIds?: string[] }[] }, zipNotes: string[]) => {
    setBatchProgress(null);
    setBatchLive([]);
    setBatchLiveInvoices([]);
    setUploading(false);
    // One row per invoice number (the same number twice in a batch counts once)
    const byNumber = new Map<string, Invoice>();
    for (const inv of job.invoices) if (!byNumber.has(inv.invoiceNumber)) byNumber.set(inv.invoiceNumber, inv);
    const notes: string[] = [...zipNotes];
    for (const f of job.files) {
      if (f.status === 'FAILED') notes.push(`Failed: ${f.name}: ${f.detail ?? 'not saved'}`);
      else if (f.status === 'SAVED' && f.detail?.includes('not saved')) notes.push(`${f.name}: ${f.detail}`);
    }
    // Files whose invoice is already in the table above are not repeated here
    const skipped = job.files
      .filter((f) => (f.status === 'SKIPPED' || f.status === 'DUPLICATE') && !(f.invoiceIds?.length))
      .map((f) => `${f.name} (${f.detail ?? 'already on file'})`);
    // Files whose invoice was already saved (same file uploaded again) are counted, not read again
    const alreadySaved = job.files.filter((f) => f.status === 'SKIPPED').length;
    // Newest first (by the time each invoice was saved)
    const newestFirst = [...byNumber.values()].sort((a, b) => String((b as { createdAt?: string }).createdAt ?? '').localeCompare(String((a as { createdAt?: string }).createdAt ?? '')));
    const abstract = { invoices: newestFirst, notes, skipped, alreadySaved };
    setBatchDone(abstract);
    setLastAbstract(abstract);
    if (clientId) void loadInvoices(clientId);
  };

  // Polls a server batch every 2 seconds until it is done. Closing the page does not stop the server.
  const followServerBatch = (jobId: string, zipNotes: string[]) => {
    const tick = async () => {
      try {
        const res = await fetch(`/api/uploads/${jobId}`, { cache: 'no-store' });
        if (!res.ok) throw new Error(`status ${res.status}`);
        const job = await res.json();
        // Start times: the first poll that sees a file reading starts its clock.
        const now = Date.now();
        job.files.forEach((f: { name: string; status: string }) => {
          if (f.status === 'READING' && !fileStartRef.current.has(f.name)) fileStartRef.current.set(f.name, now);
        });
        const done = job.files.filter((f: { status: string }) => f.status !== 'WAITING' && f.status !== 'READING').length;
        const reading = job.files.find((f: { status: string }) => f.status === 'READING');
        const readingFor = reading ? fmtElapsed(now - (fileStartRef.current.get(reading.name) ?? now)) : '';
        setBatchLive(job.files.map((f: { name: string; status: string; detail: string | null }) => {
          const started = f.status === 'READING' ? fileStartRef.current.get(f.name) : undefined;
          const detail = started !== undefined
            ? [f.detail, fmtElapsed(now - started)].filter(Boolean).join(' · ')
            : (f.detail ?? undefined);
          return { name: f.name, status: batchStatus(f.status), detail: detail || undefined };
        }));
        setBatchLiveInvoices(job.invoices);
        // Time left: average time per finished file so far, times the files still to do.
        const elapsedBatch = now - batchStartRef.current;
        const left = done > 0 ? Math.round((elapsedBatch / done) * (job.files.length - done) / 60000) : null;
        const leftText = left === null ? '' : left < 1 ? ' · under a minute left' : ` · about ${left} min left`;
        setBatchProgress(reading
          ? `${done + 1} of ${job.files.length}: ${reading.name} · ${readingFor} running${leftText}`
          : `${done} of ${job.files.length}${leftText}`);
        if (job.status === 'MAPPING') setBatchProgress('Matching items to the item list…');
        if (job.status === 'DONE') return finishServerBatch(job, zipNotes);
      } catch {
        // A failed check is tried again on the next tick
      }
      setTimeout(tick, 2000);
    };
    void tick();
  };

  const startServerBatch = async (jobs: File[][], zipNotes: string[], shas: (string | null)[]) => {
    if (!clientId) return;
    setBatchDone(null);
    batchStartRef.current = Date.now();
    fileStartRef.current = new Map();
    setUploading(true);
    setUploadError(null);
    setBatchLive(jobs.map((j) => ({ name: j.map((f) => f.name).join(', '), status: 'waiting' as BatchRowStatus })));
    setBatchLiveInvoices([]);
    setBatchProgress(`0 of ${jobs.length}`);
    try {
      const rows = await Promise.all(
        jobs.map(async (job, i) => ({
          name: job.map((f) => f.name).join(', '),
          sha256: shas[i],
          parts: await Promise.all(job.map(async (file) => ({ base64: await fileToBase64(file), mimeType: file.type }))),
        })),
      );
      const res = await fetch('/api/uploads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientId, rows }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Upload failed');
      followServerBatch(data.jobId, zipNotes);
    } catch (err) {
      setUploading(false);
      setBatchLive([]);
      setBatchProgress(null);
      setUploadError(err instanceof Error ? err.message : 'Upload failed');
    }
  };

  // If a batch is still being read when the page opens (for example after a reload), follow it
  useEffect(() => {
    if (!clientId) return;
    fetch('/api/uploads', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => {
        if (d.jobId) {
          setUploading(true);
          followServerBatch(d.jobId, []);
        }
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId]);

  const handleFiles = async (incoming: File[]) => {
    if (!clientId) { setUploadError('No client selected'); return; }
    if (incoming.length === 0) return;

    // A zip is opened here; every PDF or photo inside it becomes its own invoice.
    const zipNotes: string[] = [];
    const fromZip = new Set<File>();
    const isZip = (f: File) => f.name.toLowerCase().endsWith('.zip') || f.type === 'application/zip' || f.type === 'application/x-zip-compressed';
    const fileList: File[] = [];
    for (const f of incoming) {
      if (!isZip(f)) { fileList.push(f); continue; }
      try {
        const opened = await expandZip(f);
        opened.files.forEach((x) => { fromZip.add(x); fileList.push(x); });
        if (opened.skipped.length > 0) zipNotes.push(`${f.name}: skipped (not a PDF or photo): ${opened.skipped.join(', ')}`);
        if (opened.files.length === 0) zipNotes.push(`${f.name}: no PDF or photo found`);
      } catch {
        zipNotes.push(`${f.name}: could not be opened (not a valid zip file)`);
      }
    }
    if (fileList.length === 0) {
      setUploadError(zipNotes.join('\n') || 'Nothing to upload');
      return;
    }

    // Each PDF, Excel file or zipped file already is its own invoice, so it is sent alone, one after
    // another. Photos selected together (not from a zip) still go as one multi-page invoice, as before.
    const isPages = (f: File) => f.type === 'application/pdf' || f.type === XLSX_MIME || fromZip.has(f);
    const jobs: File[][] = fileList.filter(isPages).map((f) => [f]);
    const images = fileList.filter((f) => !isPages(f));
    if (images.length > 0) jobs.push(images);

    // A batch (zip or several files) is read on the server in the background; this screen follows it
    if (jobs.length > 1) {
      const shas = await Promise.all(jobs.map(async (job) => (job.length === 1 && isPages(job[0]) ? sha256Hex(job[0]) : null)));
      await startServerBatch(jobs, zipNotes, shas);
      return;
    }

    const saved: string[] = [];
    const failed: string[] = [];
    const skipped: string[] = [];
    let skipAll = false;
    const collected: Invoice[] = [];
    let stoppedAt = -1;

    // Show every file of a multi-file upload at once; each row changes as its file is handled
    const setRow = (index: number, status: BatchRowStatus, detail?: string) =>
      setBatchLive((rows) => rows.map((r, k) => (k === index ? { ...r, status, detail } : r)));
    if (jobs.length > 1) {
      setBatchLive(jobs.map((j) => ({ name: j.map((f) => f.name).join(', '), status: 'waiting' as BatchRowStatus })));
      setBatchLiveInvoices([]);
    }

    // Fingerprint each single-file job; files already saved are skipped without being read again
    const fileHashes = new Map<File, string>();
    for (const job of jobs) {
      if (job.length === 1 && isPages(job[0])) fileHashes.set(job[0], await sha256Hex(job[0]));
    }
    let knownHashes = new Set<string>();
    if (fileHashes.size > 0) {
      try {
        const res = await fetch('/api/invoices/known-files', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ clientId, hashes: [...fileHashes.values()] }),
        });
        const data = await res.json();
        if (res.ok && Array.isArray(data.known)) knownHashes = new Set<string>(data.known);
      } catch {
        // If the check fails, every file is read as before
      }
    }
    for (let i = 0; i < jobs.length; i++) {
      const job = jobs[i];
      const label = job.map((f) => f.name).join(', ');
      if (jobs.length > 1) setBatchProgress(`${i + 1} of ${jobs.length}: ${label}`);
      const fileHash = fileHashes.get(job[0]);
      if (fileHash && knownHashes.has(fileHash)) {
        skipped.push(`${label} (already saved)`);
        if (jobs.length > 1) setRow(i, 'skipped', 'already saved');
        continue;
      }
      if (jobs.length > 1) setRow(i, 'reading');
      const files = await Promise.all(
        job.map(async (file) => ({ base64: await fileToBase64(file), mimeType: file.type })),
      );
      const countBefore = collected.length;
      const result = await submitExtract(files, label, false, collected, skipAll);
      if (jobs.length > 1) setBatchLiveInvoices([...collected]);
      if (result === null) {
        if (jobs.length > 1) setRow(i, 'saved');
        saved.push(label);
        // One invoice from this file: record its fingerprint so a re-upload skips it
        if (fileHash && collected.length === countBefore + 1) {
          const saved1 = collected[collected.length - 1];
          void fetch(`/api/invoices/${saved1.id}/fingerprint`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sha256: fileHash }),
          });
        }
      } else if (result === 'duplicate') {
        if (jobs.length === 1) {
          // One file: the prompt is open and the user confirms or cancels it there, as before
          stoppedAt = i;
          break;
        }
        if (skipAll) {
          skipped.push(label);
          recordFingerprint(lastDuplicateId.current, fileHash);
          if (jobs.length > 1) setRow(i, 'skipped', 'duplicate');
          continue;
        }
        const dupId = lastDuplicateId.current;
        // Batch: wait for the user's choice on this duplicate, then carry on with the rest
        if (jobs.length > 1) setRow(i, 'duplicate', 'waiting for your choice');
        const choice = await new Promise<'cancel' | 'skipOne' | 'skipAll'>((resolve) => {
          duplicateResolver.current = resolve;
          setDuplicateInBatch(true);
        });
        if (choice === 'cancel') {
          stoppedAt = i;
          break;
        }
        if (choice === 'skipAll') skipAll = true;
        skipped.push(label);
        recordFingerprint(dupId, fileHash);
        if (jobs.length > 1) setRow(i, 'skipped', 'duplicate');
        continue;
      } else {
        failed.push(`${label}: ${result}`);
        if (jobs.length > 1) setRow(i, 'failed', result);
      }
    }

    setBatchProgress(null);
    setBatchLive([]);
    setBatchLiveInvoices([]);
    // One row per invoice number (the same number twice in a batch counts once)
    const byNumber = new Map<string, Invoice>();
    for (const inv of collected) if (!byNumber.has(inv.invoiceNumber)) byNumber.set(inv.invoiceNumber, inv);
    const batchInvoices = [...byNumber.values()];
    if ((jobs.length > 1 || batchInvoices.length > 1) && batchInvoices.length > 0) {
      const notes: string[] = [...zipNotes];
      for (const x of failed) notes.push(`Failed: ${x}`);
      if (stoppedAt >= 0) {
        const notSaved = jobs.slice(stoppedAt).map((j) => j.map((f) => f.name).join(', '));
        notes.push(`Stopped at a duplicate. Upload these again after you confirm or cancel it: ${notSaved.join('; ')}`);
      }
      const abstract = { invoices: batchInvoices, notes, skipped };
      setBatchAbstract(abstract);
      setLastAbstract(abstract);
      return;
    }
    if (jobs.length > 1 || zipNotes.length > 0 || skipped.length > 0) {
      // One file that was already saved (same fingerprint): say so, instead of staying silent
      const onlyAlreadySaved = jobs.length === 1 && saved.length === 0 && skipped.length > 0;
      const parts: string[] = onlyAlreadySaved
        ? [`${jobs[0][0].name} is already in the system, so it was not read again.`]
        : [`${saved.length} of ${jobs.length} upload(s) saved.`];
      if (zipNotes.length > 0) parts.push(`From the zip:\n${zipNotes.map((x) => `• ${x}`).join('\n')}`);
      if (failed.length > 0) parts.push(`Failed:\n${failed.map((x) => `• ${x}`).join('\n')}`);
      if (skipped.length > 0 && !onlyAlreadySaved) parts.push(`Skipped, already in the system:\n${skipped.map((x) => `• ${x}`).join('\n')}`);
      if (stoppedAt >= 0) {
        const notSaved = jobs.slice(stoppedAt).map((j) => `• ${j.map((f) => f.name).join(', ')}`);
        parts.push(`Stopped at a duplicate. After you confirm or cancel it, upload these again:\n${notSaved.join('\n')}`);
      }
      if (failed.length > 0 || stoppedAt >= 0) setUploadError(parts.join('\n'));
      else window.alert(parts.join('\n'));
    }
  };

  // Batch duplicate prompt: the waiting batch takes the choice. The single-file prompt works as before.
  const chooseDuplicate = (choice: 'cancel' | 'skipOne' | 'skipAll') => {
    setDuplicateInfo(null);
    setPendingUpload(null);
    setDuplicateInBatch(false);
    const resolve = duplicateResolver.current;
    duplicateResolver.current = null;
    resolve?.(choice);
  };

  const confirmDuplicateUpload = async () => {
    if (!pendingUpload) return;
    setDuplicateInfo(null);
    await submitExtract(pendingUpload.files, pendingUpload.fileName, true);
    setPendingUpload(null);
  };

  const cancelDuplicateUpload = () => {
    if (duplicateResolver.current) return chooseDuplicate('cancel');
    setDuplicateInfo(null);
    setPendingUpload(null);
  };

  // ---- Local vendors: manual PO matching ----
  type PoOpt = { poLineId: string; poNumber: string; poDate?: string | null; poLineNo: number; itemDescription: string | null; rate: string; openQty: number; suggested?: boolean };
  const [poOptions, setPoOptions] = useState<Record<string, PoOpt[]>>({});
  const [poPick, setPoPick] = useState<Record<string, string>>({});
  const [poBusy, setPoBusy] = useState<string | null>(null);
  const [poPanel, setPoPanel] = useState<{ invoiceId: string; lineId: string } | null>(null);
  const [poSearch, setPoSearch] = useState('');
  const [imgThumb, setImgThumb] = useState(false);
  const [markBusy, setMarkBusy] = useState(false);
  const loadPoOptions = async (invoiceId: string, lineId: string) => {
    setPoBusy(lineId);
    try {
      const res = await fetch(`/api/invoices/${invoiceId}/lines/${lineId}/po-options`, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) { window.alert(data.error || 'Could not load PO lines'); return; }
      setPoOptions((prev) => ({ ...prev, [lineId]: data.options ?? [] }));
    } finally {
      setPoBusy(null);
    }
  };
  const matchPo = async (invoiceId: string, lineId: string, poLineId: string) => {
    setPoBusy(lineId);
    try {
      const res = await fetch(`/api/invoices/${invoiceId}/lines/${lineId}/po-match`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ poLineId }),
      });
      const data = await res.json();
      if (!res.ok) { window.alert(data.error || 'Could not match this line'); return; }
      setSelected(data.invoice);
      setPoOptions((prev) => { const next = { ...prev }; delete next[lineId]; return next; });
    } finally {
      setPoBusy(null);
    }
  };
  const unmatchPo = async (invoiceId: string, lineId: string) => {
    if (!window.confirm('Remove the PO match for this line?')) return;
    setPoBusy(lineId);
    try {
      const res = await fetch(`/api/invoices/${invoiceId}/lines/${lineId}/po-match`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) { window.alert(data.error || 'Could not remove the match'); return; }
      setSelected(data.invoice);
    } finally {
      setPoBusy(null);
    }
  };
  const markLocal = async (vendorId: string) => {
    if (!window.confirm('Mark this vendor as local (no OEM part numbers)? It will be sent to the ERP vendor master.')) return;
    setMarkBusy(true);
    try {
      const res = await fetch(`/api/vendors/${vendorId}/local`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) { window.alert(`${data.error ?? 'Could not mark vendor'}${data.detail ? ': ' + JSON.stringify(data.detail) : ''}`); }
      if (data.vendor) {
        setSelected((prev) => prev && prev.vendor ? { ...prev, vendor: { ...prev.vendor, vendorType: 'LOCAL', vendorCode: data.vendor.vendorCode } } : prev);
      }
    } finally {
      setMarkBusy(false);
    }
  };
  const syncPos = async (vendorId?: string) => {
    const res = await fetch(`/api/po/sync${vendorId ? `?vendorId=${encodeURIComponent(vendorId)}` : ''}`, { method: 'POST' });
    const data = await res.json();
    if (!res.ok) { window.alert(data.error || 'PO sync failed'); return; }
    window.alert(data.note ? `${data.note}` : `PO sync done for this vendor: ${data.posSaved} PO(s), ${data.linesSaved} line(s), ${data.linesClosed} closed.`);
  };

  const [lineChoice, setLineChoice] = useState<Record<string, string>>({});
  // Find-item window for lines not in the item master: live search as you type, with filters
  const [itemModal, setItemModal] = useState<{ invoiceId: string; lineId: string; printedCode: string; description: string } | null>(null);
  const [itemQuery, setItemQuery] = useState('');
  const [itemScope, setItemScope] = useState<'all' | 'code' | 'desc'>('all');
  const [itemResults, setItemResults] = useState<{ internalCode: string; internalDesc: string; partNos: string[]; make: string | null; vehicle: string | null; pendingQty: number; pendingPos: string[] }[]>([]);
  const [itemSearching, setItemSearching] = useState(false);
  const itemReq = useRef(0);
  useEffect(() => {
    if (!itemModal) return;
    const q = itemQuery.trim();
    if (q.length < 2) { setItemResults([]); setItemSearching(false); return; }
    const id = ++itemReq.current;
    setItemSearching(true);
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/items/search?invoiceId=${encodeURIComponent(itemModal.invoiceId)}&q=${encodeURIComponent(q)}&scope=${itemScope}`);
        const data = await res.json();
        if (id !== itemReq.current) return; // a newer search has started
        setItemResults(res.ok ? (data.items ?? []) : []);
      } catch {
        if (id === itemReq.current) setItemResults([]);
      } finally {
        if (id === itemReq.current) setItemSearching(false);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [itemQuery, itemScope, itemModal]);
  const openItemModal = (invoiceId: string, li: { id: string; vendorItemCode?: string | null; description?: string | null }) => {
    setItemQuery('');
    setItemScope('all');
    setItemResults([]);
    setItemModal({ invoiceId, lineId: li.id, printedCode: li.vendorItemCode || '', description: li.description || '' });
  };
  const closeItemModal = () => setItemModal(null);
  const [grpoModal, setGrpoModal] = useState<{ invoiceId: string; invoiceNumber: string; check: any | null; error: string | null; pushing?: boolean; result?: any } | null>(null);
  const openGrpo = async (inv: Invoice) => {
    setGrpoModal({ invoiceId: inv.id, invoiceNumber: inv.invoiceNumber, check: null, error: null });
    try {
      const res = await fetch(`/api/invoices/${inv.id}/grpo`, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Check failed');
      setGrpoModal({ invoiceId: inv.id, invoiceNumber: inv.invoiceNumber, check: data, error: null });
    } catch (e: any) {
      setGrpoModal({ invoiceId: inv.id, invoiceNumber: inv.invoiceNumber, check: null, error: e?.message || 'Check failed' });
    }
  };
  const pushGrpo = async () => {
    if (!grpoModal) return;
    setGrpoModal({ ...grpoModal, pushing: true, error: null });
    try {
      const res = await fetch(`/api/invoices/${grpoModal.invoiceId}/grpo`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const points = Array.isArray(data.openPoints) && data.openPoints.length ? ` ${data.openPoints.join('; ')}` : '';
        setGrpoModal((m) => (m ? { ...m, pushing: false, error: `${data.error || 'Push failed'}${points}` } : m));
        return;
      }
      setGrpoModal((m) => (m ? { ...m, pushing: false, result: data } : m));
    } catch (e: any) {
      setGrpoModal((m) => (m ? { ...m, pushing: false, error: 'Could not reach the server. Check in SAP before trying again.' } : m));
    }
  };
  const chooseItem = (it: { internalCode: string; internalDesc: string }) => {
    if (!itemModal) return;
    const m = itemModal;
    setItemModal(null);
    confirmLine(m.invoiceId, m.lineId, it.internalCode, it.internalDesc);
  };
  const [confirmBusy, setConfirmBusy] = useState<string | null>(null);
  const confirmLine = async (invoiceId: string, lineId: string, internalCode: string, internalDesc?: string) => {
    setConfirmBusy(lineId);
    try {
      const res = await fetch(`/api/invoices/${invoiceId}/lines/${lineId}/confirm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ internalCode, internalDesc }),
      });
      const data = await res.json();
      if (!res.ok) {
        window.alert(data.error || 'Could not confirm this item');
        return;
      }
      setSelected(data.invoice);
    } catch (err) {
      window.alert(err instanceof Error ? err.message : 'Could not confirm this item');
    } finally {
      setConfirmBusy(null);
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

  if (user?.role === 'SCANNER') return null;

  return (
    <>
      <SupportWidget
        role={user?.role}
        clientId={user?.clientId}
        clientName={user?.clientName}
        userName={user?.name}
        userEmail={user?.email}
      />
      <Header
        clientName={user?.role === 'SUPER_ADMIN' ? clients.find((c) => c.id === clientId)?.name : user?.clientName ?? undefined}
        userName={user?.name}
        isAdmin={user?.role === 'SUPER_ADMIN' || user?.role === 'CLIENT_ADMIN'}
        showPlan={!!user && user.role !== 'SUPER_ADMIN'}
      />
      <div className="container">
        {user && user.role !== 'SUPER_ADMIN' && (user.clientStatus === 'ACTIVE' || user.subscriptionOverride) && (
          <div style={{ background: '#f2f6fb', border: '1px solid #d5e0ee', borderRadius: 8, padding: '10px 14px', fontSize: 13, marginBottom: 16, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span>
              Plan: <strong>{user.planTier ? planLabel(user.planTier) : '—'}</strong>
              {user.subscriptionOverride
                ? ` · Complimentary access${user.overrideEndsAt ? ` · ${fmtDate(user.currentPeriodStart)} to ${fmtDate(user.overrideEndsAt)}` : ''}`
                : user.currentPeriodEnd
                  ? ` · ${user.currentPeriodStart ? `${fmtDate(user.currentPeriodStart)} to ` : 'Expires '}${fmtDate(user.currentPeriodEnd)} (${daysLeft(user.currentPeriodEnd)} day${daysLeft(user.currentPeriodEnd) === 1 ? '' : 's'} left)`
                  : ''}
            </span>
            <a href="/billing" style={{ fontWeight: 600 }}>Plan &amp; renewal &rarr;</a>
          </div>
        )}
        {(() => {
          // No reminder during complimentary access; only paid periods get one.
          if (!user || user.role === 'SUPER_ADMIN' || user.clientStatus !== 'ACTIVE' || user.subscriptionOverride) return null;
          const end = user.currentPeriodEnd;
          if (!end) return null;
          const ended = new Date(end).getTime() <= Date.now();
          if (ended && !user.subscriptionOverride) {
            return (
              <div style={{ background: '#fdeaea', border: '1px solid #f0bcbc', borderRadius: 8, padding: '10px 14px', fontSize: 13, marginBottom: 16, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <span>Your plan ended on <strong>{fmtDate(end)}</strong>. The account is <strong>read-only</strong> (view and export only) until you renew.</span>
                <a href="/billing" style={{ fontWeight: 600 }}>Renew now &rarr;</a>
              </div>
            );
          }
          const left = daysLeft(end);
          if (left > REMINDER_DAYS) return null;
          return (
            <div style={{ background: '#fff6e5', border: '1px solid #f1d59b', borderRadius: 8, padding: '10px 14px', fontSize: 13, marginBottom: 16, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span>
                {user.subscriptionOverride ? 'Complimentary access ends' : 'Your plan ends'} on <strong>{fmtDate(end)}</strong> ({left} day{left === 1 ? '' : 's'} left).
                Please subscribe to continue uploading after that date.
              </span>
              <a href="/billing" style={{ fontWeight: 600 }}>Plan &amp; payment &rarr;</a>
            </div>
          );
        })()}
        {user?.clientStatus === 'TRIAL' && (
          <div style={{ background: '#eef5ff', border: '1px solid #bcd6f5', borderRadius: 8, padding: '10px 14px', fontSize: 13, marginBottom: 16, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>Free trial — {daysLeft(user.trialEndsAt)} day{daysLeft(user.trialEndsAt) === 1 ? '' : 's'} left, full access.</span>
            <a href="/billing" style={{ fontWeight: 600 }}>Subscribe &rarr;</a>
          </div>
        )}
        {user?.clientStatus === 'GRACE_PERIOD' && (
          <div style={{ background: '#fff6e5', border: '1px solid #f1d59b', borderRadius: 8, padding: '10px 14px', fontSize: 13, marginBottom: 16, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>Trial ended — read-only for {daysLeft(user.graceEndsAt)} more day{daysLeft(user.graceEndsAt) === 1 ? '' : 's'}. Subscribe to keep uploading.</span>
            <a href="/billing" style={{ fontWeight: 600 }}>Subscribe &rarr;</a>
          </div>
        )}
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
              accept="image/*,application/pdf,.xlsx,.zip,application/zip"
              onChange={(e) => { const files = Array.from(e.target.files ?? []); if (files.length) handleFiles(files); e.target.value = ''; }}
            />
            {uploading ? (
              <div><span className="spinner" style={{ borderTopColor: 'var(--amber)', borderColor: 'rgba(217,119,6,0.25)' }} /> &nbsp;{batchProgress ? `Extracting ${batchProgress}` : 'Extracting invoice — this can take up to 30 seconds…'}</div>
            ) : (
              <>
                <div style={{ fontSize: 15, fontWeight: 600 }}>Drop an invoice here, or click to browse</div>
                <div style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 4 }}>
                  A multi-page PDF, or select/drop several photos (one per page) for the same invoice. Or a .zip with several PDFs or photos, one invoice each
                </div>
              </>
            )}
          </div>
          {batchLive.length > 0 && (() => {
            const t = invoiceTotals(batchLiveInvoices);
            const label: Record<BatchRowStatus, string> = { waiting: 'Waiting', reading: 'Reading…', saved: 'Saved', skipped: 'Skipped', failed: 'Failed', duplicate: 'Duplicate' };
            const colour: Record<BatchRowStatus, string> = { waiting: 'var(--text-muted)', reading: 'var(--amber)', saved: '#067647', skipped: 'var(--text-muted)', failed: '#b42318', duplicate: '#b42318' };
            return (
              <div style={{ marginTop: 12, fontSize: 14 }}>
                <div style={{ fontWeight: 600 }}>
                  So far: {batchLiveInvoices.length} invoice(s) saved · {t.lines} item lines · ₹{fmtInr(t.amount)}
                </div>
                {batchLiveInvoices.length > 0 && (
                  <div style={{ marginTop: 6 }}>
                    <AbstractTable invoices={batchLiveInvoices} compact />
                  </div>
                )}
                <div style={{ maxHeight: 280, overflowY: 'auto', marginTop: 10 }}>
                  {batchLive.map((r, k) => (
                    <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '4px 0', borderBottom: '1px solid #eaecf0' }}>
                      <span style={{ wordBreak: 'break-all' }}>{k + 1}. {r.name}</span>
                      <span style={{ whiteSpace: 'nowrap', color: colour[r.status] }}>
                        {label[r.status]}{r.detail ? ` — ${r.detail}` : ''}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })()}
          {batchDone && (() => {
            const t = invoiceTotals(batchDone.invoices);
            return (
              <div style={{ marginTop: 14, fontSize: 14 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                  <div style={{ fontWeight: 600 }}>
                    Upload finished: {batchDone.invoices.length} invoice(s) · {t.lines} item lines · ₹{fmtInr(t.amount)}
                  </div>
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => setBatchDone(null)}>Clear list</button>
                </div>
                {batchDone.notes.length > 0 && (
                  <div style={{ fontSize: 13, color: '#b42318', margin: '8px 0' }}>
                    {batchDone.notes.map((n, i) => <div key={i}>• {n}</div>)}
                  </div>
                )}
                {batchDone.alreadySaved > 0 && (
                  <div style={{ fontSize: 14, fontWeight: 700, color: '#b42318', margin: '8px 0' }}>
                    {batchDone.alreadySaved} file(s) were already saved, so they were not read again. Their invoices are in the list below.
                  </div>
                )}
                {batchDone.skipped.length > 0 && (
                  <div style={{ fontSize: 13, color: '#667085', margin: '8px 0' }}>
                    <strong>Skipped, already in the system ({batchDone.skipped.length}):</strong>
                    <ol style={{ margin: '4px 0 0', paddingLeft: 22 }}>
                      {batchDone.skipped.map((s, i) => <li key={i}>{s}</li>)}
                    </ol>
                  </div>
                )}
                <div style={{ marginTop: 8 }}>
                  <AbstractTable invoices={batchDone.invoices} compact />
                </div>
              </div>
            );
          })()}
          {uploadError && <div style={{ color: 'var(--danger)', marginTop: 12, fontSize: 14 }}>{uploadError}</div>}
          <div style={{ textAlign: 'center', marginTop: 10 }}>
            <a href="/lr" className="btn btn-outline btn-sm">Lorry receipts (freight)</a>
          </div>
          <div style={{ textAlign: 'center', marginTop: 14, display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-outline btn-sm" onClick={openScanFlow}>
              📷 Or scan with camera instead
            </button>
            {lastAbstract && (
              <button type="button" className="btn btn-outline btn-sm" onClick={() => setBatchAbstract(lastAbstract)}>
                Last abstract ({lastAbstract.invoices.length} invoice{lastAbstract.invoices.length === 1 ? '' : 's'})
              </button>
            )}
          </div>
        </div>

        <div className="card" style={{ display: 'flex', flexWrap: 'wrap', gap: 20, alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap' }}>
            <div><span style={{ fontSize: 12, color: 'var(--text-muted)' }}>Imported</span><div style={{ fontWeight: 700, fontSize: 18 }}>{(summary.EXTRACTED ?? 0) + (summary.PENDING_REVIEW ?? 0) + (summary.APPROVED ?? 0) + (summary.REJECTED ?? 0) + (summary.EXPORTED ?? 0)}</div></div>
            <div><span style={{ fontSize: 12, color: 'var(--text-muted)' }}>Yet to Approve</span><div style={{ fontWeight: 700, fontSize: 18 }}>{summary.PENDING_REVIEW ?? 0}</div></div>
            <div><span style={{ fontSize: 12, color: 'var(--text-muted)' }}>Approved</span><div style={{ fontWeight: 700, fontSize: 18 }}>{summary.APPROVED ?? 0}</div></div>
            <div><span style={{ fontSize: 12, color: 'var(--text-muted)' }}>Exported</span><div style={{ fontWeight: 700, fontSize: 18 }}>{summary.EXPORTED ?? 0}</div></div>
          </div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <button className="btn btn-sm btn-outline" disabled={itemSyncBusy} onClick={syncItemsNow} title={itemSyncResult ? `Last sync ${new Date(itemSyncResult.finishedAt).toLocaleString('en-IN')}` : 'Pull the ERP item list now'}>
              {itemSyncBusy ? 'Syncing items…' : 'Sync items now'}
            </button>
            {itemSyncResult && (
              <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                Read {itemSyncResult.itemsRead} · added {itemSyncResult.added} · descriptions updated {itemSyncResult.descriptionsUpdated}
                {itemSyncResult.conflicts.length > 0 ? ` · ${itemSyncResult.conflicts.length} to review` : ''}
              </span>
            )}
            {itemSyncError && <span style={{ fontSize: 12, color: '#b42318' }}>{itemSyncError}</span>}
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="btn-outline btn btn-sm">
              <option value="ALL">All statuses</option>
              <option value="EXTRACTED">Extracted</option>
              <option value="PENDING_REVIEW">Pending Review</option>
              <option value="APPROVED">Approved</option>
              <option value="REJECTED">Rejected</option>
              <option value="EXPORTED">Exported</option>
            </select>
            <button
              type="button"
              className={warnOnly ? 'btn btn-sm' : 'btn btn-outline btn-sm'}
              onClick={() => setWarnOnly((v) => !v)}
              title="Show only invoices that have warnings (⚠)"
            >
              ⚠ With warnings{warnOnly ? ' (on)' : ''}
            </button>
            <input
              type="date"
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              className="btn-outline btn btn-sm"
            />
            {(statusFilter !== 'ALL' || dateFilter) && (
              <button type="button" className="btn btn-outline btn-sm" onClick={() => { setStatusFilter('ALL'); setDateFilter(''); }}>
                Clear
              </button>
            )}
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

        {grpoModal && (
          <div className="detail-overlay" style={{ zIndex: 60 }} onClick={() => setGrpoModal(null)}>
            <div className="detail-panel" style={{ maxWidth: 720, width: '92vw' }} onClick={(e) => e.stopPropagation()}>
              <h3 style={{ marginTop: 0 }}>Push to draft GRPO · {grpoModal.invoiceNumber}</h3>
              {grpoModal.error && <div style={{ color: '#b42318', marginBottom: 12 }}>{grpoModal.error}</div>}
              {!grpoModal.check && !grpoModal.error && <div style={{ color: 'var(--text-muted)' }}>Checking…</div>}
              {grpoModal.check && (
                <>
                  <div style={{ fontWeight: 600, marginBottom: 10, color: grpoModal.check.ok ? '#067647' : '#b42318' }}>
                    {grpoModal.check.ok ? 'All checks passed.' : 'Fix these before the push can go ahead:'}
                  </div>
                  {grpoModal.check.headerErrors.length > 0 && (
                    <ul style={{ marginTop: 0 }}>
                      {grpoModal.check.headerErrors.map((e: string) => <li key={e}>{e}</li>)}
                    </ul>
                  )}
                  {grpoModal.check.lines.some((l: any) => l.errors.length > 0) && (
                    <ul>
                      {grpoModal.check.lines.filter((l: any) => l.errors.length > 0).map((l: any, i: number) => (
                        <li key={i}>Line {l.lineNo ?? '–'} {l.vendorItemCode ? `(${l.vendorItemCode})` : ''}: {l.errors.join('; ')}</li>
                      ))}
                    </ul>
                  )}
                  <div style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 12 }}>{grpoModal.check.pushNote}</div>
                </>
              )}
              <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 18 }}>
                {grpoModal.result ? (
                  <div style={{ color: '#067647', fontWeight: 600 }}>
                    Draft created in SAP. DocNum {grpoModal.result.docNum}
                  </div>
                ) : (
                  <button className="btn btn-primary" disabled={!grpoModal.check || !!grpoModal.pushing} onClick={pushGrpo}>
                    {grpoModal.pushing ? 'Sending to SAP…' : 'Push to SAP as draft GRPO'}
                  </button>
                )}
                <button className="btn btn-outline" onClick={() => setGrpoModal(null)}>Close</button>
              </div>
            </div>
          </div>
        )}
        {itemModal && (
          <div className="detail-overlay" style={{ zIndex: 60 }} onClick={closeItemModal}>
            <div
              className="detail-panel"
              style={{ maxWidth: 1100, width: '95vw' }}
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => { if (e.key === 'Escape') closeItemModal(); }}
            >
              <h3 style={{ marginTop: 0 }}>Find item in item master</h3>
              <div style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 14 }}>
                Printed code <strong style={{ fontFamily: 'monospace' }}>{itemModal.printedCode || '—'}</strong>
                {itemModal.description ? <> · {itemModal.description}</> : null}
              </div>
              <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
                <input
                  autoFocus
                  type="search"
                  value={itemQuery}
                  onChange={(e) => setItemQuery(e.target.value)}
                  placeholder="Item code, description or vendor code. Several words: all must match"
                  style={{ flex: 1, minWidth: 240 }}
                />
                <div style={{ display: 'flex', border: '1px solid #d0d5dd', borderRadius: 8, overflow: 'hidden' }}>
                  {([['all', 'All'], ['code', 'Item code'], ['desc', 'Description']] as const).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setItemScope(value)}
                      style={{
                        padding: '7px 12px',
                        fontSize: 13,
                        border: 0,
                        cursor: 'pointer',
                        background: itemScope === value ? '#1f2937' : '#fff',
                        color: itemScope === value ? '#fff' : '#1f2937',
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <div style={{ minHeight: 280, maxHeight: '55vh', overflowY: 'auto', border: '1px solid #eaecf0', borderRadius: 8 }}>
                {itemQuery.trim().length < 2 ? (
                  <div style={{ padding: 24, fontSize: 14, color: 'var(--text-muted)' }}>Type at least 2 characters. Results update as you type.</div>
                ) : itemResults.length === 0 ? (
                  <div style={{ padding: 24, fontSize: 14, color: 'var(--text-muted)' }}>
                    {itemSearching ? 'Searching…' : 'No item found. Try another word, or change the filter.'}
                  </div>
                ) : (
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
                    <thead>
                      <tr style={{ background: '#f9fafb', textAlign: 'left' }}>
                        <th style={{ padding: '8px 12px', fontWeight: 600 }}>Item code</th>
                        <th style={{ padding: '8px 12px', fontWeight: 600 }}>Part no.</th>
                        <th style={{ padding: '8px 12px', fontWeight: 600 }}>Description</th>
                        <th style={{ padding: '8px 12px', fontWeight: 600 }}>Make</th>
                        <th style={{ padding: '8px 12px', fontWeight: 600 }}>Vehicle</th>
                        <th style={{ padding: '8px 12px', fontWeight: 600 }}>Pending PO</th>
                        <th style={{ padding: '8px 12px' }} />
                      </tr>
                    </thead>
                    <tbody>
                      {itemResults.map((it) => (
                        <tr key={it.internalCode} style={{ borderTop: '1px solid #eaecf0' }}>
                          <td style={{ padding: '8px 12px', fontFamily: 'monospace', fontWeight: 600, whiteSpace: 'nowrap' }}>{it.internalCode}</td>
                          <td style={{ padding: '8px 12px', fontFamily: 'monospace', whiteSpace: 'nowrap' }}>{it.partNos.join(', ') || '—'}</td>
                          <td style={{ padding: '8px 12px' }}>{it.internalDesc}</td>
                          <td style={{ padding: '8px 12px' }}>{it.make || '—'}</td>
                          <td style={{ padding: '8px 12px' }}>{it.vehicle || '—'}</td>
                          <td style={{ padding: '8px 12px', whiteSpace: 'nowrap' }}>
                            {it.pendingQty > 0 ? (
                              <>
                                <strong>{it.pendingQty}</strong>
                                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>PO {it.pendingPos.join(', ')}</div>
                              </>
                            ) : '—'}
                          </td>
                          <td style={{ padding: '8px 12px', textAlign: 'right' }}>
                            <button className="btn btn-primary btn-sm" disabled={confirmBusy === itemModal.lineId} onClick={() => chooseItem(it)}>
                              Select
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 14 }}>
                <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  {itemResults.length > 0 ? `${itemResults.length} match${itemResults.length === 1 ? '' : 'es'}` : ''}
                </span>
                <button className="btn btn-outline" onClick={closeItemModal}>Cancel</button>
              </div>
            </div>
          </div>
        )}

        {batchAbstract && (() => {
          const t = invoiceTotals(batchAbstract.invoices);
          return (
            <div className="detail-overlay">
              <div className="detail-panel" style={{ maxWidth: 980 }} onClick={(e) => e.stopPropagation()}>
                <h3 style={{ marginTop: 0 }}>Abstract of this upload</h3>
                <p style={{ fontSize: 14 }}>
                  The files hold <strong>{batchAbstract.invoices.length}</strong> invoice(s), with <strong>{t.lines}</strong> item lines and a total of <strong>₹{fmtInr(t.amount)}</strong>.
                </p>
                {batchAbstract.notes.length > 0 && (
                  <div style={{ fontSize: 13, color: '#b42318', margin: '8px 0' }}>
                    {batchAbstract.notes.map((n, i) => <div key={i}>• {n}</div>)}
                  </div>
                )}
                {batchAbstract.skipped.length > 0 && (
                  <div style={{ fontSize: 13, color: '#667085', margin: '8px 0' }}>
                    <strong>Skipped, already in the system ({batchAbstract.skipped.length}):</strong>
                    <ol style={{ margin: '4px 0 0', paddingLeft: 22 }}>
                      {batchAbstract.skipped.map((s, i) => <li key={i}>{s}</li>)}
                    </ol>
                  </div>
                )}
                <div style={{ maxHeight: 420, overflowY: 'auto', marginTop: 8 }}>
                  <AbstractTable invoices={batchAbstract.invoices} />
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 16 }}>
                  <button className="btn btn-primary" onClick={() => setBatchAbstract(null)}>Close</button>
                </div>
              </div>
            </div>
          );
        })()}

        {duplicateInfo && (
          <div className="detail-overlay" onClick={cancelDuplicateUpload}>
            <div className="detail-panel" style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
              <h3 style={{ marginTop: 0 }}>This invoice looks like a duplicate</h3>
              <p style={{ fontSize: 14 }}>
                Invoice <strong>{duplicateInfo.invoiceNumber}</strong> is already in the system
                {duplicateInfo.savedBy ? <> saved by <strong>{duplicateInfo.savedBy}</strong></> : null}
                (status: {STATUS_LABEL[duplicateInfo.status] ?? duplicateInfo.status}
                {duplicateInfo.totalAmount ? `, total ₹${duplicateInfo.totalAmount}` : ''}).
              </p>
              {duplicateInBatch ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 16 }}>
                  <button className="btn btn-primary" onClick={() => chooseDuplicate('skipOne')}>Skip this one and scan the rest</button>
                  <button className="btn btn-outline" onClick={() => chooseDuplicate('skipAll')}>Skip all duplicates in this upload</button>
                  <button className="btn btn-outline" onClick={cancelDuplicateUpload}>Cancel the whole upload</button>
                </div>
              ) : (
                <div style={{ display: 'flex', gap: 10, marginTop: 16 }}>
                  <button className="btn btn-primary" style={{ flex: 1 }} onClick={cancelDuplicateUpload}>Close</button>
                </div>
              )}
            </div>
          </div>
        )}

        <div style={{ display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'flex-end', marginBottom: 8, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 13, color: '#667085' }}>Draft GRPO review for</span>
          <input type="date" value={draftDate} onChange={(e) => setDraftDate(e.target.value)} />
          <button
            className="btn btn-outline btn-sm"
            onClick={() => window.open(`/api/grpo-drafts?date=${draftDate}${clientId ? `&clientId=${clientId}` : ''}`, '_blank')}
          >
            Download drafts (Markdown)
          </button>
        </div>

        <div className="card" style={{ padding: 0 }}>
          {invoices.length === 0 ? (
            <div className="empty-state">No invoices yet — upload one above to get started.</div>
          ) : (
            <div>
            <table style={{ fontSize: 13 }}>
              <thead>
                <tr>
                  <th>Invoice No</th>
                  <th>Vendor</th>
                  <th>Date</th>
                  <th>Exported</th>
                  <th>Basic (taxable)</th>
                  <th>Tax</th>
                  <th>Total</th>
                  <th>Status</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((inv) => (
                  <tr key={inv.id} className="clickable" onClick={() => setSelected(inv)}>
                    <td>
                      {inv.invoiceNumber}
                      {inv.extractedBy && (
                        <div style={{ fontSize: 11, color: inv.extractedBy.includes('Claude') ? '#7a3fb0' : '#1a73e8' }}>Read by {inv.extractedBy}{fmtReadTime(inv.extractedAt, inv.createdAt) ? ` · ${fmtReadTime(inv.extractedAt, inv.createdAt)}` : ''}</div>
                      )}
                      {inv.sourceFileName && (
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{inv.sourceFileName}</div>
                      )}
                    </td>
                    <td>{inv.vendor?.name ?? '—'}</td>
                    <td>{inv.invoiceDate ?? '—'}</td>
                    <td>{inv.exportedAt ? fmtDate(inv.exportedAt) : '—'}</td>
                    <td>{amountValue(inv.taxableAmount) > 0 ? `₹${indianNumber(amountValue(inv.taxableAmount))}` : '—'}</td>
                    <td>{lineTax(inv) > 0 ? `₹${indianNumber(lineTax(inv))}` : '—'}</td>
                    <td>{amountValue(inv.totalAmount) > 0 ? `₹${indianNumber(amountValue(inv.totalAmount))}` : '—'}</td>
                    <td>
                      <span className={`badge ${STATUS_CLASS[inv.status]}`}>{STATUS_LABEL[inv.status]}</span>
                      {inv.status !== 'EXPORTED' && warningsFor(inv).length > 0 && (
                        <span
                          title={warningsFor(inv).join('\n')}
                          style={{ marginLeft: 6, fontSize: 11, fontWeight: 700, background: '#fff6e5', color: '#9a6700', border: '1px solid #f1d59b', borderRadius: 10, padding: '1px 7px' }}
                        >
                          ⚠ {warningsFor(inv).length}
                        </span>
                      )}
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: 4 }}>
                      <button
                        className="btn btn-outline btn-sm"
                        title="Draft GRPO payload as a JSON file. Nothing is sent to the ERP."
                        onClick={(e) => { e.stopPropagation(); window.open(`/api/invoices/${inv.id}/grpo-draft`, '_blank'); }}
                      >
                        Draft JSON
                      </button>
                      {(inv.status === 'APPROVED' || inv.status === 'EXPORTED') && (
                        <button className="btn btn-outline btn-sm" onClick={(e) => { e.stopPropagation(); exportExcel(inv.id); }}>
                          Download Excel
                        </button>
                      )}
                      {(inv.status === 'APPROVED' || inv.status === 'EXPORTED') && (
                        <button className="btn btn-outline btn-sm" onClick={(e) => { e.stopPropagation(); openGrpo(inv); }}>
                          Push to draft GRPO
                        </button>
                      )}
                      {(inv.status === 'EXPORTED' || inv.status === 'REJECTED') && (
                        <button className="btn btn-danger btn-sm" onClick={(e) => { e.stopPropagation(); deleteInvoice(inv.id); }}>
                          Delete
                        </button>
                      )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          )}
          {filteredInvoices.length > PAGE_SIZE && (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 16px', fontSize: 13, color: '#667085' }}>
              <span>Showing {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, filteredInvoices.length)} of {filteredInvoices.length}</span>
              <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <button className="btn btn-outline btn-sm" disabled={safePage <= 1} onClick={() => setPage(safePage - 1)}>Previous</button>
                <span>Page {safePage} of {pageCount}</span>
                <button className="btn btn-outline btn-sm" disabled={safePage >= pageCount} onClick={() => setPage(safePage + 1)}>Next</button>
              </span>
            </div>
          )}
        </div>
      </div>
      <Footer />

      {selected && (
        <div className="detail-overlay" style={poPanel ? { right: 'auto', width: '50vw', height: '100vh', overflowY: 'auto', alignItems: 'flex-start', justifyContent: 'center' } : undefined} onClick={() => { if (!poPanel) setSelected(null); }}>
          <div className="detail-panel" style={poPanel ? { maxWidth: 'none', width: '100%' } : pageImgs.length ? { maxWidth: 1300 } : undefined} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <div>
                <h2 style={{ margin: 0 }}>Invoice {selected.invoiceNumber}</h2>
                {selected.extractedBy && (
                  <div style={{ fontSize: 11, color: selected.extractedBy.includes('Claude') ? '#7a3fb0' : '#1a73e8' }}>Read by {selected.extractedBy}{fmtReadTime(selected.extractedAt, selected.createdAt) ? ` · ${fmtReadTime(selected.extractedAt, selected.createdAt)}` : ''}</div>
                )}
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

            {user?.role === 'CLIENT_ADMIN' && (pageImgs.length > 0 || pdfId) && (
              <button
                className="btn btn-outline btn-sm"
                style={{ marginBottom: 10 }}
                onClick={async () => {
                  if (!selected) return;
                  if (!window.confirm('Delete the scanned copies of this invoice? The invoice data stays. This cannot be undone.')) return;
                  const r = await fetch(`/api/invoices/${selected.id}/images`, { method: 'DELETE' });
                  if (!r.ok) { const d = await r.json().catch(() => ({})); alert(d.error ?? 'Could not delete the scanned copies'); return; }
                  setPageImgs([]);
                  setPdfId(null);
                }}
              >
                Delete scanned copies
              </button>
            )}

            <div className={pageImgs.length && showPdf ? 'detail-split' : undefined}>
            {pageImgs.length > 0 && showPdf && (
              <div className="detail-images">
                <div className="field-label" style={{ marginBottom: 6 }}>Original scan — click to open full size</div>
                {pdfId && (
                  <>
                    <iframe
                      src={`/api/invoices/${selected.id}/images/${pdfId}#toolbar=1`}
                      title="Original PDF"
                      style={{ width: '100%', height: 640, border: '1px solid var(--border)', borderRadius: 6, marginBottom: 8, background: '#fff' }}
                    />
                  </>
                )}
                {pageImgs.map((pg) => (
                  <a key={pg.id} href={`/api/invoices/${selected.id}/images/${pg.id}`} target="_blank" rel="noreferrer" onClick={(e) => { if (imgThumb) { e.preventDefault(); setImgThumb(false); } }}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`/api/invoices/${selected.id}/images/${pg.id}`} alt={`Invoice page ${pg.pageNumber}`} style={{ width: imgThumb ? 120 : '100%', border: '1px solid var(--border)', borderRadius: 6, marginBottom: 8, cursor: 'pointer' }} />
                  </a>
                ))}
              </div>
            )}
            <div style={{ minWidth: 0 }}>
            {(() => {
              const w = warningsFor(selected);
              return w.length > 0 ? (
                <div style={{ margin: '16px 0 0', padding: '10px 14px', background: '#fff6e5', border: '1px solid #f1d59b', borderRadius: 8, fontSize: 13 }}>
                  <strong>Please check ({w.length})</strong>
                  <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                    {w.map((t, i) => <li key={i} style={{ marginBottom: 3 }}>{t}</li>)}
                  </ul>
                </div>
              ) : (
                <div style={{ margin: '16px 0 0', padding: '8px 14px', background: '#eaf7ee', border: '1px solid #b7e1c1', borderRadius: 8, fontSize: 13 }}>
                  ✓ Totals, tax and GSTIN checks passed{ownGstin ? '' : ' (add your company GSTIN to also check billing and CGST/SGST vs IGST)'}
                </div>
              );
            })()}
            {poPanel && poPanel.invoiceId === selected.id && (() => {
              const lineId = poPanel.lineId;
              const opts = poOptions[lineId] ?? [];
              const q = poSearch.trim().toLowerCase();
              const shown = opts.filter((o) => !q || `${o.poNumber} ${o.poLineNo} ${o.itemDescription ?? ''} ${o.rate}`.toLowerCase().includes(q));
              const chosen = poPick[lineId] ?? opts[0]?.poLineId;
              const inv = selected.lineItems.find((x) => x.id === lineId);
              return createPortal(
                <div style={{ position: 'fixed', top: 0, right: 0, bottom: 0, width: '50vw', zIndex: 1100, background: '#fff', boxShadow: '-4px 0 16px rgba(0,0,0,0.25)', display: 'flex', flexDirection: 'column', padding: 16, gap: 10, boxSizing: 'border-box', overflow: 'hidden' }}>
                  <div>
                    <div>
                      <div style={{ fontSize: 12, color: '#666' }}>Vendor on this invoice</div>
                      <div style={{ fontWeight: 600, fontSize: 16 }}>{selected.vendor?.name ?? '—'}{selected.vendor?.vendorCode ? ` · Dhanam code ${selected.vendor.vendorCode}` : ' · no Dhanam code yet'}</div>
                      <div style={{ fontSize: 13, marginTop: 6, padding: 8, background: '#fff8ec', borderRadius: 6 }}>
                        <strong>Invoice:</strong> date {selected.invoiceDate ?? '—'} · item {inv?.vendorItemCode ?? '—'} · qty {inv?.qty ?? '—'} · rate {inv?.rate ?? '—'}
                      </div>
                      <div style={{ fontSize: 12, color: '#666', marginTop: 4 }}>Compare the PO date and rate below with the invoice before you match.</div>
                    </div>
                    <input autoFocus placeholder="Search PO no, description, rate" value={poSearch} onChange={(e) => setPoSearch(e.target.value)} style={{ padding: 8, fontSize: 14, border: '1px solid #ccc', borderRadius: 6 }} />
                    <div style={{ overflowY: 'auto', flex: '1 1 auto', minHeight: 0, maxHeight: 'calc(100vh - 250px)', border: '1px solid #eee', borderRadius: 6 }}>
                      {shown.length === 0 && <div style={{ padding: 12 }}>No PO line matches the search.</div>}
                      {shown.map((o) => (
                        <label key={o.poLineId} style={{ display: 'flex', gap: 8, padding: 8, borderBottom: '1px solid #f2f2f2', cursor: 'pointer', background: chosen === o.poLineId ? '#eef6ff' : undefined }}>
                          <input type="radio" name="po-pick" checked={chosen === o.poLineId} onChange={() => setPoPick({ ...poPick, [lineId]: o.poLineId })} />
                          <span style={{ fontSize: 14 }}>
                            <strong>PO {o.poNumber}</strong> (dated {o.poDate ?? '—'}) / line {o.poLineNo} · {o.itemDescription ?? ''} · rate {o.rate} · open {o.openQty}{o.suggested ? <span style={{ color: '#067647', fontWeight: 600 }}> · suggested (same item)</span> : null}
                          </span>
                        </label>
                      ))}
                    </div>
                    <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                      <button className="btn btn-sm btn-outline" onClick={() => { setPoPanel(null); setImgThumb(false); }}>Cancel</button>
                      <button className="btn btn-sm" disabled={!chosen || poBusy === lineId} onClick={async () => { if (chosen) { await matchPo(selected.id, lineId, chosen); setPoPanel(null); setImgThumb(false); } }}>
                        {poBusy === lineId ? 'Saving...' : 'Match to PO'}
                      </button>
                    </div>
                  </div>
                </div>,
                document.body
              );
            })()}
            <div className="detail-grid">
              <div><div className="field-label">Vendor</div><div className="field-value">{selected.vendor?.name ?? '—'}</div></div>
              <div><div className="field-label">Vendor GSTIN</div><div className="field-value">{selected.vendorGstin ?? '—'}</div></div>
              {selected.status !== 'EXPORTED' && (
                <div style={{ gridColumn: '1 / -1' }}>
                  {vendorPickOpen ? (
                    <VendorPicker
                      invoiceId={selected.id}
                      clientId={clientId}
                      onCancel={() => setVendorPickOpen(false)}
                      onDone={(inv) => {
                        const fields = { vendorId: inv.vendorId, vendorGstin: inv.vendorGstin, vendor: inv.vendor };
                        setSelected((prev) => (prev ? { ...prev, ...fields } : prev));
                        // Keep the invoice list in step, so reopening the invoice shows the vendor too.
                        setInvoices((list) => list.map((x) => (x.id === inv.id ? { ...x, ...fields } : x)));
                        setVendorPickOpen(false);
                      }}
                    />
                  ) : (
                    <button className="btn btn-sm btn-outline" onClick={() => setVendorPickOpen(true)}>
                      {selected.vendorId ? 'Change vendor' : 'Choose vendor'}
                    </button>
                  )}
                </div>
              )}
              {selected.vendor && (
                <div style={{ gridColumn: '1 / -1', fontSize: 13 }}>
                  {selected.vendor.vendorType === 'LOCAL' ? (
                    <>
                      <strong>Local vendor (PO matching)</strong>
                      {selected.vendor.vendorCode ? ` · ERP code ${selected.vendor.vendorCode}` : ' · not sent to ERP yet'}{' '}
                      <button className="btn btn-sm btn-outline" onClick={() => syncPos(selected.vendorId ?? undefined)}>Sync POs</button>
                    </>
                  ) : (
                    <button className="btn btn-sm btn-outline" disabled={markBusy || !selected.vendorId} onClick={() => markLocal(selected.vendorId!)}>
                      {markBusy ? 'Sending...' : 'Mark as local vendor (no part numbers, match to PO)'}
                    </button>
                  )}
                </div>
              )}
              <div><div className="field-label">Buyer GSTIN Match</div><div className="field-value">{selected.buyerGstinMatched === null ? '—' : selected.buyerGstinMatched ? '✓ Match' : '✗ Mismatch'}</div></div>
              <div><div className="field-label">PO No</div><div className="field-value">{selected.poNumber || '—'}</div></div>
              <div><div className="field-label">Date</div><div className="field-value">{selected.invoiceDate ?? '—'}</div></div>
              {(() => {
                // Same figures as the Excel summary block (excelExport.ts), so screen and Excel agree.
                const num = (v: string | null | undefined) => parseFloat((v ?? '').replace(/,/g, '')) || 0;
                const r2 = (x: number) => Math.round(x * 100) / 100;
                const lines = selected.lineItems;
                const lineTaxable = r2(lines.reduce((sum, li) => sum + num(li.taxable), 0));
                const lineDiscount = r2(lines.reduce((sum, li) => sum + num(li.discount), 0));
                const invDiscount = r2(num((selected as unknown as { invoiceLevelDiscount?: string | null }).invoiceLevelDiscount));
                // Taxable is the stored invoice taxable, as extracted. The line taxables are already net of the
                // discount, so the discount is not taken off them again.
                const storedTaxable = num(selected.taxableAmount);
                const taxable = storedTaxable > 0 ? r2(storedTaxable) : r2(lineTaxable - invDiscount);
                // The printed document discount is shown once. Line discounts are shown only when the invoice has no document discount.
                const discountShown = invDiscount > 0 ? invDiscount : lineDiscount;
                const cgst = num(selected.cgst), sgst = num(selected.sgst), igst = num(selected.igst);
                const tax = r2(cgst + sgst + igst);
                const grand = r2(taxable + tax);
                const printed = num(selected.totalAmount);
                const roundOff = printed > 0 ? r2(printed - grand) : 0;
                const rates = Array.from(new Set(lines.map((li) => num(li.gstRate)).filter((r) => r > 0)));
                const rateLabel = rates.length === 1 ? `${rates[0]}%`
                  : rates.length > 1 ? 'Mixed'
                  : taxable > 0 && tax > 0 ? `${r2((tax / taxable) * 100)}%` : '—';
                const matches = printed > 0 && Math.abs(grand + roundOff - printed) < 0.01;
                const inr = (x: number) => `₹${indianNumber(x)}`;
                return (
                  <>
                    <div><div className="field-label">Rate</div><div className="field-value">{rateLabel}</div></div>
                    <div><div className="field-label">Discount</div><div className="field-value">{inr(discountShown)}</div></div>
                    <div><div className="field-label">Taxable</div><div className="field-value">{inr(taxable)}</div></div>
                    <div><div className="field-label">Tax (CGST + SGST + IGST)</div><div className="field-value">{inr(tax)}</div><div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{inr(cgst)} + {inr(sgst)} + {inr(igst)}</div></div>
                    <div><div className="field-label">Round off</div><div className="field-value">{inr(roundOff)}</div></div>
                    <div>
                      <div className="field-label">Total (invoice total)</div>
                      <div className="field-value">{printed > 0 ? inr(printed) : '—'}</div>
                      <div style={{ fontSize: 12, color: matches ? 'var(--success, #15803d)' : 'var(--danger)' }}>
                        {printed === 0 ? 'Invoice total not read' : matches ? '✓ Matches taxable + tax + round off' : `✗ Taxable + tax is ${inr(grand)}`}
                      </div>
                    </div>
                  </>
                );
              })()}
              <div><div className="field-label">Bill To</div><div className="field-value" style={{ fontSize: 13 }}>{selected.billToAddress || '—'}</div></div>
              <div><div className="field-label">Ship To</div><div className="field-value" style={{ fontSize: 13 }}>{selected.shipToAddress || '—'}</div></div>
              <div><div className="field-label">IRN</div><div className="field-value" style={{ fontSize: 13, wordBreak: 'break-all' }}>{selected.irn || '—'}</div></div>
              <div><div className="field-label">E-way bill no.</div><div className="field-value">{selected.ewayBillNo || '—'}</div></div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <h3 style={{ marginBottom: 4, fontSize: 15 }}>Line Items ({selected.lineItems.length})</h3>
              <button type="button" className={lineNeedsOnly ? 'btn btn-sm' : 'btn btn-outline btn-sm'} onClick={() => setLineNeedsOnly((v) => !v)}>
                ⚠ Only lines needing action{lineNeedsOnly ? ' (on)' : ''}
              </button>
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 8 }}>
              &quot;Internal Part No&quot; is your own item code. Exact matches show directly. Partial matches show a suggestion; a mismatch or a choice must be confirmed before the invoice can be exported.
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table>
                <thead>
                  <tr>
                    <th>S.No.</th><th>Part no</th><th>Item code</th><th>Description</th>
                    <th>Qty</th><th>Rate</th><th>Basic amount (taxable)</th>
                    <th>GST %</th><th>Tax (CGST + SGST + IGST)</th><th>Line total</th>
                  </tr>
                </thead>
                <tbody>
                  {(lineNeedsOnly
                    ? selected.lineItems.filter((li) => !isChargeLine(li) && (!li.matchedInternalCode || !['EXACT', 'RULE_MATCH', 'AUTO_ACCEPTED', 'CONFIRMED'].includes(String(li.matchStatus))))
                    : selected.lineItems
                  ).map((li, idx) => {
                    const isLocal = selected.vendor?.vendorType === 'LOCAL';
                    return (
                    <tr key={li.id}>
                      <td>{idx + 1}</td>
                      <td>{li.vendorItemCode}</td>
                      <td>
                        {isLocal && (li.poLineId ? (
                          <div style={{ fontSize: 12 }}>
                            <span className="matched">PO matched</span>
                            <div>{li.matchReason}</div>
                            <button className="btn btn-sm btn-outline" disabled={poBusy === li.id} onClick={() => unmatchPo(selected.id, li.id)}>Unmatch</button>
                          </div>
                        ) : (
                          <div style={{ background: '#fff4e5', border: '1px solid #f0b35a', borderRadius: 6, padding: 6, fontSize: 12, minWidth: 200 }}>
                            {poOptions[li.id] === undefined ? (
                              <button className="btn btn-sm" disabled={poBusy === li.id} onClick={() => loadPoOptions(selected.id, li.id)}>
                                {poBusy === li.id ? 'Loading...' : 'Find PO line'}
                              </button>
                            ) : poOptions[li.id].length === 0 ? (
                              <div>No open PO line for this vendor. Sync POs, then try again.</div>
                            ) : (
                              <button
                                className="btn btn-sm"
                                onClick={() => { setPoPanel({ invoiceId: selected.id, lineId: li.id }); setPoSearch(''); setImgThumb(true); }}
                              >
                                Choose PO line ({poOptions[li.id].length})
                              </button>
                            )}
                          </div>
                        ))}
                        {!isLocal && li.matched ? <span className="matched">{li.matchedInternalCode}</span> : null}
                        {!isLocal && !li.matched && li.matchStatus === 'CHOOSE' && li.matchOptions && li.matchOptions.length > 0 && (
                          <div style={{ background: '#fff4e5', border: '1px solid #f0b35a', borderRadius: 6, padding: 6, fontSize: 12, minWidth: 180 }}>
                            <div style={{ marginBottom: 4 }}>{li.matchReason}</div>
                            <select
                              value={lineChoice[li.id] ?? li.matchOptions[0].internalCode}
                              onChange={(e) => setLineChoice({ ...lineChoice, [li.id]: e.target.value })}
                              style={{ fontSize: 12, width: '100%', marginBottom: 4 }}
                            >
                              {li.matchOptions.map((o) => (
                                <option key={o.internalCode} value={o.internalCode}>
                                  {o.internalCode} - {o.internalDesc} ({o.matchAttribute})
                                </option>
                              ))}
                            </select>
                            <button
                              className="btn btn-sm"
                              disabled={confirmBusy === li.id}
                              onClick={() => {
                                const code = lineChoice[li.id] ?? li.matchOptions![0].internalCode;
                                const opt = li.matchOptions!.find((o) => o.internalCode === code);
                                confirmLine(selected.id, li.id, code, opt?.internalDesc);
                              }}
                            >
                              {confirmBusy === li.id ? 'Saving...' : 'Confirm choice'}
                            </button>
                          </div>
                        )}
                        {!isLocal && !li.matched && li.matchStatus !== 'CHOOSE' && li.matchedInternalCode && (li.matchStatus === 'SUGGESTED_HIGH' || li.matchStatus === 'SUGGESTED_LOW' || li.matchStatus === 'ALERT_DESCRIPTION_MISMATCH') && (
                          <div style={{ background: li.matchStatus === 'ALERT_DESCRIPTION_MISMATCH' ? '#fdecea' : '#fff4e5', border: `1px solid ${li.matchStatus === 'ALERT_DESCRIPTION_MISMATCH' ? '#e0736b' : '#f0b35a'}`, borderRadius: 6, padding: 6, fontSize: 12, minWidth: 180 }}>
                            <div><strong>{li.matchedInternalCode}</strong> {li.matchStatus === 'ALERT_DESCRIPTION_MISMATCH' ? '(check: description differs)' : li.matchStatus === 'SUGGESTED_LOW' ? '(low confidence)' : '(suggested)'}</div>
                            <div style={{ marginBottom: 4 }}>{li.matchReason}</div>
                            <button
                              className="btn btn-sm"
                              disabled={confirmBusy === li.id}
                              onClick={() => confirmLine(selected.id, li.id, li.matchedInternalCode!)}
                            >
                              {confirmBusy === li.id ? 'Saving...' : 'Confirm'}
                            </button>
                          </div>
                        )}
                        {!isLocal && !li.matched && li.matchStatus === 'UNMATCHED' && isChargeLine(li) && <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>Charge (not an item) — in totals only</span>}
                        {!isLocal && !li.matched && li.matchStatus === 'UNMATCHED' && !isChargeLine(li) && <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>not in item master</span>}
                        {!isLocal && !li.matched && li.matchStatus === 'UNMATCHED' && !isChargeLine(li) && (
                          <button className="btn btn-outline btn-sm" style={{ marginTop: 4, whiteSpace: 'nowrap' }} onClick={() => openItemModal(selected.id, li)}>
                            Find
                          </button>
                        )}
                      </td>
                      <td>
                        {li.description}
                        {li.erpDesc && li.erpDesc.trim() !== (li.description || '').trim() && (
                          <div style={{ fontSize: 11, color: '#2e6fbf', marginTop: 2 }}>ERP: {li.erpDesc}</div>
                        )}
                      </td>
                      <td>{li.qty}</td>
                      <td>{li.rate}</td>
                      <td>{amountValue(li.taxable) > 0 ? indianNumber(amountValue(li.taxable)) : (li.taxable || '—')}</td>
                      <td>{amountValue(li.gstRate) > 0 ? `${amountValue(li.gstRate)}%` : '—'}</td>
                      <td>{lineTax(li) > 0 ? indianNumber(lineTax(li)) : '—'}</td>
                      <td>{amountValue(li.total) > 0 ? indianNumber(amountValue(li.total)) : '—'}</td>
                    </tr>
                    );
                  })}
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
              {selected.status !== 'EXPORTED' && (
                <button className="btn btn-outline" disabled={reextracting} onClick={() => reextract(selected.id)}>
                  {reextracting ? 'Reading again…' : 'Extract again'}
                </button>
              )}
              {pageImgs.length > 0 && pdfId && (
                <button className="btn btn-outline" onClick={() => setShowPdf((v) => !v)}>
                  {showPdf ? 'Hide original PDF' : 'Open original PDF'}
                </button>
              )}
              {(selected.status === 'EXPORTED' || selected.status === 'REJECTED') && (
                <button className="btn btn-danger" onClick={() => deleteInvoice(selected.id)}>Delete</button>
              )}
            </div>
            </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
