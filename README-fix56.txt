fix56 - data-fidelity checkpoint for the invoice-level discount.
Changed: src/lib/extraction.ts. New: src/lib/fidelity.ts.
No database change. Unzip, commit, push, then rebuild the tinvoice container.
After deploy, click "Extract again" on INV-1076 (and any invoice showing a discount) to re-check it.
Rule: a whole-invoice discount is kept only when the printed Sub Total minus taxable equals it.
If the printed Sub Total equals taxable, the discount is removed and a warning is shown.
