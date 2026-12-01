# Run from the tinvoice folder:  python3 scripts/patch-schema-fix76.py
# Adds two optional fields: LineItem.lineNo (printed Sl. No. order) and Invoice.reconcileNotes (6/8 correction log).
# Makes a .bak copy first. Safe to re-run: it stops if the fields already exist.
import pathlib, shutil, sys

schema = pathlib.Path('prisma/schema.prisma')
text = schema.read_text()

if 'lineNo            Int?' in text or 'reconcileNotes' in text:
    sys.exit('fix76 fields already present. Nothing changed.')

lines = text.split('\n')

def insert_after_unique(prefix, new_line):
    hits = [i for i, l in enumerate(lines) if l.startswith(prefix)]
    if len(hits) != 1:
        sys.exit(f'expected one line starting with {prefix!r}, found {len(hits)}. Nothing changed.')
    lines.insert(hits[0] + 1, new_line)

insert_after_unique('  matched           Boolean', '  lineNo            Int?                                 // printed Sl. No. on the invoice, for export order')
insert_after_unique('  pageCount         Int', '  reconcileNotes    Json?                                // log of automatic 6/8 corrections and totals check')

shutil.copy(schema, 'prisma/schema.prisma.bak')
schema.write_text('\n'.join(lines))
print('fix76 fields added. Backup at prisma/schema.prisma.bak')
