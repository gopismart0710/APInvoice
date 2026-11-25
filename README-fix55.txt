fix55 - high-confidence item codes are accepted automatically.
Change: src/lib/itemMatch.ts only. No database change.
Run after fix54 is live: unzip, commit, push, rebuild the tinvoice container.
Existing invoices that still show "suggested" lines keep needing a confirm click.
