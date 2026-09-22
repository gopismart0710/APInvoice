'use client';

import { useEffect, useState } from 'react';
import { Header, Footer } from '@/components/Chrome';

interface ClientRow {
  id: string;
  name: string;
  requiresApproval: boolean;
  outputMode: 'EXCEL' | 'ERP' | 'BOTH';
  erpType: string | null;
}

interface UserRow {
  id: string;
  email: string;
  name: string;
  role: 'SUPER_ADMIN' | 'CLIENT_STAFF';
  clientId: string | null;
}

export default function AdminPage() {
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

  const load = async () => {
    const [cRes, uRes] = await Promise.all([fetch('/api/clients'), fetch('/api/admin/users')]);
    const cData = await cRes.json();
    const uData = await uRes.json();
    setClients(cData.clients ?? []);
    setUsers(uData.users ?? []);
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

  return (
    <>
      <Header userName="Admin" isAdmin />
      <div className="container">
        <a href="/" style={{ fontSize: 13, color: 'var(--text-muted)', textDecoration: 'none' }}>&larr; Back to dashboard</a>
        <h2 style={{ marginTop: 16 }}>Clients</h2>
        {error && <div style={{ color: 'var(--danger)', marginBottom: 12, fontSize: 14 }}>{error}</div>}

        <div className="card" style={{ padding: 0 }}>
          <table>
            <thead>
              <tr>
                <th>Name</th>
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

        <h2>Logins</h2>
        <div className="card" style={{ padding: 0 }}>
          <table>
            <thead>
              <tr><th>Name</th><th>Email</th><th>Password</th><th>Role</th><th>Client</th><th></th></tr>
            </thead>
            <tbody>
              {users.map((u) => (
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
                      <td>{u.role === 'SUPER_ADMIN' ? 'Trustline Admin' : 'Client Staff'}</td>
                      <td>{clients.find((c) => c.id === u.clientId)?.name ?? '—'}</td>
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
                      <td>{u.role === 'SUPER_ADMIN' ? 'Trustline Admin' : 'Client Staff'}</td>
                      <td>{clients.find((c) => c.id === u.clientId)?.name ?? '—'}</td>
                      <td style={{ display: 'flex', gap: 6 }}>
                        <button className="btn btn-outline btn-sm" onClick={() => startEditUser(u)}>Edit</button>
                        <button className="btn btn-danger btn-sm" onClick={() => deleteUser(u)}>Delete</button>
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <form onSubmit={createUser} className="card" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr auto', gap: 10, alignItems: 'end' }}>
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
          <div>
            <div className="field-label">Role</div>
            <select value={newUser.role} onChange={(e) => setNewUser({ ...newUser, role: e.target.value })} className="btn btn-outline btn-sm" style={{ width: '100%' }}>
              <option value="CLIENT_STAFF">Client Staff</option>
              <option value="SUPER_ADMIN">Trustline Admin</option>
            </select>
          </div>
          {newUser.role === 'CLIENT_STAFF' && (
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
