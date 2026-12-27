# Footwear OS

Billing, stock and staff control for footwear wholesale and retail businesses with several stores. It handles handmade items that arrive without barcodes, batches bought at different prices, and several salespeople sharing a counter. It is built for one client first and then as a product for footwear and small retail businesses in India.

- Product blueprint (research, modules, roadmap): [docs/blueprint.pdf](docs/blueprint.pdf)
- Design decisions and why: [docs/decisions.md](docs/decisions.md)
- Screens from the browser test: [docs/screenshots](docs/screenshots)

## Status on 28 December 2026

Every module below works in the demo, with all data in one browser, and live on Supabase, shared by all devices. Which login opens what is listed under "Live shop on Supabase".

| Group | Modules |
| --- | --- |
| Selling | Dashboard for the owner, counter (scan with a scanner or the camera, or photo, approvals from a phone, cash, UPI, card, udhaar, credit notes, points, several bills side by side), bills, gift vouchers, home deliveries, missed sizes (whom to tell, what was lost), repairs and complaints, quotations, A4 and A5 GST invoices, exchange and return, offers, shift and cash, day end |
| Stock | Stock in, tags, stock by size, item history, stock and its value on any day, adjustments, bulk price change, clearing old stock by age, import from Excel, stock count, lot corrections, transfers between stores and godown, reorder suggestions, numbered vendor orders |
| Orders and wholesale | Wholesale (price lists, orders in sets, cartons, part dispatch, GST invoice), wedding and custom orders, karigar job work and material, online catalog and orders |
| People | Parties and udhaar, collections, customers (sizes, points, consent, WhatsApp messages), staff (attendance, incentive, salary, advances) |
| Money | Vendor payments and debit notes, accounts, expense bills, GST for each number (GSTR-1, GSTR-3B, GSTR-2B matching, CA pack), closed months |
| Business | 42 reports with Excel, CSV and print, unusual activity, owner's phone, settings, backup |

- **Dashboard and selling papers**: the owner's login opens on today's sales, money, udhaar, vendor dues, stock and orders. A quotation becomes a bill at the counter, and any saved bill prints as an A4 or A5 GST invoice. Collections shows who to call. Day end puts one day on one page.
- **Reports**: a searchable list on sales, stock, brands, vendors, staff, customers, dues and profit. Each has search, sort, Excel, CSV and print, with totals where they add up. Managers see no cost or profit.
- **GST**: works for each GST number, with carried credit, registers, GSTR-2B matching and a CA pack in Excel. Expense bills carry their GST into the books. A filed month can be closed.
- **Stock**: every pair's history, sizes across all places, and stock with its value on any past day beside the books. Damaged, lost or gifted pairs are adjusted without a count. Vendor orders show what is pending or late.

- **Counter, faster**: find by size, colour, price and occasion; what sells most on one tap; several customers at once; a list of pairs that are out to show; big buttons with a number pad for a tablet; a sound for a right and a wrong scan ("This counter").
- **Counter, more sale**: similar goods when a size is out, "Show this too", stock of the other stores with "Ask for one pair", combo prices, coupon codes, gift vouchers, the person's own target.
- **Counter, for the customer**: a second screen with the goods, the saving and the UPI code; a customer card; home delivery; the bill in English, Hindi or Gujarati; payment in up to four ways.
- **Unusual activity**: pairs taken off before saving, cancelled bills, discounts, returns and short cash for each person. It is a hint for the owner, not a proof.
- **Look**: a side menu, a bar at the bottom on phones, and four sets of colours (Mor pankh, Jamun, Neel, Mehendi) chosen with the palette button for each device.
- **Language**: English, हिन्दी and ગુજરાતી for every screen, chosen on each device from the top bar, the PIN screen or the login. The counter bill and its WhatsApp message can be in any of the three, as the customer likes. A4 invoices, tags, slips and other messages stay in English.

The app opens and makes bills with no internet once it has been opened online (production build only).

Not done:

- **Supabase**: the live app is tested on a stand-in for Supabase with the real migrations. On the real project, billing and stock have been used; all migrations up to 002000 are installed there; 002100 (gift vouchers, deliveries, combo and coupon offers, unusual activity) is still to be run. The parts of 001500 and later have not been used there yet. The camera was tested with a film in place of a camera, not yet with a real phone and a printed tag.
- **Outside accounts**: WhatsApp messages open in WhatsApp for a person to send; e-way bill numbers are typed in; there is no payment gateway.
- **Government and Tally files**: the GSTR-1 JSON, e-invoice JSON and Tally XML are built from the published field lists but have not been tried in the GST offline tool, the e-invoice portal or Tally. GSTR-2B matching has not been tried with a real file from the portal. The CA must check every file.
- **Smaller gaps**: a saved wholesale order cannot be edited (close it and make a new one); a wedding order is delivered in one go; an import from Excel brings no opening balances; vendor orders carry no rate; there is no wholesale challan; a delivery charge paid by UPI is entered by hand; TDS is not handled; the backup file is not encrypted.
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

Every screen is connected:

| Login | Screens |
| --- | --- |
| Counter (staff PINs) | Counter, shift, bills, gift vouchers, home deliveries, quotations, returns, udhaar, stock, tags, customers, own attendance, wedding orders, online orders, asking for a transfer |
| Manager's own login | Approvals, stock in, count, transfers, reorder, wholesale, wedding orders, karigar, online orders, customers, staff, returns, udhaar, vendor payments, dashboard, collections, day end, stock adjustments, reports without cost or profit |
| Owner's own login | All of the manager's, and lot correction, offers, price change, settings, salary terms, accounts, GST, backup |

- New texts: write them in English in the screen, then `node scripts/words.mjs` lists what has no Hindi or Gujarati yet (`src/lang/*.json`). Until then they show in English.
- New modules need migrations `20261227001000` to `20261227002100`. Until they are run, billing goes on and the new screens say what is missing.
- Manager's login: Settings, Staff, "Give a login", then send the code. The manager opens the app, presses "I have a code from the owner", and chooses an e-mail and password. In Supabase, allow e-mail sign-ups and set the Site URL to the app's address.
- Catalog link for customers: Online orders, "Catalog and link".
- Before the first wholesale invoice or office delivery, the owner makes an office number series on that form. A retailer without a GSTIN needs a state in Parties.
- Backup downloads everything the server has as one file, without PINs and logins. The app cannot put this file back.
- With several GSTINs, the GST screen shows and files each number by itself. Close a month after filing; only bills from a counter that was offline are still taken into it, and they are listed for the CA.

How a module is connected: [docs/live-modules.md](docs/live-modules.md). Why: [docs/decisions.md](docs/decisions.md), entries 23 to 42.

For wholesale invoices, and bills made from a manager's own login, add one office invoice series: a row in `devices` with `approved = true` and no `auth_user_id`.

## Questions for the client's CA

- For tax-inclusive prices, a pair stays at 5% up to ₹2,625 inclusive, because its value at 5% is then ₹2,500 or less. Confirm this reading.
- A bill-level discount is spread across pairs by value before the slab is tested. Confirm.
- A gift voucher is booked as money owed, and GST is charged on the bill that uses it. Confirm.
- A delivery charge is taken at the door, apart from the bill, without GST. Is GST due on it?
- An advance kept when a wedding order is cancelled is booked as other income. Is GST due on it?
- Online delivery orders are billed when the payment arrives. Must the invoice go with the goods?
