import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';
import { buildDraft } from '@/lib/grpo-draft';

/**
 * GET /api/grpo-drafts?date=YYYY-MM-DD — one Markdown document with the draft GRPO JSON and a curl
 * command for every invoice captured on that day (Indian time). Read-only: nothing is sent to the ERP.
 * The API key is never written into the document; curl reads it from the ERP_API_KEY variable.
 */
export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  if (session.role === 'SCANNER') return NextResponse.json({ error: 'Scanner logins can only capture invoices' }, { status: 403 });

  const date = req.nextUrl.searchParams.get('date') ?? '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return NextResponse.json({ error: 'date must be YYYY-MM-DD' }, { status: 400 });
  const clientId = session.role !== 'SUPER_ADMIN' ? session.clientId : req.nextUrl.searchParams.get('clientId');
  if (!clientId) return NextResponse.json({ error: 'clientId is required' }, { status: 400 });

  // Indian day: 00:00 to 24:00 IST (UTC+05:30)
  const start = new Date(`${date}T00:00:00+05:30`);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  const invoices = await prisma.invoice.findMany({
    where: { clientId, createdAt: { gte: start, lt: end } },
    include: { vendor: true, lineItems: { orderBy: { lineNo: 'asc' } } },
    orderBy: { createdAt: 'asc' },
  });

  const out: string[] = [];
  out.push(`# Draft GRPO review: ${date}`);
  out.push('');
  out.push(`${invoices.length} invoice(s) captured on ${date}. **Nothing in this document has been sent to the ERP.**`);
  out.push('');
  out.push('- Vendor code is blank until the ERP vendor master is available. Those drafts show a placeholder.');
  out.push('- The ERP draft GRPO endpoint is not confirmed yet. Replace `<ERP draft GRPO endpoint>` with the path the ERP team gives.');
  out.push('- Set the key in the terminal first, without writing it into a file: `read -s ERP_API_KEY`.');
  out.push('- The ERP server is only reachable from 9:30 am to 9 pm.');
  out.push('');

  for (const inv of invoices) {
    const { payload, issues, ok } = buildDraft(inv, inv.lineItems.map((l) => ({
      lineNo: l.lineNo,
      vendorItemCode: l.vendorItemCode,
      matchedInternalCode: l.matchedInternalCode,
      matchStatus: l.matchStatus,
      qty: l.qty,
      rate: l.rate,
      discount: l.discount,
      gstRate: l.gstRate,
      taxable: l.taxable,
      cgst: l.cgst,
      sgst: l.sgst,
      igst: l.igst,
      total: l.total,
      description: l.description,
    })));

    out.push(`## ${inv.invoiceNumber} · ${inv.vendor?.name ?? inv.vendorGstin ?? 'vendor not identified'}`);
    out.push('');
    out.push(`Status: ${ok ? 'ready to push' : 'not ready'}`);
    if (issues.length) {
      out.push('');
      out.push('Open points:');
      for (const i of issues) out.push(`- ${i}`);
    }
    out.push('');
    if (!ok) {
      out.push('JSON not generated. Fix the open points above, then download again.');
      out.push('');
      continue;
    }
    out.push('```json');
    out.push(JSON.stringify(payload, null, 2));
    out.push('```');
    out.push('');
    out.push('```bash');
    out.push('curl -s -w "\\nHTTP %{http_code}\\n" -X POST "http://49.204.232.44:8055/<ERP draft GRPO endpoint>" \\');
    out.push('  -H "Content-Type: application/json" \\');
    out.push('  -H "x-api-key: $ERP_API_KEY" \\');
    out.push("  --data-binary @- <<'JSON'");
    out.push(JSON.stringify(payload, null, 2));
    out.push('JSON');
    out.push('```');
    out.push('');
  }

  return new Response(out.join('\n'), {
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Content-Disposition': `attachment; filename="GRPO-drafts-${date}.md"`,
      'Cache-Control': 'no-store',
    },
  });
}
