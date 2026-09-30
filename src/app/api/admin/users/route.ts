import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession, hashPassword } from '@/lib/auth';

/**
 * SUPER_ADMIN (Trustline) — full access to create/list any login account, across
 * clients, any role. CLIENT_ADMIN (a retailer's own admin) — scoped to exactly their
 * own client, and can only manage CLIENT_STAFF accounts there (never SUPER_ADMIN or
 * another CLIENT_ADMIN, and never another client's users).
 */
export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session || (session.role !== 'SUPER_ADMIN' && session.role !== 'CLIENT_ADMIN')) {
    return NextResponse.json({ error: 'Admin access required' }, { status: 403 });
  }
  const requestedClientId = req.nextUrl.searchParams.get('clientId');
  const clientId = session.role === 'CLIENT_ADMIN' ? session.clientId : requestedClientId;
  const users = await prisma.user.findMany({
    where: clientId ? { clientId } : undefined,
    select: { id: true, email: true, name: true, role: true, clientId: true, createdAt: true },
    orderBy: { createdAt: 'asc' },
  });
  return NextResponse.json({ users });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || (session.role !== 'SUPER_ADMIN' && session.role !== 'CLIENT_ADMIN')) {
    return NextResponse.json({ error: 'Admin access required' }, { status: 403 });
  }

  const body = await req.json();
  const { email, password, name } = body;
  let { role = 'CLIENT_STAFF', clientId } = body;

  // A CLIENT_ADMIN can only ever create CLIENT_STAFF accounts, and only under their own
  // client — ignore anything else the request claims.
  if (session.role === 'CLIENT_ADMIN') {
    role = 'CLIENT_STAFF';
    clientId = session.clientId;
  }

  if (!email || !password || !name) {
    return NextResponse.json({ error: 'email, password and name are required' }, { status: 400 });
  }
  if (password.length < 8) {
    return NextResponse.json({ error: 'Password must be at least 8 characters' }, { status: 400 });
  }
  if (role !== 'SUPER_ADMIN' && !clientId) {
    return NextResponse.json({ error: 'clientId is required for a CLIENT_ADMIN/CLIENT_STAFF account' }, { status: 400 });
  }

  const existing = await prisma.user.findUnique({ where: { email: String(email).toLowerCase().trim() } });
  if (existing) return NextResponse.json({ error: 'A user with that email already exists' }, { status: 409 });

  const user = await prisma.user.create({
    data: {
      email: String(email).toLowerCase().trim(),
      passwordHash: await hashPassword(password),
      name,
      role,
      clientId: role === 'SUPER_ADMIN' ? null : clientId,
    },
    select: { id: true, email: true, name: true, role: true, clientId: true },
  });

  return NextResponse.json({ user });
}
