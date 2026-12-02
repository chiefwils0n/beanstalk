# Tax form templates

Blank IRS forms that Beanstalk fills in. They are U.S. government works in the public domain.

| File | Form | Revision | Source |
|---|---|---|---|
| `f1099int.pdf` | Form 1099-INT, Interest Income | Rev. January 2024 | https://www.irs.gov/pub/irs-pdf/f1099int.pdf (fetched 2026-12-02) |

When the IRS revises a form, replace the file and check the field positions in
`src/lib/form1099IntPdf.ts` still match.
