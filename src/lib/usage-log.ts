import { prisma } from '@/lib/prisma';
import { USED_MODEL, PROVIDER, THINKING_LEVEL, UsageCollector } from '@/lib/extraction';

/** Records one extraction attempt's token use. Never throws — logging must not break uploads. */
export async function logExtractionUsage(args: {
  clientId: string;
  invoiceId?: string | null;
  kind: 'EXTRACT' | 'REEXTRACT';
  pages: number;
  usage: UsageCollector;
  ok: boolean;
  errorNote?: string;
}) {
  try {
    await prisma.extractionUsage.create({
      data: {
        clientId: args.clientId,
        invoiceId: args.invoiceId ?? null,
        kind: args.kind,
        model: USED_MODEL,
        thinkingLevel: PROVIDER === 'anthropic' ? null : (THINKING_LEVEL || null),
        pages: args.pages,
        geminiCalls: args.usage.calls,
        promptTokens: args.usage.promptTokens,
        outputTokens: args.usage.outputTokens,
        thinkingTokens: args.usage.thinkingTokens,
        totalTokens: args.usage.totalTokens,
        ok: args.ok,
        errorNote: args.errorNote ? args.errorNote.slice(0, 300) : null,
      },
    });
  } catch (e) {
    console.error('[usage-log] could not record usage', e);
  }
}
