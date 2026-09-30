import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession, hashPassword } from '@/lib/auth';

/**
 * PATCH /api/admin/users/:id — edit name/email/password/client for a login.
 * DELETE /api/admin/users/:id — remove a login.
 * SUPER_ADMIN — full access, with two safety rails: can't delete yourself (avoid
 * locking yourself out by accident), and can't delete the last remaining SUPER_ADMIN
 * account (avoid locking EVERYONE out of admin).
 * CLIENT_ADMIN — can only edit/delete a CLIENT_STAFF account belonging to their own
 * client; never another CLIENT_ADMIN, never SUPER_ADMIN, never another client's user,
 * and can never move a user to a different client or role.
 */
async function assertClientAdminCanTouch(session: { role: string; clientId: string | null }, targetId: string) {
  if (session.role !== 'CLIENT_ADMIN') return null;
  const target = await prisma.user.findUnique({ where: { id: targetId } });
  if (!target || target.clientId !== session.clientId || target.role !== 'CLIENT_STAFF') {
    return NextResponse.json({ error: 'Admin access required' }, { status: 403 });
  }
  return null;
}

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const session = await getSession();
  if (!session || (session.role !== 'SUPER_ADMIN' && session.role !== 'CLIENT_ADMIN')) {
    return NextResponse.json({ error: 'Admin access required' }, { status: 403 });
  }
  const forbidden = await assertClientAdminCanTouch(session, params.id);
  if (forbidden) return forbidden;

  const body = await req.json();
  const data: Record<string, unknown> = {};

  if (typeof body.name === 'string' && body.name.trim()) data.name = body.name.trim();
  if (typeof body.email === 'string' && body.email.trim()) {
    const email = body.email.toLowerCase().trim();
    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing && existing.id !== params.id) {
      return NextResponse.json({ error: 'Another user already has that email' }, { status: 409 });
    }
    data.email = email;
  }
  if (typeof body.password === 'string' && body.password) {
    if (body.password.length < 8) {
      return NextResponse.json({ error: 'Password must be at least 8 characters' }, { status: 400 });
    }
    data.passwordHash = await hashPassword(body.password);
  }
  // Only SUPER_ADMIN may move a user between clients/roles — CLIENT_ADMIN can only
  // touch name/email/password for their own already-scoped CLIENT_STAFF accounts.
  if (session.role === 'SUPER_ADMIN' && body.clientId !== undefined) data.clientId = body.clientId || null;

  if (Object.keys(data).length === 0) {
    return NextResponse.json({ error: 'No valid fields to update' }, { status: 400 });
  }

  const user = await prisma.user.update({
    where: { id: params.id },
    data,
    select: { id: true, email: true, name: true, role: true, clientId: true },
  });
  return NextResponse.json({ user });
}

export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  const session = await getSession();
  if (!session || (session.role !== 'SUPER_ADMIN' && session.role !== 'CLIENT_ADMIN')) {
    return NextResponse.json({ error: 'Admin access required' }, { status: 403 });
  }
  const forbidden = await assertClientAdminCanTouch(session, params.id);
  if (forbidden) return forbidden;

  if (params.id === session.userId) {
    return NextResponse.json({ error: "You can't delete your own account while logged in as it" }, { status: 400 });
  }

  const target = await prisma.user.findUnique({ where: { id: params.id } });
  if (!target) return NextResponse.json({ error: 'User not found' }, { status: 404 });

  if (target.role === 'SUPER_ADMIN') {
    const adminCount = await prisma.user.count({ where: { role: 'SUPER_ADMIN' } });
    if (adminCount <= 1) {
      return NextResponse.json({ error: 'Cannot delete the last remaining Trustline admin account' }, { status: 400 });
    }
  }

  await prisma.user.delete({ where: { id: params.id } });
  return NextResponse.json({ ok: true });
}
