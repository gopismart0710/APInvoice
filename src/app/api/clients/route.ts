import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';

/**
 * Client list/create — SUPER_ADMIN only. Lists every retailer on the platform, so a
 * CLIENT_STAFF session must never reach this (that would leak other tenants' names).
 */
export async function GET() {
  const session = await getSession();
  if (!session || session.role !== 'SUPER_ADMIN') {
    return NextResponse.json({ error: 'Admin access required' }, { status: 403 });
  }
  const clients = await prisma.client.findMany({ orderBy: { createdAt: 'asc' } });
  return NextResponse.json({ clients }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role !== 'SUPER_ADMIN') {
    return NextResponse.json({ error: 'Admin access required' }, { status: 403 });
  }
  const { name, requiresApproval = true, outputMode = 'EXCEL' } = await req.json();
  if (!name) return NextResponse.json({ error: 'name is required' }, { status: 400 });

  const client = await prisma.client.create({
    data: { name, requiresApproval, outputMode },
  });
  return NextResponse.json({ client });
}
