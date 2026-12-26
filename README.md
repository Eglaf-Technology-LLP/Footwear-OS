# Footwear OS

Billing, stock and staff control for footwear wholesale and retail businesses with several stores. It handles handmade items that arrive without barcodes, batches bought at different prices, and several salespeople sharing a counter. It is built for one client first and then as a product for footwear and small retail businesses in India.

- Product blueprint (research, modules, roadmap): [docs/blueprint.pdf](docs/blueprint.pdf)
- Design decisions and why: [docs/decisions.md](docs/decisions.md)
- Screens from the browser test: [docs/screenshots](docs/screenshots)

## Status on 27 December 2026

| Part | State |
| --- | --- |
| Business rules: GST per pair (₹2,500 slab), discount limits and approvals, floor price, secret price code, oldest-lot-first, tag barcode, GST bill numbers, shift close | Done, unit-tested ([src/domain](src/domain)) |
| Database: multi-tenant Supabase schema, row-level security, server functions `post_bill` (recomputes every amount), `decide_approval`, `cancel_bill`, `close_shift`, `set_staff_pin`, `counter_staff` | Done. Security-reviewed; every attack found is a regression test on PGlite ([tests/db](tests/db)). Not yet deployed to a Supabase project |
| Counter prototype: PIN switching, photo grid, scan, approvals from the owner's or manager's phone, both GST slabs on one bill, receipt, WhatsApp link, shift open and close, tags, stock grid, bills and cancel requests | Works in the browser with demo data saved in localStorage. Not yet connected to Supabase |
| Stock in: new designs with a phone photo, vendors and karigar, deliveries and old stock by size, freight shared per pair, floor and loss checks, tags for the new lot | Works in the browser, owner and manager only. Purchase GST and vendor payments are not recorded yet |
| Stock count by scan or by typing, hidden system figure while counting, recount when a size sells meanwhile, reasons for differences; lot corrections by the owner with the old values kept | Works in the browser |
| Not started | Exchange and return, wholesale, karigar job work, multi-store transfers, e-invoice, accounts, real sync, installable offline app (service worker), printing tested on real thermal printers |

## Run it

```sh
npm install
npm run dev          # http://localhost:8080
npm test             # 112 unit and database tests
npm run e2e          # browser tests of the demo, stock entry and stock count; first run: npx playwright install chromium
```

`npm run e2e` can reuse a Chromium that is already on the machine: set `PW_CHROMIUM_PATH` to its executable.

## Client demo, about 10 minutes

1. Open http://localhost:8080 and enter PIN 3333 (Priya, salesperson, 10% discount limit). The PIN screen lists all demo PINs.
2. **Shift & cash**: count the opening cash, then **Open shift**.
3. **Counter**: type `jutti gulabi` or `mojdi 8` to show Hinglish search. Tap *Velvet wedding mojdi*, then size 8. This is an untagged pair, so the oldest lot is picked.
4. **Tags**: copy any tag code, paste it into the counter search and press Enter. That is a scan.
5. Tap the mojdi's price and type 2800. It shows *needs manager approval*; tap **Send for approval**.
6. Open a second tab at http://localhost:8080/#/owner (the owner's phone) and tap **Approve**, or send a counter price. The switch at the top turns it into the manager's phone, which may approve only up to the manager's 15%.
7. Back on the counter the line shows *Approved by Rakesh*. **Save bill** (F9). The receipt has a GST 18% line and a 5% line.
8. **Shift & cash**: count the notes and close. Staff do not see the expected cash until they close (blind close).
9. **Bills**: tap **Cancel**, give a reason and send it; approve it on the phone tab. The bill is marked cancelled and its pairs go back into stock.

To show stock entry, change to PIN 1111 (Rakesh, owner), open **Stock in**, add a design with a photo, enter pairs and prices, **Save to stock**, then **Print tags**. To count, open **Stock** and tap **Count stock**.

Nothing is approved at the counter, not even by the owner's PIN: approvals and cancellations come only from the owner's or a manager's phone. The owner's own counter limit is 15%.

The ↺ button in the header resets the demo data.

## Layout

| Folder | What it holds |
| --- | --- |
| `src/domain` | Pure business rules, no React and no database. Money is always integer paise. |
| `src/data` | Local stores (zustand) shaped like the database tables, demo data, cart logic, the `post_bill` payload |
| `src/features` | Screens: counter, owner, shift, stockin, tags, stock, count, bills |
| `supabase/migrations` | Schema, row-level security and server functions |
| `tests/db` | Runs the real migrations on PGlite with a stand-in for Supabase auth |
| `e2e` | Playwright tests of the demo, stock entry and stock count; they write the screenshots in `docs/screenshots` |

## Connecting Supabase (next step)

1. Create a Supabase project in the Mumbai region.
2. `npx supabase link`, then `npx supabase db push` to apply the migrations.
3. Copy `.env.example` to `.env` and fill in the project URL and anon key.
4. Replace the simulated sync in `src/App.tsx` with `supabase.rpc('post_bill', { p_bill: toPostBillPayload(...) })` from `src/data/sync.ts`. Replace the shared localStorage approvals with a Realtime subscription on `approval_requests`.

## Questions for the client's CA

- For tax-inclusive prices, a pair stays at 5% up to ₹2,625 inclusive, because its value at 5% is then ₹2,500 or less. Confirm this reading.
- A bill-level discount is spread across pairs by value before the slab is tested. Confirm.
