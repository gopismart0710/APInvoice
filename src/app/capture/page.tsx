'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Header, Footer } from '@/components/Chrome';

interface SessionUser {
  name: string;
  role: 'SUPER_ADMIN' | 'CLIENT_ADMIN' | 'CLIENT_STAFF' | 'SCANNER';
  clientId: string | null;
  clientName: string | null;
}

interface ClientRow {
  id: string;
  name: string;
}

interface CapturedPage {
  id: string;
  dataUrl: string; // image/jpeg data URL, for both the thumbnail and upload
}

/**
 * Guided camera capture for a multi-page invoice — Phase 1 of the "scan, don't just
 * photograph" plan: a live camera feed with an on-screen alignment guide so staff
 * naturally take a square, well-framed photo of each page, then a running thumbnail
 * strip so all pages travel together as ONE deliberate session (this is what fixes the
 * earlier "pages uploaded separately and overwrote each other" problem at the source,
 * rather than relying on staff correctly multi-selecting files afterward).
 * Phase 2 (auto edge-detect + perspective flatten + contrast cleanup) is a follow-up —
 * not yet implemented here.
 */
export default function CapturePage() {
  return (
    <Suspense fallback={null}>
      <CapturePageInner />
    </Suspense>
  );
}

function CapturePageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [user, setUser] = useState<SessionUser | null>(null);
  const [clients, setClients] = useState<ClientRow[]>([]);
  const [clientId, setClientId] = useState('');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraReady, setCameraReady] = useState(false);
  const [pages, setPages] = useState<CapturedPage[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [captures, setCaptures] = useState<{ id: string; createdAt: string; pageCount: number }[]>([]);

  // Scanner logins see only their own captures, and only as 'Captured'.
  useEffect(() => {
    if (user?.role !== 'SCANNER') return;
    fetch('/api/invoices', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d?.invoices) setCaptures(d.invoices); })
      .catch(() => {});
  }, [user, pages.length]);

  useEffect(() => {
    (async () => {
      const res = await fetch('/api/auth/me', { cache: 'no-store' });
      if (!res.ok) { router.push('/login'); return; }
      const data = await res.json();
      setUser(data.user);
      if (data.user?.role !== 'SUPER_ADMIN' && data.user?.clientId) {
        setClientId(data.user.clientId);
      } else if (data.user?.role === 'SUPER_ADMIN') {
        const cRes = await fetch('/api/clients', { cache: 'no-store' });
        const cData = await cRes.json();
        setClients(cData.clients ?? []);
        // A QR code scanned from the dashboard (see openScanFlow in page.tsx) carries the
        // client that was selected there — honor it if it's a real client, so scanning
        // the code lands staff exactly where they'd expect, not on whatever client
        // happens to be first in the list.
        const qrClientId = searchParams.get('clientId');
        const preselected = qrClientId && cData.clients?.some((c: ClientRow) => c.id === qrClientId)
          ? qrClientId
          : cData.clients?.[0]?.id;
        if (preselected) setClientId(preselected);
      }
    })();
  }, [router, searchParams]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } },
          audio: false,
        });
        if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return; }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        setCameraReady(true);
      } catch (err) {
        setCameraError(
          err instanceof Error && err.name === 'NotAllowedError'
            ? 'Camera access was denied. Allow camera access for this site in your browser settings, then reload.'
            : 'Could not access the camera on this device.',
        );
      }
    })();
    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const capturePage = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
    setPages((prev) => [...prev, { id: `${Date.now()}-${prev.length}`, dataUrl }]);
  };

  const removePage = (id: string) => {
    setPages((prev) => prev.filter((p) => p.id !== id));
  };

  const [duplicateInfo, setDuplicateInfo] = useState<{ invoiceNumber: string; status: string; totalAmount: string | null } | null>(null);

  const submitInvoice = async (confirmDuplicate = false) => {
    if (!clientId) { setSubmitError('No client selected'); return; }
    if (pages.length === 0) { setSubmitError('Capture at least one page first'); return; }
    setSubmitting(true);
    setSubmitError(null);
    try {
      const files = pages.map((p) => ({ base64: p.dataUrl.split(',')[1], mimeType: 'image/jpeg' }));
      const fileName = `Camera capture (${pages.length} page${pages.length > 1 ? 's' : ''})`;
      const res = await fetch('/api/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientId, files, fileName, confirmDuplicate }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail ? `${data.error}: ${data.detail}` : (data.error ?? 'Extraction failed'));
      // Same duplicate-scan guard as the desktop upload flow — ask before overwriting.
      if (data.duplicate) {
        setDuplicateInfo(data.existing);
        return;
      }
      streamRef.current?.getTracks().forEach((t) => t.stop());
      router.push('/');
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <Header
        clientName={user?.role === 'SUPER_ADMIN' ? clients.find((c) => c.id === clientId)?.name : user?.clientName ?? undefined}
        userName={user?.name}
      />
      <div className="container" style={{ maxWidth: 640 }}>
        {user?.role !== 'SCANNER' && (
          <a href="/" style={{ fontSize: 13, color: 'var(--text-muted)', textDecoration: 'none' }}>&larr; Back to dashboard</a>
        )}
        <h2 style={{ marginTop: 12 }}>Scan Invoice</h2>

        {user?.role === 'SUPER_ADMIN' && clients.length > 1 && (
          <div style={{ marginBottom: 16 }}>
            <select value={clientId} onChange={(e) => setClientId(e.target.value)} className="btn-outline btn">
              {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
        )}

        {cameraError ? (
          <div className="card" style={{ color: 'var(--danger)' }}>{cameraError}</div>
        ) : (
          <div style={{ position: 'relative', borderRadius: 12, overflow: 'hidden', background: '#000', marginBottom: 16 }}>
            {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
            <video ref={videoRef} playsInline muted style={{ width: '100%', display: 'block' }} />
            {/* Alignment guide — staff frame the invoice inside this box before capturing.
                This alone (no processing) meaningfully improves photo consistency. */}
            <div
              style={{
                position: 'absolute', inset: '8% 6%', border: '3px dashed rgba(217,119,6,0.85)',
                borderRadius: 8, pointerEvents: 'none',
              }}
            />
            {!cameraReady && (
              <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff' }}>
                <span className="spinner" /> &nbsp;Starting camera…
              </div>
            )}
            <div style={{ position: 'absolute', left: 0, right: 0, bottom: 14, display: 'flex', justifyContent: 'center' }}>
              <button
                onClick={capturePage}
                disabled={!cameraReady || submitting}
                aria-label="Capture page"
                style={{
                  width: 74, height: 74, borderRadius: '50%', border: '4px solid #fff',
                  background: cameraReady ? 'rgba(255,255,255,0.25)' : 'rgba(255,255,255,0.1)',
                  cursor: cameraReady ? 'pointer' : 'default',
                }}
              >
                <span style={{ display: 'block', width: 54, height: 54, borderRadius: '50%', margin: '0 auto', background: '#fff' }} />
              </button>
            </div>
          </div>
        )}
        <div style={{ textAlign: 'center', fontSize: 13, color: 'var(--text-muted)', marginBottom: 12 }}>
          {pages.length === 0
            ? 'Tap the white button to capture page 1.'
            : `${pages.length} page${pages.length > 1 ? 's' : ''} captured. Tap the button again for the next page, then press Process.`}
        </div>


        {pages.length > 0 && (
          <>
            <div style={{ display: 'flex', gap: 10, overflowX: 'auto', paddingBottom: 8, marginBottom: 16 }}>
              {pages.map((p, idx) => (
                <div key={p.id} style={{ position: 'relative', flexShrink: 0 }}>
                  <img src={p.dataUrl} alt={`Page ${idx + 1}`} style={{ width: 80, height: 100, objectFit: 'cover', borderRadius: 6, border: '1px solid var(--border)' }} />
                  <div style={{ position: 'absolute', top: 2, left: 2, background: 'rgba(5,17,31,0.75)', color: '#fff', fontSize: 10, padding: '1px 5px', borderRadius: 4 }}>
                    {idx + 1}
                  </div>
                  <button
                    onClick={() => removePage(p.id)}
                    style={{ position: 'absolute', top: -6, right: -6, width: 20, height: 20, borderRadius: '50%', background: 'var(--danger)', color: '#fff', border: 'none', cursor: 'pointer', fontSize: 12, lineHeight: '20px' }}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>

            {submitError && <div style={{ color: 'var(--danger)', marginBottom: 12, fontSize: 14 }}>{submitError}</div>}

            <button className="btn btn-secondary" style={{ width: '100%' }} disabled={submitting} onClick={() => submitInvoice(false)}>
              {submitting ? 'Processing…' : `Done — Process Invoice (${pages.length} page${pages.length > 1 ? 's' : ''})`}
            </button>
          </>
        )}

        {duplicateInfo && (
          <div className="detail-overlay" onClick={() => setDuplicateInfo(null)}>
            <div className="detail-panel" style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
              <h3 style={{ marginTop: 0 }}>This invoice looks like a duplicate</h3>
              <p style={{ fontSize: 14 }}>
                Invoice <strong>{duplicateInfo.invoiceNumber}</strong> is already in the system
                (status: {duplicateInfo.status}{duplicateInfo.totalAmount ? `, total ₹${duplicateInfo.totalAmount}` : ''}).
              </p>
              <p style={{ fontSize: 14, color: 'var(--text-muted)' }}>
                Scan again only if this is a correction re-scan — it will replace the existing data.
              </p>
              <div style={{ display: 'flex', gap: 10, marginTop: 16 }}>
                <button className="btn btn-outline" style={{ flex: 1 }} onClick={() => setDuplicateInfo(null)}>Cancel</button>
                <button className="btn btn-primary" style={{ flex: 1 }} onClick={() => { setDuplicateInfo(null); submitInvoice(true); }}>
                  Scan Again Anyway
                </button>
              </div>
            </div>
          </div>
        )}
        {user?.role === 'SCANNER' && (
          <div className="card" style={{ marginTop: 20 }}>
            <h3 style={{ marginTop: 0 }}>My captures</h3>
            {captures.length === 0 ? (
              <p style={{ color: 'var(--text-muted)', fontSize: 14 }}>No captures yet.</p>
            ) : (
              <div style={{ display: 'grid', gap: 8 }}>
                {captures.map((c) => (
                  <div key={c.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14, borderBottom: '1px solid var(--border)', paddingBottom: 6 }}>
                    <span>{new Date(c.createdAt).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })} · {c.pageCount} page{c.pageCount === 1 ? '' : 's'}</span>
                    <strong>Captured</strong>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
      <Footer />
    </>
  );
}
