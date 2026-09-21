import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession, hashPassword } from '@/lib/auth';

/**
 * SUPER_ADMIN only — create/list login accounts. A CLIENT_STAFF account is the
 * retailer's own staff login (Q8), scoped to exactly one client.
 */
export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role !== 'SUPER_ADMIN') {
    return NextResponse.json({ error: 'Admin access required' }, { status: 403 });
  }
  const clientId = req.nextUrl.searchParams.get('clientId');
  const users = await prisma.user.findMany({
    where: clientId ? { clientId } : undefined,
    select: { id: true, email: true, name: true, role: true, clientId: true, createdAt: true },
    orderBy: { createdAt: 'asc' },
  });
  return NextResponse.json({ users });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role !== 'SUPER_ADMIN') {
    return NextResponse.json({ error: 'Admin access required' }, { status: 403 });
  }

  const { email, password, name, role = 'CLIENT_STAFF', clientId } = await req.json();
  if (!email || !password || !name) {
    return NextResponse.json({ error: 'email, password and name are required' }, { status: 400 });
  }
  if (password.length < 8) {
    return NextResponse.json({ error: 'Password must be at least 8 characters' }, { status: 400 });
  }
  if (role === 'CLIENT_STAFF' && !clientId) {
    return NextResponse.json({ error: 'clientId is required for a CLIENT_STAFF account' }, { status: 400 });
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
