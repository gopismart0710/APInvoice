import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';

// Estimated rates, used only to turn token counts into a rupee figure on the admin
// dashboard. Defaults are Gemini 3.6 Flash's published prices (USD per million tokens,
// valid through 31 Dec 2026) and an assumed exchange rate — override with
// GEMINI_PRICE_IN_USD_PER_M, GEMINI_PRICE_OUT_USD_PER_M, USD_INR in the env file.
const num = (v: string | undefined, d: number) => (v && !Number.isNaN(Number(v)) ? Number(v) : d);

/** GET /api/admin/ai-usage?days=30 — SUPER_ADMIN only. Gemini token use and estimated cost per client. */
export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role !== 'SUPER_ADMIN') {
    return NextResponse.json({ error: 'Admin access required' }, { status: 403 });
  }

  const days = Math.min(Math.max(parseInt(req.nextUrl.searchParams.get('days') || '30', 10) || 30, 1), 365);
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

  const priceIn = num(process.env.GEMINI_PRICE_IN_USD_PER_M, 0.75);
  const priceOut = num(process.env.GEMINI_PRICE_OUT_USD_PER_M, 3.75);
  const usdInr = num(process.env.USD_INR, 88);
  const costInr = (inTok: number, outTok: number) => ((inTok * priceIn + outTok * priceOut) / 1_000_000) * usdInr;

  const rows = await prisma.extractionUsage.findMany({ where: { createdAt: { gte: since } } });
  const clients = await prisma.client.findMany({ select: { id: true, name: true } });
  const nameOf = new Map<string, string>(clients.map((c: { id: string; name: string }) => [c.id, c.name]));

  const by = new Map<string, { clientId: string; name: string; extractions: number; failures: number; pages: number; promptTokens: number; outputTokens: number; thinkingTokens: number }>();
  for (const r of rows as {
    clientId: string; ok: boolean; pages: number; promptTokens: number; outputTokens: number; thinkingTokens: number;
  }[]) {
    const e = by.get(r.clientId) ?? { clientId: r.clientId, name: nameOf.get(r.clientId) ?? r.clientId, extractions: 0, failures: 0, pages: 0, promptTokens: 0, outputTokens: 0, thinkingTokens: 0 };
    e.extractions += 1;
    if (!r.ok) e.failures += 1;
    e.pages += r.pages;
    e.promptTokens += r.promptTokens;
    e.outputTokens += r.outputTokens;
    e.thinkingTokens += r.thinkingTokens;
    by.set(r.clientId, e);
  }

  const perClient = Array.from(by.values())
    .map((e) => {
      const estCostInr = costInr(e.promptTokens, e.outputTokens + e.thinkingTokens);
      return { ...e, estCostInr, estCostPerInvoiceInr: e.extractions ? estCostInr / e.extractions : 0 };
    })
    .sort((a, b) => b.estCostInr - a.estCostInr);

  const total = perClient.reduce(
    (t, e) => ({
      extractions: t.extractions + e.extractions,
      failures: t.failures + e.failures,
      pages: t.pages + e.pages,
      promptTokens: t.promptTokens + e.promptTokens,
      outputTokens: t.outputTokens + e.outputTokens,
      thinkingTokens: t.thinkingTokens + e.thinkingTokens,
      estCostInr: t.estCostInr + e.estCostInr,
    }),
    { extractions: 0, failures: 0, pages: 0, promptTokens: 0, outputTokens: 0, thinkingTokens: 0, estCostInr: 0 },
  );

  return NextResponse.json(
    {
      days,
      assumptions: { priceInUsdPerM: priceIn, priceOutUsdPerM: priceOut, usdInr },
      total: { ...total, estCostPerInvoiceInr: total.extractions ? total.estCostInr / total.extractions : 0 },
      perClient,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
