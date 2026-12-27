# GST rules used in the app, and where they come from

Read on 27 December 2026. Rates, forms and dates change: the CA confirms them before filing.

| Rule | Source |
| --- | --- |
| GSTR-3B table 4: 4(A) has all credit, also blocked credit; blocked for good in 4(B)(1); held back for now in 4(B)(2); taken again in 4(A)(5) and 4(D)(1); credit restricted by place of supply in 4(D)(2). 3.2 by place of supply | Circular 170/02/2022-GST, 6 July 2022 |
| 3.2 is filled by the portal from GSTR-1 and cannot be typed, from November 2025 | GSTN advisory, 5 December 2025 |
| Order of credit: IGST first; then CGST and SGST; these never pay each other. After IGST credit is used up, CGST or SGST credit pays IGST in any order, from February 2026 | CGST Act sections 49 and 49A, rule 88A; GSTN advisory, 19 February 2026 |
| Reverse charge tax, interest and late fee only in money; no late fee on IGST | GST portal, manual of GSTR-3B |
| Due dates: GSTR-1 on the 11th, GSTR-3B on the 20th; QRMP: IFF and GSTR-1 on the 13th, PMT-06 on the 25th, GSTR-3B on the 22nd or 24th by state | Notification 82/2020-Central Tax, 10 November 2020 |

## Not certain: CA to confirm

- Dates are often moved by a notification (GSTR-3B of March 2026 was). The app shows the usual ones.
- GSTR-4 on 30 June, GSTR-9 on 31 December and who is let off, and the last day for credit (30 November, section 16(4)) were not read again on an official page.
- Whether rent or freight is under reverse charge, and which GST is blocked by section 17(5), is chosen by the owner on each bill.
- Late fee and interest are typed from the portal; the app does not work them out.

## Formats

- **GSTR-2B JSON.** GSTN publishes no formal schema. The reader follows the files that the open-source project india-compliance reads (version 4). No file of the real portal has been tried; the page says so. The Excel file is not read.
- **GSTR-3B JSON.** The format is known only from other people's software, so the app makes none.
