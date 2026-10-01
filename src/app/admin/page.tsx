'use client';

import { useEffect, useRef, useState } from 'react';
import { Header, Footer } from '@/components/Chrome';

interface ClientRow {
  id: string;
  name: string;
  requiresApproval: boolean;
  outputMode: 'EXCEL' | 'ERP' | 'BOTH';
  erpType: string | null;
  planTier: 'STANDARD' | 'PREMIUM';
  status: 'PENDING_PAYMENT' | 'ACTIVE' | 'SUSPENDED';
  invoiceLimit: number | null;
  currentPeriodEnd: string | null;
}

interface UserRow {
  id: string;
  email: string;
  name: string;
  role: 'SUPER_ADMIN' | 'CLIENT_ADMIN' | 'CLIENT_STAFF';
  clientId: string | null;
}

interface SessionUser {
  name: string;
  role: 'SUPER_ADMIN' | 'CLIENT_ADMIN' | 'CLIENT_STAFF';
  clientId: string | null;
  clientName: string | null;
}

const ROLE_LABEL: Record<string, string> = {
  SUPER_ADMIN: 'Trustline Admin',
  CLIENT_ADMIN: 'Client Admin',
  CLIENT_STAFF: 'Client Staff',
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

export default function AdminPage() {
  const [me, setMe] = useState<SessionUser | null>(null);
  const isSuperAdmin = me?.role === 'SUPER_ADMIN';

  const [clients, setClients] = useState<ClientRow[]>([]);
  const [users, setUsers] = useState<UserRow[]>([]);
  const [newClientName, setNewClientName] = useState('');
  const [savingClientId, setSavingClientId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [newUser, setNewUser] = useState({ email: '', password: '', name: '', role: 'CLIENT_STAFF', clientId: '' });
  const [creatingUser, setCreatingUser] = useState(false);
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [editUser, setEditUser] = useState({ name: '', email: '', password: '' });
  const [savingUser, setSavingUser] = useState(false);

  // Item Master / Vendor Master upload — CLIENT_ADMIN uploads for their own client;
  // SUPER_ADMIN picks which client first.
  const [masterClientId, setMasterClientId] = useState('');
  const [itemMasterStatus, setItemMasterStatus] = useState<string | null>(null);
  const [vendorMasterStatus, setVendorMasterStatus] = useState<string | null>(null);
  const itemFileRef = useRef<HTMLInputElement>(null);
  const vendorFileRef = useRef<HTMLInputElement>(null);

  const load = async () => {
    const meRes = await fetch('/api/auth/me', { cache: 'no-store' });
    const meData = await meRes.json();
    setMe(meData.user ?? null);
    if (meData.user?.role !== 'SUPER_ADMIN' && meData.user?.clientId) {
      setMasterClientId(meData.user.clientId);
    }

    const [cRes, uRes] = await Promise.all([fetch('/api/clients', { cache: 'no-store' }), fetch('/api/admin/users', { cache: 'no-store' })]);
    const cData = await cRes.json();
    const uData = await uRes.json();
    setClients(cData.clients ?? []);
    setUsers(uData.users ?? []);
    if (meData.user?.role === 'SUPER_ADMIN' && !masterClientId && cData.clients?.length) {
      setMasterClientId(cData.clients[0].id);
    }
  };

  useEffect(() => { load(); }, []);

  const updateClient = async (id: string, patch: Partial<ClientRow>) => {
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
    const res = await fetch('/api/admin/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newUser),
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
    setEditUser({ name: u.name, email: u.email, password: '' });
    setError(null);
  };

  const cancelEditUser = () => {
    setEditingUserId(null);
    setEditUser({ name: '', email: '', password: '' });
  };

  const saveEditUser = async (id: string) => {
    setSavingUser(true);
    setError(null);
    const patch: Record<string, string> = { name: editUser.name, email: editUser.email };
    if (editUser.password) patch.password = editUser.password;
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
        body: JSON.stringify({ clientId: masterClientId, base64 }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Import failed');
      setStatus(`Imported ${data.upserted} row${data.upserted === 1 ? '' : 's'}.`);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Import failed');
    }
  };

  // CLIENT_ADMIN only manages their own client's staff — visible list is already
  // scoped server-side, but the client column is pointless when there's only one.
  const visibleUsers = users;

  return (
    <>
      <Header userName={me?.name ?? 'Admin'} isAdmin />
      <div className="container">
        <a href="/" style={{ fontSize: 13, color: 'var(--text-muted)', textDecoration: 'none' }}>&larr; Back to dashboard</a>
        {error && <div style={{ color: 'var(--danger)', margin: '16px 0', fontSize: 14 }}>{error}</div>}

        {isSuperAdmin && (
          <>
            <h2 style={{ marginTop: 16 }}>Clients</h2>
            <div className="card" style={{ padding: 0 }}>
              <table>
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Plan</th>
                    <th>Status</th>
                    <th>Invoice Limit</th>
                    <th>Period Ends</th>
                    <th>Requires Approval</th>
                    <th>Output Mode</th>
                    <th>ERP Type</th>
                  </tr>
                </thead>
                <tbody>
                  {clients.map((c) => (
                    <tr key={c.id}>
                      <td>{c.name}</td>
                      <td>
                        <select
                          value={c.planTier}
                          disabled={savingClientId === c.id}
                          onChange={(e) => updateClient(c.id, { planTier: e.target.value as ClientRow['planTier'] })}
                          className="btn btn-outline btn-sm"
                        >
                          <option value="STANDARD">Standard</option>
                          <option value="PREMIUM">Premium</option>
                        </select>
                      </td>
                      <td>
                        <select
                          value={c.status}
                          disabled={savingClientId === c.id}
                          onChange={(e) => updateClient(c.id, { status: e.target.value as ClientRow['status'] })}
                          className="btn btn-outline btn-sm"
                          style={{
                            color: c.status === 'ACTIVE' ? 'var(--success, #1a7f37)' : c.status === 'SUSPENDED' ? 'var(--danger)' : 'var(--text-muted)',
                          }}
                        >
                          <option value="PENDING_PAYMENT">Pending payment</option>
                          <option value="ACTIVE">Active</option>
                          <option value="SUSPENDED">Suspended</option>
                        </select>
                      </td>
                      <td>
                        <input
                          defaultValue={c.invoiceLimit ?? ''}
                          placeholder="unlimited"
                          onBlur={(e) => {
                            const v = e.target.value.trim();
                            const n = v === '' ? null : Number(v);
                            if (n !== c.invoiceLimit) updateClient(c.id, { invoiceLimit: n });
                          }}
                          style={{ padding: '5px 8px', borderRadius: 6, border: '1px solid var(--border)', fontFamily: 'inherit', fontSize: 13, width: 80 }}
                        />
                      </td>
                      <td style={{ fontSize: 12 }}>
                        <div>{c.currentPeriodEnd ? new Date(c.currentPeriodEnd).toLocaleDateString() : '—'}</div>
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          disabled={savingClientId === c.id}
                          onClick={() => extendClient(c.id, 30)}
                          style={{ marginTop: 4 }}
                        >
                          +30 days
                        </button>
                      </td>
                      <td>
                        <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <input
                            type="checkbox"
                            checked={c.requiresApproval}
                            disabled={savingClientId === c.id}
                            onChange={(e) => updateClient(c.id, { requiresApproval: e.target.checked })}
                          />
                          {c.requiresApproval ? 'Staff must approve' : 'Auto-approved'}
                        </label>
                      </td>
                      <td>
                        <select
                          value={c.outputMode}
                          disabled={savingClientId === c.id}
                          onChange={(e) => updateClient(c.id, { outputMode: e.target.value as ClientRow['outputMode'] })}
                          className="btn btn-outline btn-sm"
                        >
                          <option value="EXCEL">Excel</option>
                          <option value="ERP">ERP push</option>
                          <option value="BOTH">Both</option>
                        </select>
                      </td>
                      <td>
                        <input
                          defaultValue={c.erpType ?? ''}
                          placeholder="e.g. SAP"
                          onBlur={(e) => { if (e.target.value !== (c.erpType ?? '')) updateClient(c.id, { erpType: e.target.value }); }}
                          style={{ padding: '5px 8px', borderRadius: 6, border: '1px solid var(--border)', fontFamily: 'inherit', fontSize: 13, width: 100 }}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <form onSubmit={createClient} className="card" style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              <input
                value={newClientName}
                onChange={(e) => setNewClientName(e.target.value)}
                placeholder="New client name (e.g. a new retailer)"
                style={{ flex: 1, padding: '9px 12px', borderRadius: 6, border: '1px solid var(--border)', fontFamily: 'inherit', fontSize: 14 }}
              />
              <button type="submit" className="btn btn-primary">Add Client</button>
            </form>
          </>
        )}

        <h2>Item &amp; Vendor Master</h2>
        <div className="card">
          {isSuperAdmin && (
            <div style={{ marginBottom: 16 }}>
              <div className="field-label">Client</div>
              <select value={masterClientId} onChange={(e) => setMasterClientId(e.target.value)} className="btn btn-outline btn-sm">
                {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
          )}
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
            <thead>
              <tr><th>Name</th><th>Email</th><th>Password</th><th>Role</th>{isSuperAdmin && <th>Client</th>}<th></th></tr>
            </thead>
            <tbody>
              {visibleUsers.map((u) => (
                <tr key={u.id}>
                  {editingUserId === u.id ? (
                    <>
                      <td>
                        <input
                          value={editUser.name}
                          onChange={(e) => setEditUser({ ...editUser, name: e.target.value })}
                          style={{ width: '100%', padding: '5px 8px', borderRadius: 6, border: '1px solid var(--border)', fontFamily: 'inherit', fontSize: 13 }}
                        />
                      </td>
                      <td>
                        <input
                          type="email"
                          value={editUser.email}
                          onChange={(e) => setEditUser({ ...editUser, email: e.target.value })}
                          style={{ width: '100%', padding: '5px 8px', borderRadius: 6, border: '1px solid var(--border)', fontFamily: 'inherit', fontSize: 13 }}
                        />
                      </td>
                      <td>
                        <input
                          type="password"
                          placeholder="Leave blank to keep"
                          minLength={8}
                          value={editUser.password}
                          onChange={(e) => setEditUser({ ...editUser, password: e.target.value })}
                          style={{ width: '100%', padding: '5px 8px', borderRadius: 6, border: '1px solid var(--border)', fontFamily: 'inherit', fontSize: 13 }}
                        />
                      </td>
                      <td>{ROLE_LABEL[u.role]}</td>
                      {isSuperAdmin && <td>{clients.find((c) => c.id === u.clientId)?.name ?? '—'}</td>}
                      <td style={{ display: 'flex', gap: 6 }}>
                        <button className="btn btn-primary btn-sm" disabled={savingUser} onClick={() => saveEditUser(u.id)}>
                          {savingUser ? 'Saving…' : 'Save'}
                        </button>
                        <button className="btn btn-outline btn-sm" onClick={cancelEditUser}>Cancel</button>
                      </td>
                    </>
                  ) : (
                    <>
                      <td>{u.name}</td>
                      <td>{u.email}</td>
                      <td style={{ color: 'var(--text-muted)', fontSize: 12 }}>••••••••</td>
                      <td>{ROLE_LABEL[u.role]}</td>
                      {isSuperAdmin && <td>{clients.find((c) => c.id === u.clientId)?.name ?? '—'}</td>}
                      <td style={{ display: 'flex', gap: 6 }}>
                        {(isSuperAdmin || u.role === 'CLIENT_STAFF') && (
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

        <form onSubmit={createUser} className="card" style={{ display: 'grid', gridTemplateColumns: isSuperAdmin ? '1fr 1fr 1fr 1fr auto' : '1fr 1fr 1fr auto', gap: 10, alignItems: 'end' }}>
          <div>
            <div className="field-label">Name</div>
            <input required value={newUser.name} onChange={(e) => setNewUser({ ...newUser, name: e.target.value })} style={{ width: '100%', padding: '9px 12px', borderRadius: 6, border: '1px solid var(--border)', fontFamily: 'inherit' }} />
          </div>
          <div>
            <div className="field-label">Email</div>
            <input required type="email" value={newUser.email} onChange={(e) => setNewUser({ ...newUser, email: e.target.value })} style={{ width: '100%', padding: '9px 12px', borderRadius: 6, border: '1px solid var(--border)', fontFamily: 'inherit' }} />
          </div>
          <div>
            <div className="field-label">Password</div>
            <input required type="password" minLength={8} value={newUser.password} onChange={(e) => setNewUser({ ...newUser, password: e.target.value })} style={{ width: '100%', padding: '9px 12px', borderRadius: 6, border: '1px solid var(--border)', fontFamily: 'inherit' }} />
          </div>
          {isSuperAdmin && (
            <div>
              <div className="field-label">Role</div>
              <select value={newUser.role} onChange={(e) => setNewUser({ ...newUser, role: e.target.value })} className="btn btn-outline btn-sm" style={{ width: '100%' }}>
                <option value="CLIENT_STAFF">Client Staff</option>
                <option value="CLIENT_ADMIN">Client Admin</option>
                <option value="SUPER_ADMIN">Trustline Admin</option>
              </select>
            </div>
          )}
          {isSuperAdmin && newUser.role !== 'SUPER_ADMIN' && (
            <div>
              <div className="field-label">Client</div>
              <select required value={newUser.clientId} onChange={(e) => setNewUser({ ...newUser, clientId: e.target.value })} className="btn btn-outline btn-sm" style={{ width: '100%' }}>
                <option value="">Select…</option>
                {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
          )}
          <button type="submit" disabled={creatingUser} className="btn btn-primary">{creatingUser ? 'Creating…' : 'Add Login'}</button>
        </form>
      </div>
      <Footer />
    </>
  );
}
