# Run from the tinvoice folder:  python3 scripts/patch-schema.py
# Adds the LR fields to Client and Invoice, and appends the LR models. Makes a .bak copy first.
import re, shutil, pathlib, sys

schema = pathlib.Path('prisma/schema.prisma')
addition = pathlib.Path('prisma/lr-models.prisma').read_text()
text = schema.read_text()

if 'model LorryReceipt' in text:
    sys.exit('LR models already present. Nothing changed.')

shutil.copy(schema, 'prisma/schema.prisma.bak')

def insert_after(src, anchor, line):
    if src.count(anchor) != 1:
        sys.exit(f'Anchor not found exactly once: {anchor!r}')
    return src.replace(anchor, anchor + '\n' + line, 1)

text = insert_after(text, '  payments          Payment[]', '  lorryReceipts     LorryReceipt[]')
text = insert_after(text, '  razorpayCustomerId String?', '  rcmRatePercent    String?                          # LR transporter RCM rate, e.g. 18 (pending CA confirmation)')
text = insert_after(text, '  pages             InvoicePage[]', '  lrAllocations     LrAllocation[]')
text = text.rstrip() + '\n' + addition
schema.write_text(text)
print('Schema patched. Backup at prisma/schema.prisma.bak')
