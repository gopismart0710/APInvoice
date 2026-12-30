import { prisma } from '@/lib/prisma';
import { extractForSession, matchInvoiceItems } from '@/lib/extract-invoice';
import type { SessionPayload } from '@/lib/auth';

/**
 * Background worker for batch uploads. The browser sends the files once; the server then:
 *  1. checks each file's fingerprint and skips files already saved (no read),
 *  2. reads the rest one at a time with the same pipeline as a single upload,
 *  3. records each file's result, so the browser can show progress and the abstract.
 * It keeps going if the browser closes. On restart, unfinished jobs are picked up again.
 * A duplicate of an invoice already on file is not replaced; it is recorded as DUPLICATE.
 */

type FileRow = { id: string; seq: number; name: string; sha256: string | null; data: Uint8Array | null };
type Part = { base64: string; mimeType: string };

let running = false;

export async function runUploadJobs(): Promise<void> {
  if (running) return;
  running = true;
  try {
    for (;;) {
      const job = await prisma.uploadJob.findFirst({ where: { status: { in: ['RUNNING', 'MAPPING'] } }, orderBy: { createdAt: 'asc' } });
      if (!job) break;
      await runJob(job.id);
    }
  } catch (err) {
    console.error('[upload-jobs] worker stopped:', err);
  } finally {
    running = false;
  }
}

// How many files are read at the same time (UPLOAD_PARALLEL, default 2).
const PARALLEL = Math.max(1, Math.min(4, Number(process.env.UPLOAD_PARALLEL) || 2));

async function runJob(jobId: string): Promise<void> {
  const job = await prisma.uploadJob.findUniqueOrThrow({ where: { id: jobId } });
  // The same permissions as the person who started the upload; the pipeline reads only these fields.
  const session = { userId: job.userId ?? '', role: job.role, clientId: job.clientId, email: '', name: '' } as unknown as SessionPayload;
  const worker = async () => {
    for (;;) {
      const next = (await prisma.uploadJobFile.findFirst({
        where: { jobId, status: 'WAITING' },
        orderBy: { seq: 'asc' },
      })) as FileRow | null;
      if (!next) break;
      // Claim the file first, so two workers never read the same one.
      const claimed = await prisma.uploadJobFile.updateMany({ where: { id: next.id, status: 'WAITING' }, data: { status: 'READING' } });
      if (claimed.count === 0) continue;
      await processRow(job.clientId, session, next);
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, () => worker()));
  // Last step: match the items of every invoice saved in this batch, then the batch is done
  await prisma.uploadJob.update({ where: { id: jobId }, data: { status: 'MAPPING' } });
  const saved = (await prisma.uploadJobFile.findMany({ where: { jobId, status: 'SAVED' }, select: { invoiceIds: true } })) as { invoiceIds: string[] }[];
  const ids: string[] = [...new Set(saved.flatMap((f: { invoiceIds: string[] }) => f.invoiceIds))];
  for (const id of ids) {
    try {
      await matchInvoiceItems(id);
    } catch (err) {
      console.error('[upload-jobs] item mapping failed:', id, err);
    }
  }
  await prisma.uploadJob.update({ where: { id: jobId }, data: { status: 'DONE', finishedAt: new Date() } });
}

async function setRow(id: string, status: string, detail: string | null, invoiceIds: string[] = []) {
  await prisma.uploadJobFile.update({ where: { id }, data: { status, detail, invoiceIds, data: null } });
}

async function processRow(clientId: string, session: SessionPayload, row: FileRow): Promise<void> {
  const earlyIds: string[] = []; // invoices already saved from this file (kept if a later step fails)
  const reads: string[] = [];    // what was read from this file, shown while it is saved
  try {
    // 1. Already saved? Skip without reading.
    if (row.sha256) {
      const known = await prisma.invoice.findFirst({ where: { clientId, sourceFileSha256: row.sha256 }, select: { id: true } });
      if (known) return await setRow(row.id, 'SKIPPED', 'already saved', [known.id]);
    }

    // 2. Read it with the normal pipeline. Each invoice goes on the list as soon as it is saved.
    const { parts } = JSON.parse(Buffer.from(row.data ?? []).toString('utf8')) as { parts: Part[] };
    const res = await extractForSession(session, {
      clientId,
      files: parts,
      fileName: row.name,
      confirmDuplicate: false,
      deferItemMatch: true,
      // Show the page count while a multi-page file is read, e.g. "Reading page 3 of 6".
      onProgress: (done: number, total: number) => {
        if (total > 1) {
          prisma.uploadJobFile
            .update({ where: { id: row.id }, data: { detail: `Reading page ${done} of ${total}` } })
            .catch(() => undefined);
        }
      },
      // Shown on the row as soon as the file is read (not a duplicate), before it is saved.
      onRead: (info: { invoiceNumber: string; lineCount: number; totalAmount: string }) => {
        const amt = Number(info.totalAmount);
        const shown = Number.isFinite(amt) ? amt.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : info.totalAmount;
        reads.push(`${info.invoiceNumber} · ${info.lineCount} item${info.lineCount === 1 ? '' : 's'} · ₹${shown}`);
        prisma.uploadJobFile
          .update({ where: { id: row.id }, data: { detail: `Read: ${reads.join('; ')} · saving…` } })
          .catch(() => undefined);
      },
      onSaved: async (invoiceId: string) => {
        earlyIds.push(invoiceId);
        await prisma.uploadJobFile.update({ where: { id: row.id }, data: { status: 'SAVED', invoiceIds: [...earlyIds] } });
      },
    });
    const data = await res.json();

    if (data.duplicate) {
      const existingId: string | undefined = data.existing?.id;
      if (row.sha256 && existingId) {
        await prisma.invoice.updateMany({ where: { id: existingId, sourceFileSha256: null }, data: { sourceFileSha256: row.sha256 } });
      }
      const number = data.existing?.invoiceNumber ?? 'an invoice';
      const by = data.existing?.savedBy ? ` (saved by ${data.existing.savedBy})` : '';
      return await setRow(row.id, 'DUPLICATE', `${number} is already on file${by}; not replaced`, existingId ? [existingId] : []);
    }

    if (res.ok) {
      const saved: { id: string }[] = Array.isArray(data.invoices) ? data.invoices : data.invoice ? [data.invoice] : [];
      const notSaved: { pages: string; reason: string }[] = data.skipped ?? [];
      // A single file that gave one invoice gets its fingerprint, so a re-upload skips it.
      if (row.sha256 && saved.length === 1 && notSaved.length === 0) {
        await prisma.invoice.updateMany({ where: { id: saved[0].id, sourceFileSha256: null }, data: { sourceFileSha256: row.sha256 } });
      }
      const detail = notSaved.length > 0
        ? `${saved.length} saved; not saved: ${notSaved.map((s) => `${s.pages} (${s.reason})`).join('; ')}`
        : saved.length > 1 ? `${saved.length} invoices` : null;
      return await setRow(row.id, 'SAVED', detail, saved.map((s) => s.id));
    }

    const reasons: string[] = (data.skipped ?? []).map((s: { pages: string; reason: string }) => `${s.pages} (${s.reason})`);
    const message = data.error ?? 'not saved';
    return await setRow(row.id, 'FAILED', reasons.length ? `${message}: ${reasons.join('; ')}` : message);
  } catch (err) {
    console.error('[upload-jobs] file failed:', row.name, err);
    await setRow(row.id, 'FAILED', err instanceof Error ? err.message : String(err), earlyIds);
  }
}
