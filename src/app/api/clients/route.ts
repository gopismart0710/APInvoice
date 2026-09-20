import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

/**
 * Minimal client list/create so the dashboard doesn't need direct DB access to onboard
 * a new retailer. GET lists all clients; POST creates one.
 */
export async function GET() {
  const clients = await prisma.client.findMany({ orderBy: { createdAt: 'asc' } });
  return NextResponse.json({ clients });
}

export async function POST(req: NextRequest) {
  const { name, requiresApproval = true, outputMode = 'EXCEL' } = await req.json();
  if (!name) return NextResponse.json({ error: 'name is required' }, { status: 400 });

  const client = await prisma.client.create({
    data: { name, requiresApproval, outputMode },
  });
  return NextResponse.json({ client });
}
