'use client';

import { useEffect, useRef, useState } from 'react';
import { Header, Footer } from '@/components/Chrome';
import { normalizeTier, planLabel } from '@/lib/plan-labels';

interface ClientRow {
  id: string;
  name: string;
  requiresApproval: boolean;
  extractionNotes?: string | null;
  outputMode: 'EXCEL' | 'ERP' | 'BOTH';
  erpType: string | null;
  erpBaseUrl?: string | null;
  erpHeader?: string | null;
  erpKeySaved?: boolean;
  planTier: string;
  topUpInvoices?: number;
  gstin?: string | null;
  status: 'TRIAL' | 'GRACE_PERIOD' | 'PENDING_PAYMENT' | 'ACTIVE' | 'SUSPENDED';
  invoiceLimit: number | null;
  currentPeriodEnd: string | null;
  trialEndsAt: string | null;
  graceEndsAt: string | null;
  subscriptionOverride?: boolean;
  extraScanners?: number;
}

interface UserRow {
  id: string;
  email: string;
  name: string;
  role: 'SUPER_ADMIN' | 'CLIENT_ADMIN' | 'CLIENT_STAFF' | 'SCANNER';
  clientId: string | null;
}

interface SessionUser {
  name: string;
  role: 'SUPER_ADMIN' | 'CLIENT_ADMIN' | 'CLIENT_STAFF' | 'SCANNER';
  clientId: string | null;
  clientName: string | null;
}

const ROLE_LABEL: Record<string, string> = {
  SUPER_ADMIN: 'Trustline Admin',
  CLIENT_ADMIN: 'Client Admin',
  CLIENT_STAFF: 'Client Staff',
  SCANNER: 'Scanner (capture only)',
};

const STATUS_LABEL: Record<string, string> = {
  TRIAL: 'Free trial',
  GRACE_PERIOD: 'Grace period (read-only)',
  PENDING_PAYMENT: 'Pending payment',
  ACTIVE: 'Active',
  SUSPENDED: 'Suspended',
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

function expiryLabel(c: ClientRow): { text: string; color: string } {
  if (c.subscriptionOverride) return { text: 'Billing bypassed', color: 'var(--success, #1a7f37)' };
  if (c.status === 'TRIAL') {
    if (!c.trialEndsAt) return { text: 'Trial — no end date set', color: 'var(--text-muted)' };
    const days = Math.ceil((new Date(c.trialEndsAt).getTime() - Date.now()) / (24 * 60 * 60 * 1000));
    return { text: `Trial ends in ${Math.max(days, 0)}d`, color: days <= 2 ? '#b58105' : 'var(--text-muted)' };
  }
  if (c.status === 'GRACE_PERIOD') {
    if (!c.graceEndsAt) return { text: 'Grace period', color: '#b58105' };
    const days = Math.ceil((new Date(c.graceEndsAt).getTime() - Date.now()) / (24 * 60 * 60 * 1000));
    return { text: `Read-only — locks in ${Math.max(days, 0)}d`, color: '#b58105' };
  }
  if (!c.currentPeriodEnd) return { text: 'No end date set', color: 'var(--text-muted)' };
  const end = new Date(c.currentPeriodEnd);
  const days = Math.ceil((end.getTime() - Date.now()) / (24 * 60 * 60 * 1000));
  if (days < 0) return { text: `Expired ${Math.abs(days)}d ago`, color: 'var(--danger)' };
  if (days === 0) return { text: 'Expires today', color: 'var(--danger)' };
  return { text: `Expires in ${days}d`, color: days <= 5 ? 'var(--danger)' : 'var(--success, #1a7f37)' };
}

export default function AdminPage() {
  const [me, setMe] = useState<SessionUser | null>(null);
  const isSuperAdmin = me?.role === 'SUPER_ADMIN';

  const [clients, setClients] = useState<ClientRow[]>([]);
  const [users, setUsers] = useState<UserRow[]>([]);
  const [newClientName, setNewClientName] = useState('');
  const [showAddClient, setShowAddClient] = useState(false);
  const [savingClientId, setSavingClientId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // SUPER_ADMIN's top-level section: Dashboard (platform overview) or Manage Clients.
  const [topTab, setTopTab] = useState<'dashboard' | 'clients'>('dashboard');
  const [aiUsage, setAiUsage] = useState<{
    days: number;
    assumptions: { priceInUsdPerM: number; priceOutUsdPerM: number; usdInr: number };
    total: { extractions: number; failures: number; pages: number; promptTokens: number; outputTokens: number; thinkingTokens: number; estCostInr: number; estCostPerInvoiceInr: number };
    perClient: { clientId: string; name: string; extractions: number; failures: number; pages: number; promptTokens: number; outputTokens: number; thinkingTokens: number; estCostInr: number; estCostPerInvoiceInr: number }[];
  } | null>(null);
  const [ownGstinInput, setOwnGstinInput] = useState('');
  const [ownGstinMsg, setOwnGstinMsg] = useState('');
  const saveOwnGstin = async () => {
    setOwnGstinMsg('Saving…');
    const res = await fetch('/api/account/gstin', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gstin: ownGstinInput }),
    });
    const d = await res.json().catch(() => ({}));
    setOwnGstinMsg(res.ok ? 'Saved ✓' : d.error ?? 'Could not save');
  };
  const [notesText, setNotesText] = useState('');
  const [notesSaved, setNotesSaved] = useState('');
  const [notesLoaded, setNotesLoaded] = useState(false);
  useEffect(() => {
    fetch('/api/account/extraction-notes', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d) { setNotesText(d.notes ?? ''); setNotesSaved(d.notes ?? ''); setNotesLoaded(true); } })
      .catch(() => {});
  }, []);
  const saveNotes = async () => {
    const res = await fetch('/api/account/extraction-notes', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ notes: notesText }),
    });
    if (res.ok) {
      const d = await res.json();
      setNotesSaved(d.notes ?? '');
      setNotesText(d.notes ?? '');
    } else {
      window.alert('Could not save the notes. Please try again.');
    }
  };
  // Client admin: the reading prompt and the vendor rules for this company.
  type RuleRow = { id: string; gstin: string; name: string; hint: string; firstCopyOnly: boolean; noHeaderDiscount: boolean; linesFromPrintedTaxable: boolean };
  const blankRule = { gstin: '', name: '', hint: '', firstCopyOnly: false, noHeaderDiscount: false, linesFromPrintedTaxable: false };
  const [promptText, setPromptText] = useState('');
  const [promptSaved, setPromptSaved] = useState('');
  const [promptBuiltIn, setPromptBuiltIn] = useState('');
  const [promptLoaded, setPromptLoaded] = useState(false);
  const [rules, setRules] = useState<RuleRow[]>([]);
  const [usingDefaultRules, setUsingDefaultRules] = useState(false);
  const [ruleForm, setRuleForm] = useState(blankRule);
  const [ruleMsg, setRuleMsg] = useState('');
  const loadRules = () =>
    fetch('/api/account/vendor-rules', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d) return;
        setRules(d.usingDefaults ? d.defaults : d.rules);
        setUsingDefaultRules(!!d.usingDefaults);
      })
      .catch(() => {});
  useEffect(() => {
    if (me?.role !== 'CLIENT_ADMIN') return;
    fetch('/api/account/extraction-prompt', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) { setPromptText(d.prompt ?? ''); setPromptSaved(d.prompt ?? ''); setPromptBuiltIn(d.builtIn ?? ''); setPromptLoaded(true); }
      })
      .catch(() => {});
    loadRules();
  }, [me?.role]);
  const savePrompt = async () => {
    const res = await fetch('/api/account/extraction-prompt', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: promptText }),
    });
    if (res.ok) {
      const d = await res.json();
      setPromptSaved(d.prompt ?? '');
      setPromptText(d.prompt ?? '');
    } else {
      window.alert('Could not save the prompt. Please try again.');
    }
  };
  const saveRule = async () => {
    setRuleMsg('Saving…');
    const res = await fetch('/api/account/vendor-rules', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(ruleForm),
    });
    const d = await res.json().catch(() => ({}));
    if (res.ok) {
      setRuleMsg('Saved ✓');
      setRuleForm(blankRule);
      loadRules();
    } else {
      setRuleMsg(d.error ?? 'Could not save');
    }
  };
  const deleteRule = async (id: string) => {
    if (!window.confirm('Remove this vendor rule?')) return;
    await fetch(`/api/account/vendor-rules?id=${id}`, { method: 'DELETE' });
    loadRules();
  };
  const seedRules = async () => {
    await fetch('/api/account/vendor-rules', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'seedDefaults' }),
    });
    loadRules();
  };
  const [stats, setStats] = useState<{ totalClients: number; statusCounts: Record<string, number>; planCounts: Record<string, number>; invoicesThisMonth: number } | null>(null);

  // SUPER_ADMIN's "Manage Clients" picker — which client card is open, and which tab.
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'users' | 'plan' | 'info'>('users');

  const [newUser, setNewUser] = useState({ email: '', password: '', name: '', role: 'CLIENT_STAFF', clientId: '' });
  const [creatingUser, setCreatingUser] = useState(false);

  // "Record bank transfer" form — a client who paid Trustline directly via RTGS/NEFT
  // instead of through Razorpay, activated by hand from the Plan tab.
  const [manualPayment, setManualPayment] = useState({ planTier: 'PACK_200', amountRupees: '', periodDays: '30', referenceNote: '' });
  const [recordingPayment, setRecordingPayment] = useState(false);
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [editUser, setEditUser] = useState({ name: '', email: '', password: '', role: '' });
  const [savingUser, setSavingUser] = useState(false);

  // Item Master / Vendor Master upload — CLIENT_ADMIN only, for their own store. Not
  // shown to SUPER_ADMIN anymore (Trustline doesn't maintain a retailer's own masters).
  const [itemMasterStatus, setItemMasterStatus] = useState<string | null>(null);
  const [vendorMasterStatus, setVendorMasterStatus] = useState<string | null>(null);
  const itemFileRef = useRef<HTMLInputElement>(null);
  const vendorFileRef = useRef<HTMLInputElement>(null);

  const load = async () => {
    const meRes = await fetch('/api/auth/me', { cache: 'no-store' });
    const meData = await meRes.json();
    setMe(meData.user ?? null);
    setOwnGstinInput(meData.user?.clientGstin ?? '');

    const [cRes, uRes] = await Promise.all([fetch('/api/clients', { cache: 'no-store' }), fetch('/api/admin/users', { cache: 'no-store' })]);
    const cData = await cRes.json();
    const uData = await uRes.json();
    setClients(cData.clients ?? []);
    setUsers(uData.users ?? []);

    if (meData.user?.role === 'SUPER_ADMIN') {
      fetch('/api/admin/ai-usage?days=30', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((d) => d && setAiUsage(d)).catch(() => {});
      const sRes = await fetch('/api/admin/dashboard-stats', { cache: 'no-store' });
      if (sRes.ok) setStats(await sRes.json());
    }
  };

  useEffect(() => { load(); }, []);

  const updateClient = async (id: string, patch: Record<string, unknown>) => {
    setSavingClientId(id);
    setError(null);
    setClients((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));
    const res = await fetch(`/api/clients/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error ?? 'Update failed');
      await load();
    }
    setSavingClientId(null);
  };

  const extendClient = async (id: string, days: number) => {
    setSavingClientId(id);
    setError(null);
    const res = await fetch(`/api/clients/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ extendDays: days }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error ?? 'Update failed');
    }
    await load();
    setSavingClientId(null);
  };

  const extendTrial = async (id: string, days: number) => {
    setSavingClientId(id);
    setError(null);
    const res = await fetch(`/api/clients/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ extendTrialDays: days }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error ?? 'Update failed');
    }
    await load();
    setSavingClientId(null);
  };

  const recordManualPayment = async (clientId: string) => {
    if (!manualPayment.amountRupees || Number(manualPayment.amountRupees) <= 0) {
      setError('Enter the amount received (in rupees) first');
      return;
    }
    setRecordingPayment(true);
    setError(null);
    const res = await fetch(`/api/admin/clients/${clientId}/manual-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        planTier: manualPayment.planTier,
        amountRupees: Number(manualPayment.amountRupees),
        periodDays: Number(manualPayment.periodDays) || 30,
        referenceNote: manualPayment.referenceNote,
      }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error ?? 'Could not record payment');
    } else {
      setManualPayment({ planTier: 'PACK_200', amountRupees: '', periodDays: '30', referenceNote: '' });
      await load();
    }
    setRecordingPayment(false);
  };

  const toggleSuspend = (c: ClientRow) => {
    updateClient(c.id, { status: c.status === 'SUSPENDED' ? 'ACTIVE' : 'SUSPENDED' });
  };

  const createClient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newClientName.trim()) return;
    const res = await fetch('/api/clients', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: newClientName.trim() }),
    });
    if (res.ok) {
      setNewClientName('');
      setShowAddClient(false);
      await load();
    } else {
      const data = await res.json().catch(() => ({}));
      setError(data.error ?? 'Could not create client');
    }
  };

  const createUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingUser(true);
    setError(null);
    const payload = isSuperAdmin && selectedClientId ? { ...newUser, clientId: newUser.clientId || selectedClientId } : newUser;
    const res = await fetch('/api/admin/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (res.ok) {
      setNewUser({ email: '', password: '', name: '', role: 'CLIENT_STAFF', clientId: '' });
      await load();
    } else {
      setError(data.error ?? 'Could not create user');
    }
    setCreatingUser(false);
  };

  const startEditUser = (u: UserRow) => {
    setEditingUserId(u.id);
    setEditUser({ name: u.name, email: u.email, password: '', role: u.role });
    setError(null);
  };

  const cancelEditUser = () => {
    setEditingUserId(null);
    setEditUser({ name: '', email: '', password: '', role: '' });
  };

  const saveEditUser = async (id: string) => {
    setSavingUser(true);
    setError(null);
    const patch: Record<string, string> = { name: editUser.name, email: editUser.email };
    if (editUser.password) patch.password = editUser.password;
    const current = users.find((x) => x.id === id);
    if (isSuperAdmin && editUser.role && current && editUser.role !== current.role) patch.role = editUser.role;
    const res = await fetch(`/api/admin/users/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    const data = await res.json();
    if (res.ok) {
      cancelEditUser();
      await load();
    } else {
      setError(data.error ?? 'Update failed');
    }
    setSavingUser(false);
  };

  const deleteUser = async (u: UserRow) => {
    if (!window.confirm(`Delete the login "${u.name}" (${u.email})? This cannot be undone.`)) return;
    setError(null);
    const res = await fetch(`/api/admin/users/${u.id}`, { method: 'DELETE' });
    if (res.ok) {
      await load();
    } else {
      const data = await res.json().catch(() => ({}));
      setError(data.error ?? 'Delete failed');
    }
  };

  const uploadMaster = async (kind: 'items' | 'vendors', file: File) => {
    const setStatus = kind === 'items' ? setItemMasterStatus : setVendorMasterStatus;
    setStatus('Uploading…');
    setError(null);
    try {
      const base64 = await fileToBase64(file);
      const res = await fetch(`/api/admin/import-${kind}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientId: me?.clientId, base64 }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Import failed');
      setStatus(`Imported ${data.upserted} row${data.upserted === 1 ? '' : 's'}.`);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Import failed');
    }
  };

  const trustlineAdmins = users.filter((u) => u.role === 'SUPER_ADMIN');
  const selectedClient = clients.find((c) => c.id === selectedClientId) ?? null;
  const selectedClientUsers = users.filter((u) => u.clientId === selectedClientId);

  return (
    <>
      <Header userName={me?.name ?? 'Admin'} isAdmin showPlan={!!me && me.role !== 'SUPER_ADMIN'} />
      <div className="container">
        {!isSuperAdmin && (
          <a href="/" style={{ fontSize: 13, color: 'var(--text-muted)', textDecoration: 'none' }}>&larr; Back to TInvoice</a>
        )}
        {error && <div style={{ color: 'var(--danger)', margin: '16px 0', fontSize: 14 }}>{error}</div>}

        {isSuperAdmin && (
          <>
            <div style={{ display: 'flex', gap: 8, borderBottom: '1px solid var(--border)', margin: '16px 0 20px' }}>
              {(['dashboard', 'clients'] as const).map((tab) => (
                <button
                  key={tab}
                  onClick={() => setTopTab(tab)}
                  className="btn btn-sm"
                  style={{
                    border: 'none',
                    borderBottom: topTab === tab ? '2px solid var(--primary, #0b2545)' : '2px solid transparent',
                    borderRadius: 0,
                    background: 'none',
                    fontWeight: topTab === tab ? 700 : 400,
                    fontSize: 15,
                    paddingBottom: 10,
                  }}
                >
                  {tab === 'dashboard' ? 'Dashboard' : 'Manage Clients'}
                </button>
              ))}
            </div>
          </>
        )}

        {isSuperAdmin && topTab === 'dashboard' && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 16, maxWidth: 900 }}>
            <StatCard label="Total Clients" value={stats?.totalClients ?? '—'} />
            <StatCard label="Active" value={stats?.statusCounts.ACTIVE ?? '—'} color="var(--success, #1a7f37)" />
            <StatCard label="On Trial" value={stats?.statusCounts.TRIAL ?? '—'} color="#2563eb" />
            <StatCard label="Grace Period" value={stats?.statusCounts.GRACE_PERIOD ?? '—'} color="#b58105" />
            <StatCard label="Pending Payment" value={stats?.statusCounts.PENDING_PAYMENT ?? '—'} color="#b58105" />
            <StatCard label="Suspended" value={stats?.statusCounts.SUSPENDED ?? '—'} color="var(--danger)" />
            <StatCard label="200-invoice Pack" value={stats?.planCounts.PACK_200 ?? '—'} />
            <StatCard label="500-invoice Pack" value={stats?.planCounts.PACK_500 ?? '—'} />
            <StatCard label="1,000-invoice Pack" value={stats?.planCounts.PACK_1000 ?? '—'} color="#6b3fa0" />
            <StatCard label="Invoices This Month" value={stats?.invoicesThisMonth ?? '—'} />
          </div>
        )}

        {isSuperAdmin && topTab === 'dashboard' && aiUsage && (
          <div style={{ marginTop: 28, maxWidth: 900 }}>
            <h3 style={{ marginBottom: 4 }}>AI extraction usage — last {aiUsage.days} days</h3>
            <p style={{ fontSize: 12, color: 'var(--text-muted)', margin: '0 0 10px' }}>
              Real Gemini token counts from this server. The rupee figure is an <strong>estimate</strong> (${aiUsage.assumptions.priceInUsdPerM}/M input,
              ${aiUsage.assumptions.priceOutUsdPerM}/M output incl. thinking, ₹{aiUsage.assumptions.usdInr}/$) — check Google billing for the exact bill.
              Counts start from when this feature was deployed.
            </p>
            {aiUsage.perClient.length === 0 ? (
              <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>No extractions recorded yet.</div>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
                  <thead>
                    <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--border)' }}>
                      <th style={{ padding: '6px 8px' }}>Client</th><th>Extractions</th><th>Failed</th><th>Pages</th>
                      <th>Input tok</th><th>Output tok</th><th>Thinking tok</th><th>Est. ₹</th><th>₹ / invoice</th>
                    </tr>
                  </thead>
                  <tbody>
                    {aiUsage.perClient.map((c) => (
                      <tr key={c.clientId} style={{ borderBottom: '1px solid var(--border)' }}>
                        <td style={{ padding: '6px 8px' }}>{c.name}</td>
                        <td>{c.extractions}</td><td>{c.failures}</td><td>{c.pages}</td>
                        <td>{c.promptTokens.toLocaleString('en-IN')}</td>
                        <td>{c.outputTokens.toLocaleString('en-IN')}</td>
                        <td>{c.thinkingTokens.toLocaleString('en-IN')}</td>
                        <td>₹{c.estCostInr.toFixed(2)}</td>
                        <td>₹{c.estCostPerInvoiceInr.toFixed(2)}</td>
                      </tr>
                    ))}
                    <tr style={{ fontWeight: 700 }}>
                      <td style={{ padding: '6px 8px' }}>Total</td>
                      <td>{aiUsage.total.extractions}</td><td>{aiUsage.total.failures}</td><td>{aiUsage.total.pages}</td>
                      <td>{aiUsage.total.promptTokens.toLocaleString('en-IN')}</td>
                      <td>{aiUsage.total.outputTokens.toLocaleString('en-IN')}</td>
                      <td>{aiUsage.total.thinkingTokens.toLocaleString('en-IN')}</td>
                      <td>₹{aiUsage.total.estCostInr.toFixed(2)}</td>
                      <td>₹{aiUsage.total.estCostPerInvoiceInr.toFixed(2)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {isSuperAdmin && topTab === 'clients' && (
          <>
            <h2 style={{ marginTop: 0 }}>Trustline Admins</h2>
            <div className="card" style={{ padding: 0 }}>
              <table>
                <thead><tr><th>Name</th><th>Email</th></tr></thead>
                <tbody>
                  {trustlineAdmins.map((u) => (
                    <tr key={u.id}><td>{u.name}</td><td>{u.email}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>

            <h2>Manage Clients</h2>
            <div style={{ display: 'flex', gap: 20, alignItems: 'flex-start' }}>
              <div style={{ width: 300, flexShrink: 0 }}>
                <button className="btn btn-primary" style={{ width: '100%', marginBottom: 12 }} onClick={() => setShowAddClient((v) => !v)}>
                  + Add Client
                </button>
                {showAddClient && (
                  <form onSubmit={createClient} className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12 }}>
                    <input
                      autoFocus
                      value={newClientName}
                      onChange={(e) => setNewClientName(e.target.value)}
                      placeholder="New client name"
                      style={{ padding: '9px 12px', borderRadius: 6, border: '1px solid var(--border)', fontFamily: 'inherit', fontSize: 14 }}
                    />
                    <button type="submit" className="btn btn-primary btn-sm">Create</button>
                  </form>
                )}

                {clients.map((c) => {
                  const expiry = expiryLabel(c);
                  const selected = c.id === selectedClientId;
                  return (
                    <div
                      key={c.id}
                      className="card"
                      onClick={() => { setSelectedClientId(c.id); setActiveTab('users'); }}
                      style={{
                        marginBottom: 10,
                        cursor: 'pointer',
                        border: selected ? '2px solid var(--primary, #0b2545)' : '1px solid var(--border)',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'start' }}>
                        <div style={{ fontWeight: 700 }}>{c.name}</div>
                        <span
                          style={{
                            fontSize: 11,
                            fontWeight: 700,
                            padding: '2px 8px',
                            borderRadius: 999,
                            background: normalizeTier(c.planTier) === 'PACK_1000' ? '#6b3fa0' : '#e4e9f0',
                            color: normalizeTier(c.planTier) === 'PACK_1000' ? '#fff' : '#334',
                          }}
                        >
                          {planLabel(c.planTier)}
                        </span>
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>{STATUS_LABEL[c.status]}</div>
                      <div style={{ fontSize: 12, color: expiry.color, marginTop: 2 }}>{expiry.text}</div>
                      <div style={{ display: 'flex', gap: 6, marginTop: 10 }}>
                        <button
                          className="btn btn-outline btn-sm"
                          disabled={savingClientId === c.id}
                          onClick={(e) => { e.stopPropagation(); toggleSuspend(c); }}
                        >
                          {c.status === 'SUSPENDED' ? 'Activate' : 'Suspend'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="card" style={{ flex: 1, minHeight: 320 }}>
                {!selectedClient ? (
                  <p style={{ color: 'var(--text-muted)' }}>Select a client on the left to manage their users, plan, and settings.</p>
                ) : (
                  <>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
                      <h3 style={{ margin: 0 }}>{selectedClient.name}</h3>
                      <button className="btn btn-outline btn-sm" onClick={() => setSelectedClientId(null)}>Close</button>
                    </div>
                    <div style={{ display: 'flex', gap: 8, borderBottom: '1px solid var(--border)', marginBottom: 16 }}>
                      {(['users', 'plan', 'info'] as const).map((tab) => (
                        <button
                          key={tab}
                          onClick={() => setActiveTab(tab)}
                          className="btn btn-sm"
                          style={{
                            border: 'none',
                            borderBottom: activeTab === tab ? '2px solid var(--primary, #0b2545)' : '2px solid transparent',
                            borderRadius: 0,
                            background: 'none',
                            fontWeight: activeTab === tab ? 700 : 400,
                            paddingBottom: 8,
                          }}
                        >
                          {tab === 'users' ? 'Users' : tab === 'plan' ? 'Plan' : 'Info'}
                        </button>
                      ))}
                    </div>

                    {activeTab === 'users' && (
                      <>
                        <table>
                          <thead><tr><th>Name</th><th>Email</th><th>Role</th><th></th></tr></thead>
                          <tbody>
                            {selectedClientUsers.map((u) => (
                              <tr key={u.id}>
                                {editingUserId === u.id ? (
                                  <>
                                    <td><input value={editUser.name} onChange={(e) => setEditUser({ ...editUser, name: e.target.value })} style={inputSm} /></td>
                                    <td><input type="email" value={editUser.email} onChange={(e) => setEditUser({ ...editUser, email: e.target.value })} style={inputSm} /></td>
                                    <td>{ROLE_LABEL[u.role]}</td>
                                    <td style={{ display: 'flex', gap: 6 }}>
                                      <button className="btn btn-primary btn-sm" disabled={savingUser} onClick={() => saveEditUser(u.id)}>{savingUser ? 'Saving…' : 'Save'}</button>
                                      <button className="btn btn-outline btn-sm" onClick={cancelEditUser}>Cancel</button>
                                    </td>
                                  </>
                                ) : (
                                  <>
                                    <td>{u.name}</td>
                                    <td>{u.email}</td>
                                    <td>{ROLE_LABEL[u.role]}</td>
                                    <td style={{ display: 'flex', gap: 6 }}>
                                      <button className="btn btn-outline btn-sm" onClick={() => startEditUser(u)}>Edit</button>
                                      <button className="btn btn-danger btn-sm" onClick={() => deleteUser(u)}>Delete</button>
                                    </td>
                                  </>
                                )}
                              </tr>
                            ))}
                            {selectedClientUsers.length === 0 && (
                              <tr><td colSpan={4} style={{ color: 'var(--text-muted)' }}>No logins yet for this client.</td></tr>
                            )}
                          </tbody>
                        </table>

                        <form
                          onSubmit={createUser}
                          style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr auto', gap: 10, alignItems: 'end', marginTop: 16 }}
                        >
                          <div>
                            <div className="field-label">Name</div>
                            <input required value={newUser.name} onChange={(e) => setNewUser({ ...newUser, name: e.target.value })} style={inputMd} />
                          </div>
                          <div>
                            <div className="field-label">Email</div>
                            <input required type="email" value={newUser.email} onChange={(e) => setNewUser({ ...newUser, email: e.target.value })} style={inputMd} />
                          </div>
                          <div>
                            <div className="field-label">Password</div>
                            <input required type="password" minLength={8} value={newUser.password} onChange={(e) => setNewUser({ ...newUser, password: e.target.value })} style={inputMd} />
                          </div>
                          <div>
                            <div className="field-label">Role</div>
                            <select value={newUser.role} onChange={(e) => setNewUser({ ...newUser, role: e.target.value })} className="btn btn-outline btn-sm" style={{ width: '100%' }}>
                              <option value="CLIENT_STAFF">Client Staff</option>
                              <option value="CLIENT_ADMIN">Client Admin</option>
                              <option value="SCANNER">Scanner (capture only)</option>
                            </select>
                          </div>
                          <button type="submit" disabled={creatingUser} className="btn btn-primary">{creatingUser ? 'Creating…' : 'Add Login'}</button>
                        </form>
                      </>
                    )}

                    {activeTab === 'plan' && (
                      <div style={{ display: 'grid', gap: 14, maxWidth: 420 }}>
                        <div style={{ padding: 10, borderRadius: 8, border: '1px solid var(--border)', background: selectedClient.subscriptionOverride ? '#eaf7ee' : 'transparent' }}>
                          <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
                            <input
                              type="checkbox"
                              checked={!!selectedClient.subscriptionOverride}
                              disabled={savingClientId === selectedClient.id}
                              onChange={(e) => updateClient(selectedClient.id, { subscriptionOverride: e.target.checked })}
                            />
                            Bypass billing (complimentary access)
                          </label>
                          <p style={{ fontSize: 12, color: 'var(--text-muted)', margin: '6px 0 0' }}>
                            Ignores status, trial/grace and the invoice limit. Stays on until you untick it.
                          </p>
                        </div>
                        {isSuperAdmin && (
                          <LabeledRow label="Extra scanner logins">
                            <input
                              type="number"
                              min={0}
                              max={50}
                              defaultValue={selectedClient.extraScanners ?? 0}
                              disabled={savingClientId === selectedClient.id}
                              onBlur={(e) => {
                                const n = Number(e.target.value);
                                if (Number.isInteger(n) && n >= 0 && n <= 50 && n !== (selectedClient.extraScanners ?? 0)) updateClient(selectedClient.id, { extraScanners: n });
                              }}
                              style={{ width: 90 }}
                            />
                          </LabeledRow>
                        )}
                        <LabeledRow label="Plan">
                          <select
                            value={normalizeTier(selectedClient.planTier)}
                            disabled={savingClientId === selectedClient.id}
                            onChange={(e) => updateClient(selectedClient.id, { planTier: e.target.value })}
                            className="btn btn-outline btn-sm"
                          >
                            <option value="PACK_200">200 invoices / month</option>
                            <option value="PACK_500">500 invoices / month</option>
                            <option value="PACK_1000">1,000 invoices / month</option>
                            <option value="PACK_2000">2,000 invoices / month</option>
                          </select>
                        </LabeledRow>
                        <LabeledRow label="Status">
                          <select
                            value={selectedClient.status}
                            disabled={savingClientId === selectedClient.id}
                            onChange={(e) => updateClient(selectedClient.id, { status: e.target.value })}
                            className="btn btn-outline btn-sm"
                          >
                            <option value="TRIAL">Free trial</option>
                            <option value="GRACE_PERIOD">Grace period (read-only)</option>
                            <option value="PENDING_PAYMENT">Pending payment</option>
                            <option value="ACTIVE">Active</option>
                            <option value="SUSPENDED">Suspended</option>
                          </select>
                        </LabeledRow>
                        <LabeledRow label="Invoice limit">
                          <input
                            defaultValue={selectedClient.invoiceLimit ?? ''}
                            placeholder="unlimited"
                            onBlur={(e) => {
                              const v = e.target.value.trim();
                              const n = v === '' ? null : Number(v);
                              if (n !== selectedClient.invoiceLimit) updateClient(selectedClient.id, { invoiceLimit: n });
                            }}
                            style={{ ...inputSm, width: 100 }}
                          />
                        </LabeledRow>
                        <LabeledRow label="Top-up invoices">
                          <input
                            type="number"
                            min="0"
                            defaultValue={selectedClient.topUpInvoices ?? 0}
                            key={`${selectedClient.id}-${selectedClient.topUpInvoices ?? 0}`}
                            onBlur={(e) => {
                              const n = Math.max(0, Math.floor(Number(e.target.value) || 0));
                              if (n !== (selectedClient.topUpInvoices ?? 0)) updateClient(selectedClient.id, { topUpInvoices: n });
                            }}
                            style={{ ...inputSm, width: 100 }}
                          />
                          <span style={{ fontSize: 12, color: 'var(--text-muted)', marginLeft: 8 }}>extra this period (resets on renewal)</span>
                        </LabeledRow>
                        <LabeledRow label="Period ends">
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <span style={{ color: expiryLabel(selectedClient).color, fontSize: 13 }}>
                              {selectedClient.currentPeriodEnd ? new Date(selectedClient.currentPeriodEnd).toLocaleDateString() : '—'}
                            </span>
                            <button className="btn btn-outline btn-sm" disabled={savingClientId === selectedClient.id} onClick={() => extendClient(selectedClient.id, 30)}>
                              +30 days
                            </button>
                            {selectedClient.status === 'TRIAL' && (
                              <button className="btn btn-outline btn-sm" disabled={savingClientId === selectedClient.id} onClick={() => extendTrial(selectedClient.id, 7)}>
                                +7 days trial
                              </button>
                            )}
                          </div>
                        </LabeledRow>

                        <div style={{ marginTop: 10, paddingTop: 14, borderTop: '1px solid var(--border)' }}>
                          <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>Record a bank transfer (RTGS/NEFT)</div>
                          <p style={{ fontSize: 12, color: 'var(--text-muted)', margin: '0 0 10px' }}>
                            For a client who paid Trustline directly instead of through Razorpay. This activates them immediately —
                            same as a Razorpay payment would.
                          </p>
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 8 }}>
                            <select
                              value={manualPayment.planTier}
                              onChange={(e) => setManualPayment({ ...manualPayment, planTier: e.target.value })}
                              className="btn btn-outline btn-sm"
                            >
                              <option value="PACK_200">200 pack (₹799 + GST)</option>
                              <option value="PACK_500">500 pack (₹1,299 + GST)</option>
                              <option value="PACK_1000">1,000 pack (₹1,499 + GST)</option>
                              <option value="PACK_2000">2,000 pack (₹9,990 + GST)</option>
                            </select>
                            <input
                              type="number"
                              min="1"
                              placeholder="Amount received (₹)"
                              value={manualPayment.amountRupees}
                              onChange={(e) => setManualPayment({ ...manualPayment, amountRupees: e.target.value })}
                              style={inputSm}
                            />
                            <input
                              type="number"
                              min="1"
                              placeholder="Period (days)"
                              value={manualPayment.periodDays}
                              onChange={(e) => setManualPayment({ ...manualPayment, periodDays: e.target.value })}
                              style={inputSm}
                            />
                            <input
                              placeholder="UTR / reference no. (optional)"
                              value={manualPayment.referenceNote}
                              onChange={(e) => setManualPayment({ ...manualPayment, referenceNote: e.target.value })}
                              style={inputSm}
                            />
                          </div>
                          <button
                            className="btn btn-primary btn-sm"
                            disabled={recordingPayment}
                            onClick={() => recordManualPayment(selectedClient.id)}
                          >
                            {recordingPayment ? 'Recording…' : 'Record payment & activate'}
                          </button>
                        </div>
                      </div>
                    )}

                    {activeTab === 'info' && (
                      <div style={{ display: 'grid', gap: 14, maxWidth: 420 }}>
                        <LabeledRow label="Company GSTIN">
                          <input
                            key={`${selectedClient.id}-${selectedClient.gstin ?? ''}`}
                            defaultValue={selectedClient.gstin ?? ''}
                            placeholder="15-character GSTIN"
                            maxLength={15}
                            onBlur={(e) => {
                              const v = e.target.value.trim().toUpperCase();
                              if (v !== (selectedClient.gstin ?? '')) updateClient(selectedClient.id, { gstin: v });
                            }}
                            style={{ ...inputSm, width: 180, textTransform: 'uppercase' }}
                          />
                        </LabeledRow>
                        <LabeledRow label="Approval">
                          <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <input
                              type="checkbox"
                              checked={selectedClient.requiresApproval}
                              disabled={savingClientId === selectedClient.id}
                              onChange={(e) => updateClient(selectedClient.id, { requiresApproval: e.target.checked })}
                            />
                            {selectedClient.requiresApproval ? 'Staff must approve' : 'Auto-approved'}
                          </label>
                        </LabeledRow>
                        <LabeledRow label="Extraction notes">
                          <textarea
                            key={selectedClient.id}
                            defaultValue={selectedClient.extractionNotes ?? ''}
                            maxLength={2000}
                            placeholder="Extra instructions for reading this client's invoices. Added after the built-in rules."
                            disabled={savingClientId === selectedClient.id}
                            onBlur={(e) => {
                              const v = e.target.value.trim();
                              if (v !== (selectedClient.extractionNotes ?? '')) updateClient(selectedClient.id, { extractionNotes: v });
                            }}
                            style={{ ...inputSm, width: 420, height: 90 }}
                          />
                        </LabeledRow>
                        <LabeledRow label="Output mode">
                          <select
                            value={selectedClient.outputMode}
                            disabled={savingClientId === selectedClient.id}
                            onChange={(e) => updateClient(selectedClient.id, { outputMode: e.target.value })}
                            className="btn btn-outline btn-sm"
                          >
                            <option value="EXCEL">Excel</option>
                            <option value="ERP">ERP push</option>
                            <option value="BOTH">Both</option>
                          </select>
                        </LabeledRow>
                        <LabeledRow label="ERP type">
                          <input
                            defaultValue={selectedClient.erpType ?? ''}
                            placeholder="e.g. SAP"
                            onBlur={(e) => { if (e.target.value !== (selectedClient.erpType ?? '')) updateClient(selectedClient.id, { erpType: e.target.value }); }}
                            style={{ ...inputSm, width: 140 }}
                          />
                        </LabeledRow>
                        <LabeledRow label="ERP address">
                          <input
                            defaultValue={selectedClient.erpBaseUrl ?? ''}
                            placeholder="http://address:port (from your ERP team)"
                            onBlur={(e) => { const v = e.target.value.trim(); if (v !== (selectedClient.erpBaseUrl ?? '')) updateClient(selectedClient.id, { erpBaseUrl: v }); }}
                            style={{ ...inputSm, width: 260 }}
                          />
                        </LabeledRow>
                        <LabeledRow label="ERP key header">
                          <input
                            defaultValue={selectedClient.erpHeader ?? 'X-Api-Key'}
                            onBlur={(e) => { const v = e.target.value.trim() || 'X-Api-Key'; if (v !== (selectedClient.erpHeader ?? 'X-Api-Key')) updateClient(selectedClient.id, { erpHeader: v }); }}
                            style={{ ...inputSm, width: 140 }}
                          />
                        </LabeledRow>
                        <LabeledRow label="ERP key">
                          <input
                            type="password"
                            placeholder={selectedClient.erpKeySaved ? 'Saved. Type to replace' : 'Not set'}
                            onBlur={(e) => { const v = e.target.value.trim(); if (v) { updateClient(selectedClient.id, { erpKey: v, erpKeySaved: true }); e.target.value = ''; } }}
                            style={{ ...inputSm, width: 200 }}
                          />
                        </LabeledRow>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          </>
        )}

        {!isSuperAdmin && me?.role === 'CLIENT_ADMIN' && (
          <>
            <h2 style={{ marginTop: 16 }}>Company GSTIN</h2>
            <div className="card">
              <p style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 0 }}>
                Used to check each invoice is billed to you and that CGST/SGST vs IGST matches the vendor&apos;s and your state.
                One GSTIN per account — a different GSTIN needs its own subscription and login.
              </p>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <input
                  value={ownGstinInput}
                  onChange={(e) => setOwnGstinInput(e.target.value.toUpperCase())}
                  placeholder="15-character GSTIN"
                  maxLength={15}
                  style={{ ...inputSm, width: 220 }}
                />
                <button className="btn btn-primary btn-sm" onClick={saveOwnGstin}>Save</button>
                {ownGstinMsg && <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>{ownGstinMsg}</span>}
              </div>
            </div>
          </>
        )}

        {notesLoaded && (
          <>
            <h2 style={{ marginTop: 16 }}>Notes for reading our invoices</h2>
            <div className="card">
              <p style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 0 }}>
                Extra instructions for the reader, for example how a supplier prints its figures. They are added after the built-in rules and apply to every new invoice scanned for your company. Leave empty if not needed.
              </p>
              <textarea
                value={notesText}
                maxLength={2000}
                rows={14}
                onChange={(e) => setNotesText(e.target.value)}
                style={{ width: '100%', maxWidth: 900, minHeight: 260, maxHeight: 520, overflowY: 'auto', resize: 'vertical', fontFamily: 'inherit', fontSize: 14, lineHeight: 1.5, padding: 10, boxSizing: 'border-box' }}
              />
              <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>{notesText.length} / 2000 characters</div>
              <div style={{ marginTop: 8, display: 'flex', gap: 8, alignItems: 'center' }}>
                <button className="btn btn-primary btn-sm" disabled={notesText.trim() === notesSaved.trim()} onClick={saveNotes}>Save notes</button>
                {notesText.trim() !== notesSaved.trim() && <span style={{ fontSize: 12, color: '#9a6700' }}>Not saved yet</span>}
              </div>
            </div>
          </>
        )}

        {me?.role === 'CLIENT_ADMIN' && promptLoaded && (
          <>
            <h2 style={{ marginTop: 16 }}>Extraction prompt</h2>
            <div className="card">
              <p style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 0 }}>
                The instructions the reader follows for every page of your invoices. Leave empty to use the built-in prompt.
                The reply must stay one JSON object, because the app reads that reply.
                Put <code>{'{{VENDOR_HINTS}}'}</code> where the vendor rules and notes should go; if it is missing they are added at the end.
              </p>
              <textarea
                value={promptText}
                maxLength={30000}
                rows={20}
                onChange={(e) => setPromptText(e.target.value)}
                placeholder="Leave empty to use the built-in prompt"
                style={{ width: '100%', minHeight: 320, maxHeight: 640, overflowY: 'auto', resize: 'vertical', fontFamily: 'monospace', fontSize: 13, lineHeight: 1.45, padding: 10, boxSizing: 'border-box' }}
              />
              <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
                {promptText.length} / 30000 characters · {promptText.trim() ? 'Using your prompt' : 'Using the built-in prompt'}
              </div>
              <div style={{ marginTop: 8, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <button className="btn btn-primary btn-sm" disabled={promptText.trim() === promptSaved.trim()} onClick={savePrompt}>Save prompt</button>
                <button className="btn btn-outline btn-sm" onClick={() => setPromptText(promptBuiltIn)}>Start from the built-in prompt</button>
                <button className="btn btn-outline btn-sm" onClick={() => setPromptText('')}>Clear (use built-in)</button>
                {promptText.trim() !== promptSaved.trim() && <span style={{ fontSize: 12, color: '#9a6700' }}>Not saved yet</span>}
              </div>
            </div>
          </>
        )}

        {me?.role === 'CLIENT_ADMIN' && (
          <>
            <h2 style={{ marginTop: 16 }}>Vendor rules</h2>
            <div className="card">
              <p style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 0 }}>
                Extra reading rules for one supplier, matched by its GSTIN. A rule applies only when that GSTIN is printed on the invoice.
                {usingDefaultRules && ' The built-in rules are in use for your company now.'}
              </p>
              {usingDefaultRules && (
                <button className="btn btn-primary btn-sm" style={{ marginBottom: 12 }} onClick={seedRules}>Save the built-in rules as our own list</button>
              )}
              <div style={{ overflowX: 'auto' }}>
                <table style={{ fontSize: 13 }}>
                  <thead>
                    <tr><th>Supplier</th><th>GSTIN</th><th>Options</th><th>Layout hint</th><th></th></tr>
                  </thead>
                  <tbody>
                    {rules.map((r) => (
                      <tr key={r.gstin}>
                        <td>{r.name}</td>
                        <td>{r.gstin}</td>
                        <td>
                          {[r.firstCopyOnly && 'first copy only', r.noHeaderDiscount && 'no invoice discount', r.linesFromPrintedTaxable && 'line taxable as printed'].filter(Boolean).join(', ') || '—'}
                        </td>
                        <td style={{ maxWidth: 360 }}>{r.hint ? `${r.hint.slice(0, 120)}${r.hint.length > 120 ? '…' : ''}` : '—'}</td>
                        <td>
                          {r.id && <button className="btn btn-danger btn-sm" onClick={() => deleteRule(r.id)}>Remove</button>}
                        </td>
                      </tr>
                    ))}
                    {rules.length === 0 && <tr><td colSpan={5} style={{ color: 'var(--text-muted)' }}>No vendor rules.</td></tr>}
                  </tbody>
                </table>
              </div>
              <div style={{ marginTop: 16, borderTop: '1px solid #eee', paddingTop: 12 }}>
                <div className="field-label" style={{ marginBottom: 6 }}>Add or change a rule</div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
                  <input placeholder="Supplier GSTIN (15 characters)" maxLength={15} value={ruleForm.gstin} onChange={(e) => setRuleForm({ ...ruleForm, gstin: e.target.value.toUpperCase() })} style={{ ...inputSm, width: 220 }} />
                  <input placeholder="Supplier name" maxLength={120} value={ruleForm.name} onChange={(e) => setRuleForm({ ...ruleForm, name: e.target.value })} style={{ ...inputSm, width: 280 }} />
                </div>
                <textarea
                  placeholder="Layout hint: how this supplier prints its invoice (optional)"
                  maxLength={8000}
                  rows={5}
                  value={ruleForm.hint}
                  onChange={(e) => setRuleForm({ ...ruleForm, hint: e.target.value })}
                  style={{ width: '100%', maxWidth: 760, minHeight: 110, maxHeight: 320, overflowY: 'auto', resize: 'vertical', fontSize: 13, padding: 8, boxSizing: 'border-box' }}
                />
                <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', margin: '8px 0', fontSize: 13 }}>
                  <label><input type="checkbox" checked={ruleForm.firstCopyOnly} onChange={(e) => setRuleForm({ ...ruleForm, firstCopyOnly: e.target.checked })} /> Read only the first copy</label>
                  <label><input type="checkbox" checked={ruleForm.noHeaderDiscount} onChange={(e) => setRuleForm({ ...ruleForm, noHeaderDiscount: e.target.checked })} /> Ignore any invoice-level discount</label>
                  <label><input type="checkbox" checked={ruleForm.linesFromPrintedTaxable} onChange={(e) => setRuleForm({ ...ruleForm, linesFromPrintedTaxable: e.target.checked })} /> Line taxable is the printed Taxable Value</label>
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <button className="btn btn-primary btn-sm" onClick={saveRule}>Save rule</button>
                  {ruleMsg && <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>{ruleMsg}</span>}
                </div>
              </div>
            </div>
          </>
        )}

        {!isSuperAdmin && (
          <>
            <h2 style={{ marginTop: 16 }}>Item &amp; Vendor Master</h2>
            <div className="card">
              <p style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 0 }}>
                Upload an Excel/CSV file with headers in the first row. Item Master needs <strong>Part No</strong> and{' '}
                <strong>Internal Code</strong> columns (Description optional). Vendor Master needs <strong>GSTIN</strong> and{' '}
                <strong>Vendor Name</strong> columns (Vendor Code optional). Re-uploading updates existing rows rather than duplicating them.
              </p>
              <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap' }}>
                <div>
                  <div className="field-label" style={{ marginBottom: 6 }}>Item Master</div>
                  <input
                    ref={itemFileRef}
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    style={{ display: 'none' }}
                    onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadMaster('items', f); e.target.value = ''; }}
                  />
                  <button className="btn btn-outline btn-sm" onClick={() => itemFileRef.current?.click()}>Upload Item Master</button>
                  {itemMasterStatus && <div style={{ fontSize: 12, marginTop: 6, color: 'var(--text-muted)' }}>{itemMasterStatus}</div>}
                </div>
                <div>
                  <div className="field-label" style={{ marginBottom: 6 }}>Vendor Master</div>
                  <input
                    ref={vendorFileRef}
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    style={{ display: 'none' }}
                    onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadMaster('vendors', f); e.target.value = ''; }}
                  />
                  <button className="btn btn-outline btn-sm" onClick={() => vendorFileRef.current?.click()}>Upload Vendor Master</button>
                  {vendorMasterStatus && <div style={{ fontSize: 12, marginTop: 6, color: 'var(--text-muted)' }}>{vendorMasterStatus}</div>}
                </div>
              </div>
            </div>

            <h2>Logins</h2>
            <div className="card" style={{ padding: 0 }}>
              <table>
                <thead><tr><th>Name</th><th>Email</th><th>Password</th><th>Role</th><th></th></tr></thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.id}>
                      {editingUserId === u.id ? (
                        <>
                          <td><input value={editUser.name} onChange={(e) => setEditUser({ ...editUser, name: e.target.value })} style={inputSm} /></td>
                          <td><input type="email" value={editUser.email} onChange={(e) => setEditUser({ ...editUser, email: e.target.value })} style={inputSm} /></td>
                          <td><input type="password" placeholder="Leave blank to keep" minLength={8} value={editUser.password} onChange={(e) => setEditUser({ ...editUser, password: e.target.value })} style={inputSm} /></td>
                          <td>
                            {isSuperAdmin && u.role !== 'SUPER_ADMIN' ? (
                              <select value={editUser.role} onChange={(e) => setEditUser({ ...editUser, role: e.target.value })} style={inputSm}>
                                <option value="CLIENT_STAFF">Client Staff</option>
                                <option value="CLIENT_ADMIN">Client Admin</option>
                                <option value="SCANNER">Scanner (capture only)</option>
                              </select>
                            ) : ROLE_LABEL[u.role]}
                          </td>
                          <td style={{ display: 'flex', gap: 6 }}>
                            <button className="btn btn-primary btn-sm" disabled={savingUser} onClick={() => saveEditUser(u.id)}>{savingUser ? 'Saving…' : 'Save'}</button>
                            <button className="btn btn-outline btn-sm" onClick={cancelEditUser}>Cancel</button>
                          </td>
                        </>
                      ) : (
                        <>
                          <td>{u.name}</td>
                          <td>{u.email}</td>
                          <td style={{ color: 'var(--text-muted)', fontSize: 12 }}>••••••••</td>
                          <td>{ROLE_LABEL[u.role]}</td>
                          <td style={{ display: 'flex', gap: 6 }}>
                            {u.role === 'CLIENT_STAFF' && (
                              <>
                                <button className="btn btn-outline btn-sm" onClick={() => startEditUser(u)}>Edit</button>
                                <button className="btn btn-danger btn-sm" onClick={() => deleteUser(u)}>Delete</button>
                              </>
                            )}
                          </td>
                        </>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <form onSubmit={createUser} className="card" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr auto', gap: 10, alignItems: 'end' }}>
              <div>
                <div className="field-label">Name</div>
                <input required value={newUser.name} onChange={(e) => setNewUser({ ...newUser, name: e.target.value })} style={inputMd} />
              </div>
              <div>
                <div className="field-label">Email</div>
                <input required type="email" value={newUser.email} onChange={(e) => setNewUser({ ...newUser, email: e.target.value })} style={inputMd} />
              </div>
              <div>
                <div className="field-label">Password</div>
                <input required type="password" minLength={8} value={newUser.password} onChange={(e) => setNewUser({ ...newUser, password: e.target.value })} style={inputMd} />
              </div>
              <button type="submit" disabled={creatingUser} className="btn btn-primary">{creatingUser ? 'Creating…' : 'Add Login'}</button>
            </form>
          </>
        )}
      </div>
      <Footer />
    </>
  );
}

function StatCard({ label, value, color }: { label: string; value: number | string; color?: string }) {
  return (
    <div className="card">
      <div style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 6 }}>{label}</div>
      <div style={{ fontSize: 28, fontWeight: 700, color: color ?? 'inherit' }}>{value}</div>
    </div>
  );
}

function LabeledRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
      <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>{label}</span>
      {children}
    </div>
  );
}

const inputSm: React.CSSProperties = { width: '100%', padding: '5px 8px', borderRadius: 6, border: '1px solid var(--border)', fontFamily: 'inherit', fontSize: 13 };
const inputMd: React.CSSProperties = { width: '100%', padding: '9px 12px', borderRadius: 6, border: '1px solid var(--border)', fontFamily: 'inherit' };
