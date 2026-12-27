# Footwear OS

Billing, stock and staff control for footwear wholesale and retail businesses with several stores. It handles handmade items that arrive without barcodes, batches bought at different prices, and several salespeople sharing a counter. It is built for one client first and then as a product for footwear and small retail businesses in India.

- Product blueprint (research, modules, roadmap): [docs/blueprint.pdf](docs/blueprint.pdf)
- Design decisions and why: [docs/decisions.md](docs/decisions.md)
- Screens from the browser test: [docs/screenshots](docs/screenshots)

## Status on 27 December 2026

Every module below works in the demo, with all data in one browser. The counter, shifts, bills, returns, udhaar, approvals, stock entry, staff and settings also work live on Supabase, shared by all devices.

| Group | Modules |
| --- | --- |
| Selling | Counter (scan or photo, approvals from a phone, cash, UPI, card, udhaar, credit notes, points, held bills), bills, exchange and return, offers, shift and cash |
| Stock | Stock in, tags, stock by size, stock count, lot corrections, transfers between stores and godown, reorder suggestions |
| Orders and wholesale | Wholesale (price lists, orders in sets, cartons, part dispatch, GST invoice), wedding and custom orders, karigar job work and material, online catalog and orders |
| People | Parties and udhaar, customers (sizes, points, consent, WhatsApp messages), staff (attendance, incentive, salary, advances) |
| Money | Vendor payments and debit notes, accounts, GST |
| Business | Reports, owner's phone, settings, backup |

The app opens and makes bills with no internet once it has been opened online (production build only).

Not done:

- **Supabase**: every module has its tables and server functions, but only the modules named above are connected to them. The live app is tested on a stand-in for Supabase, not yet with a real login.
- **Outside accounts**: WhatsApp messages open in WhatsApp for a person to send; e-way bill numbers are typed in; there is no payment gateway.
- **Government and Tally files**: the GSTR-1 JSON, e-invoice JSON and Tally XML are built from the published field lists but have not been tried in the GST offline tool, the e-invoice portal or Tally. GST on expenses and credit carried from last month are not counted. The CA must check every file.
- **Smaller gaps**: a saved wholesale order cannot be edited (close it and make a new one); a wedding order is delivered in one go; account entries always get today's date; TDS is not handled; the backup file is not encrypted.
- **Space**: a browser gives about 5 MB, photos included. The Backup page shows how much is used.
- **Hardware**: receipts and tags have not been printed on a real thermal printer, and no real scanner has been tried.

## Run it

```sh
npm install
npm run dev          # http://localhost:8080
npm test             # unit and database tests
npm run check        # types, unit, database and browser tests side by side
npm run e2e          # browser tests only; first run: npx playwright install chromium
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

## Start a real shop

In **Settings**, fill in the shop details and change your own PIN, then use **Start my own shop**. It removes the demo data, the reset button and the demo PIN list. Save a backup file often: clearing the browser's data deletes everything.

## Layout

| Folder | What it holds |
| --- | --- |
| `src/domain` | Pure business rules, no React and no database. Money is always integer paise. |
| `src/data` | Local stores (zustand) shaped like the database tables, demo data, cart logic, the `post_bill` payload |
| `src/live` | Login, sync with Supabase, settings of the live shop |
| `src/features` | One folder of screens for each module; [src/modules.ts](src/modules.ts) lists them with the roles that may open them |
| `supabase/migrations` | Schema, row-level security and server functions |
| `tests/db` | Runs the real migrations on PGlite with a stand-in for Supabase auth |
| `tests/live` | The sync engine on the real migrations, and a stand-in for the Supabase API |
| `e2e` | Playwright tests of every module; some write the screenshots in `docs/screenshots` |

## Live shop on Supabase

1. Create a Supabase project in the Mumbai region and copy `.env.example` to `.env` with its URL and anon (publishable) key.
2. Apply `supabase/migrations` in order: `npx supabase link` and `npx supabase db push`, or paste them in the SQL Editor.
3. In the dashboard, under Authentication: add the owner as a user with **Auto Confirm**, and turn on **Allow anonymous sign-ins** (counters use it).
4. Open the app, log in as the owner and fill in the shop. **Settings** then lists what is left: PINs, first stock, first counter.
5. On the shop computer, log in as the owner once and tap **Make this device a counter** in Settings. From then on it opens with PINs only.

Connected: login, settings, staff and PINs, counters, stock in, tags, stock, counter, shift, bills, approvals, exchange and return, parties and udhaar. The other modules work in the demo only and are closed in the live shop. To connect one, move its actions from the refused list in `src/live/engine.ts` to its server functions (what they expect: [docs/decisions.md](docs/decisions.md), entries 23 to 25).

For wholesale invoices, and bills made from a manager's own login, add one office invoice series: a row in `devices` with `approved = true` and no `auth_user_id`.

## Questions for the client's CA

- For tax-inclusive prices, a pair stays at 5% up to ₹2,625 inclusive, because its value at 5% is then ₹2,500 or less. Confirm this reading.
- A bill-level discount is spread across pairs by value before the slab is tested. Confirm.
- An advance kept when a wedding order is cancelled is booked as other income. Is GST due on it?
- Online delivery orders are billed when the payment arrives. Must the invoice go with the goods?
