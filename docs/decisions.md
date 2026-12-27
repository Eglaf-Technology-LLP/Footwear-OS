# Design decisions

Each entry records what was decided, why, and what it costs. Newest last.

## 1. Stack: React + Supabase (27 Dec 2026)

**Decision.** React, Vite and TypeScript with Tailwind for every screen (counter, back office, owner view), on Supabase (Postgres, auth, row-level security, Realtime, storage).

**Why.** The blueprint left the stack to "what the team knows". The team's recent projects (balance-and-sell, Salon-Os, T2-laundry, isha-style-hub) all use this stack, so it is the fastest to build and hire for. One language covers the browser, the business rules and the edge functions.

**Cost.** Printing from a browser is less direct than from a native app. Receipts and tags print through the printer driver with print CSS. Silent printing needs Chrome kiosk printing on counter PCs, or a small local print helper later.

## 2. A new codebase, not balance-and-sell (27 Dec 2026)

**Decision.** Start fresh and borrow ideas, not code, from balance-and-sell.

**Why.** balance-and-sell serves one business per database (no `business_id` in its 42 tables). It is built around VAT, not GST and HSN, and has no size-colour variants. It also appears to have been delivered to another client.

## 3. Multi-tenant from the first line (27 Dec 2026)

**Decision.** Every row carries `business_id`. Row-level security isolates businesses, and composite foreign keys `(business_id, id)` stop a row in one business pointing at a row in another.

**Why.** The product will serve many businesses; adding tenancy later means rewriting every query and policy.

## 4. Money in integer paise (27 Dec 2026)

**Decision.** All amounts are whole paise: `bigint` in the database, integers in TypeScript.

**Why.** Floating-point rupees drift (₹0.1 + ₹0.2 ≠ ₹0.3). GST rounding must give the same answer on the device and on the server.

## 5. Stock is a ledger (27 Dec 2026)

**Decision.** Stock is the sum of `stock_movements` (purchase, sale, return, transfer, adjustment). Nothing stores or overwrites a stock number.

**Why.** Every pair can be traced, offline devices sync without overwriting each other, and a cancelled bill reverses with a new movement instead of an edit.

## 6. Tag barcode = variant + lot (27 Dec 2026)

**Decision.** Tags carry 12 digits: a 6-digit variant number, a 5-digit lot number (one per purchase) and a Luhn check digit, printed as Code 128C.

**Why.** Variant plus lot identifies the batch, so a scan knows its exact cost, MRP and floor price. Numbering lots per purchase rather than per batch keeps 5 digits enough for decades. The check digit rejects a misread scan.

## 7. GST slab inside the billing logic (27 Dec 2026)

**Decision.** The GST rate of each line is worked out per pair from the value after all discounts, using the business's tax classes. Footwear today is 5% up to ₹2,500 per pair and 18% above (since 22 Sep 2025).

**Why.** In footwear a discount can move a pair from 18% to 5%, so the slab cannot be a fixed rate on the item.

**Open.** Two readings need the client's CA. Tax-inclusive prices are tested at the low rate first, so a pair stays at 5% up to ₹2,625 inclusive. A bill discount is spread by value before the test.

## 8. Discount control: limits, floor, approvals (27 Dec 2026, revised after review)

**Decision.**
- Each person has a discount limit in percent; the owner's own counter limit is 15% by default.
- Each batch has a floor price.
- Above the limit needs a manager (up to the manager's own limit) or the owner.
- Below the floor needs the owner.
- Nobody is exempt at a counter, the owner included.
- The counter only asks. Every approval comes from the owner's or a manager's own phone login (`decide_approval`), which refuses device logins.
- An approval covers one bill line, for the number of pairs asked, once; a unique index makes that hold even when two counters sync at the same moment.
- A bill discount within the bill-maker's limit needs nothing. Above it, it needs an approval, used once. If it takes any pair below its floor, that approval must be the owner's.

**Why.** The first version let a manager or owner approve by PIN at the counter and exempted the owner. The security review showed that a counter device could then approve its own requests "as the owner" and sell at any price. The PIN cannot prove who is typing.

## 9. PIN identifies, login authorises (27 Dec 2026, revised after review)

**Decision.**
- A counter device logs in once with its own Supabase account (role `device`, one login per device, `current_device()`).
- Staff switch by 4-digit PIN without logging out. The PIN only records who is selling.
- PINs are stored as salted SHA-256 (`set_staff_pin`, owner only, unique per business). Only a counter device can read them (`counter_staff()`), so it can check PINs offline. Clients cannot select the hash columns at all.
- A device can save bills only in its own series and its own open shift, and can close only its own shift. Un-approving a device shuts it out at once.

**Why.** Three or four people share one counter, so logging in and out for every sale would never be used. Attribution by PIN is good enough for "who sold what"; anything that moves money needs a real login.

## 10. Bills are never edited or deleted (27 Dec 2026)

**Decision.**
- Triggers allow a saved bill to change only into "cancelled". Every other column must stay as it was.
- Triggers block edits and deletes of bill lines, payments, stock movements and audit rows, and block TRUNCATE on them.
- A counter cannot cancel; it files a cancellation request.
- An owner or manager approves it from their phone (`decide_approval`), or cancels directly from their own app (`cancel_bill`).
- Stock comes back through a reversing movement.

**Why.** Editing or deleting a bill after taking the cash is the most common counter fraud. Cancelled bills still count in GSTR-1 Table 13.

## 11. GST bill numbers per device series (27 Dec 2026)

**Decision.** `PREFIX/FY/SEQ`, exactly 16 characters, for example `S1C1/2627/000123`. Each device has its own prefix.

**Why.** CGST Rule 46 allows at most 16 characters, unique per financial year. A prefix per device means bills made offline never clash after sync.

## 12. Prototype runs on localStorage (27 Dec 2026)

**Decision.** Until Supabase is connected, the prototype keeps data in three localStorage stores shaped like the tables. The counter writes catalog, bills and shifts; the counter asks and the owner tab decides approvals. Another tab rereads a store when it changes.

**Cost.** Two counter tabs on one browser would overwrite each other. This is a demo limit, and it ends when sync moves to Supabase.

## 13. The server recomputes every amount (27 Dec 2026)

**Decision.** `post_bill` does all of the following and refuses a bill when any number differs from the device's:
- takes the list price from the catalog;
- works out the GST slab, taxable value, tax, CGST/SGST/IGST and round-off itself (`line_tax`, the same rules as `src/domain/gst.ts`);
- checks that bill-discount shares add up;
- checks the bill time against the open shift and the financial year against the bill number.

**Why.** The review saved a ₹3,000 sale with a ₹1 total, zero GST and a hidden discount, because the first version trusted the device's numbers.

## 14. Cash, credit and payments (27 Dec 2026)

**Decision.**
- Every bill belongs to the device's open shift, so shift close sees all its cash.
- Cash moves only into an open shift. A counter may take out up to the business's cash-out limit (₹2,000 by default); larger amounts need an owner or manager login.
- Credit (udhaar) bills need a customer within their credit limit. A counter can add a walk-in customer, but only with no credit and the retail price list.
- Credit notes are refused as payment until credit notes exist in the system.

**Open.**
- Stock may go negative when counters sell offline. Reports flag it instead of refusing a sale that already happened.
- Wholesale price lists will need `post_bill` to accept the party's list price, not only the catalog one.

## 15. Receiving stock (27 Dec 2026)

**Decision.**
- One delivery is one purchase and one lot. Sizes and colours are created when they are first received, not when the design is added.
- Freight, packing and other charges are shared equally by every pair, to the nearest paisa.
- Only the owner or a manager can enter stock. In the prototype this is checked by PIN; in the database it needs their own login, because row-level security refuses a counter device.
- A new delivery sets the selling price for the sizes received, older lots included.
- A pair never lists above the MRP of its own lot. The counter and `post_bill` both use the lower of the catalog price and the lot's MRP, so an old pair sells at its old MRP without a discount approval.
- If a price cut goes below an older lot's floor, that pair waits for the owner's approval.

**Why.** Before this, raising a price made the counter bill older pairs above their printed MRP, and the server then refused the bill.

**Cost.** Sharing by pair, not by value, makes cheap pairs carry as much freight as costly ones. Photos are shrunk to 360 pixels to fit in browser storage until they move to Supabase Storage.

**Open.**
- Saving to Supabase needs one server function, so that a delivery is saved completely or not at all.
- Costs are entered without GST where it is claimed back; the purchase GST itself is not recorded.

## 16. Stock count and lot corrections (27 Dec 2026)

**Decision.**
- A size is counted as a whole. Scanned pairs stay in their own lot; for the rest, a missing pair is taken from the oldest lot, because untagged sales also take the oldest.
- An empty size is "not counted" and never changes. None on the shelf must be typed as 0.
- The count page does not show the system's figure. The owner or a manager reviews the differences, gives each a reason and saves.
- If a size's stock moves after it was counted, it must be counted again. Nothing is saved while a bill is open on that counter.
- Differences become new stock movements (`adjustment` or `damage`). Missing and extra pairs are valued separately, so one cannot hide the other.
- Only the owner corrects a saved lot: pairs, cost, MRP, floor and selling price, with a reason. The old values are kept, and bills already made keep their cost.

**Why.** A manager who could lower a floor price would not need the owner's approval to sell below it.

**Cost.** The Stock page still shows quantities to everyone, so a salesperson who wants to know the system's figure can look there.

**Open.**
- The database needs tables for counts and corrections, and server functions to save them: lots and stock movements cannot be changed by clients today.
- A lot size corrected to 0 pairs needs the database check `qty_received > 0` relaxed.

## 17. The books are derived, not typed twice (27 Dec 2026)

Every page saves its own record (a bill, a lot, a return, a salary) and `allVouchers` works out balanced debit and credit entries from them. A page that has no such record posts a voucher, which is refused unless it balances. So the accounts cannot disagree with the bills. Tests check that stock in the books equals pairs × cost, including pairs on the way between stores.

## 18. Returns, credit notes and udhaar (27 Dec 2026)

- A return always names its bill and gives back what was paid for that pair, after discounts, at the GST rate of that bill.
- An exchange is a return for a credit note plus a new bill paid with it. There is no separate exchange record.
- Salespeople may give a credit note only. Cash or UPI back, and returns after 7 days, need the owner or a manager.
- Udhaar has a limit for each customer. Without a limit there is no udhaar.

## 19. A pair promised to someone is not for sale (27 Dec 2026)

Pairs for accepted online orders and for wedding orders stay in stock but are left out of what the counter, wholesale, the catalog, transfers and vendor returns can take. Saving a bill also refuses a pair kept for a wedding order. A made-to-order pair may move to another store. It has its own colour name, so its price never changes the shelf price.

## 20. Offers are the owner's approval in advance (27 Dec 2026)

A running offer needs no approval at the counter. It is refused on a bill where a pair would go below its floor, unless the owner allowed that in the offer. Any change to the bill removes the discount, so it cannot be earned with pairs that are then taken off.

## 21. A real shop is not a demo (27 Dec 2026)

"Start my own shop" hides the reset button, the offline switch and the PIN list, asks for a PIN on the owner's page, and needs the owner to change the demo PIN first. Five wrong PINs stop the pad for 30 seconds. PINs are still only identification: anyone with the device can read browser storage, so real security comes with the Supabase login.

## 22. Tables of the newer modules (27 Dec 2026)

**Decision.**
- `20261227000300_module_tables.sql` adds the tables for returns, accounts, offers, stock count, transfers, reorder, wholesale, wedding orders, karigar, vendor returns, customers, online orders and staff.
- A row that moves stock (a returned pair, a counted lot, a transferred lot, a pair sent back to a vendor) writes its own stock movement by trigger.
- Open balances are worked out, never stored: a credit note's balance, pairs on the way, material with a karigar. The database refuses to go past them.
- Papers that move stock or money are read-only for every login, the owner included. Only server functions will write them, so that a paper is saved completely or not at all. Plain lists and settings can be written directly.
- Pay and targets are visible only to the owner and to the person, from their own login.
- Costs, wholesale, karigar, vendor and accounts tables are hidden from a counter device.

**Cost.**
- A salesperson cannot see their own pay or target on a shared counter, only from their own login.
- A manager or accountant who reads the accounts sees the amounts of staff payments, though not whose they are. Staff advances do carry the person.

**Open.** The server functions followed in entry 23.
- The audit log keeps the old name and mobile of a customer who asked to be deleted. That needs a rule before real customers are deleted.

## 23. Server functions of the newer modules (27 Dec 2026)

**Decision.**
- Four migrations, `20261227000400` to `20261227000700`: counter and money; stock and wholesale; wedding orders, karigar and online; salary and customer deletion. Shared code sits in the schema `app`, which no login can reach.
- The server works out every figure itself: GST, totals, stock value, wages, attendance cuts. Where a person agreed to an amount on the screen (an online bill, a salary) the function takes it as `expected` and refuses when it has changed.
- The caller makes the id of a new paper. Sending the same paper again returns the first one, so a bad network cannot save it twice.
- The view `book_lines` is the whole of the accounts, by the same rules as `src/data/books.ts`. The tests check after every step that it balances and that its stock equals the pairs on the shelf and on the way.
- Receiving, counting, wholesale, karigar, vendor and refund work needs the owner's or manager's own login. A counter with a manager's PIN is not enough, because the server cannot check that the PIN was really typed.
- Bills made from a person's own login take their number from an office series. A counter's series belongs to that counter, which also numbers bills offline.
- Retail bills from a counter are accepted even if a pair was kept for someone, because the sale may already have happened offline. The view `stock_short` lists those customers. All other bills refuse a kept pair.
- A manager may allow a wedding order's discount within their limit and not below a floor price. The rest is the owner's.
- A visitor with no login can call four functions (catalog, place, track, cancel) and read no table. One mobile number can have 3 orders waiting, and the shop takes at most 60 new orders an hour.

**Cost.**
- `src/data` and the database now hold the same rules twice. A change to one must be made in both.
- Any manager may send and receive for any store; staff are not tied to a place yet.
- Someone could fill the 60 orders an hour with made-up ones. A mobile OTP would stop that, and needs an SMS service.

**Open.**
- Tested on PGlite with one connection. Two people acting at the same moment, and a real Supabase project, are not tested.
- The audit log and the text of old entries keep the name of a customer who was deleted. That needs a rule before real customers are deleted.

## 24. Login and the live counter (27 Dec 2026)

**Decision.**
- With a Supabase project in `.env` the app opens on a login. "Try the demo" keeps the old demo, with its own storage names, so demo data cannot reach the database.
- The screens and their store actions stay the same. `src/live/engine.ts` fills the stores from one call, `shop_snapshot()`, and sends what is done on the device from an outbox, in order: customer, shift, cash and bills, shift close.
- The outbox is in localStorage and is written before the screen says "saved". A sent paper leaves it only when a newer answer of the server is kept on the device; otherwise a power cut could give a used bill number again.
- A counter is a login of its own with no e-mail (Supabase anonymous sign-in), made on the counter's browser while the owner is logged in there. No password is written down at the shop, and the owner can turn the counter off. Such a login can do nothing until linked and cannot start a business.
- PINs are checked on the device against the salted hash, so they work offline.
- `post_bill()` accepts a selling price that was right in the last 3 days, read from the audit log. Otherwise every bill made just before the counter heard of a new price would be refused after the customer left.
- A bill the server refuses stays on the device with the reason. Other bills go on; the shift does not close on the server until it is solved. Bills, cash and shifts cannot be thrown away from the screen.
- Approvals are asked at once or not at all. The phone hears of them by Realtime, and by asking every 4 seconds if that fails.
- The shop opens in one tab only, because two tabs would number bills twice.
- Screens that are not connected are closed in live mode, and their actions refuse. Stock in is connected, because nothing can be billed without stock.

**Cost.**
- The whole snapshot is sent again after every change. Fine for a few thousand sizes; a large shop will need changes only.
- Photos are kept in the database as small pictures, not in Supabase Storage.
- A device shows bills and shifts of the last 45 days.
- Removing a line before saving is recorded only on the device, not in the database.
- A 4-digit PIN hash can be guessed by someone who copies the counter's storage. The PIN only says who is selling; it approves nothing.

**Open.**
- Tested on PGlite and a stand-in for the Supabase API. A real login, Realtime and two devices at the same moment on the real project are not tested yet.
- A manager's own login has to be added in the dashboard. Udhaar limits, points and credit notes need their modules connected first.

## 25. Returns and udhaar on the live shop (27 Dec 2026)

**Decision.**
- "Exchange and return" and "Parties and udhaar" are connected, on a counter and on the owner's or a manager's login.
- Returns and money received are saved on the server at once or not at all; they need internet. The number of a return, the balance of a credit note and what was already returned are known only there. Billing still works offline.
- When the answer is lost, pressing again sends the same id, so it is kept once. For money this holds for 10 minutes; after that the same amount is new money.
- A device holds 45 days of papers, so it cannot add up what a customer owes. `shop_snapshot()` sends the balance of each party, and the app adds one balancing entry, so the udhaar limit is checked with the same code as in the demo.
- A credit note is not accepted offline, because it could be spent at two counters. Udhaar is, within the limit the counter last heard.
- An older bill, or one of another counter, is found on the server by its number, the full mobile number or the pair's tag.
- Live, an owner's PIN at a counter gives no extra rights. Cash or UPI back, a return after 7 days, udhaar limits and the list of dues need the owner's or a manager's own login. Cash back there goes out of the drawer of a counter with an open shift.
- The new app works on a database without migration `20261227000900`: billing goes on, and the two screens say what to run.

**Cost.**
- A bill on udhaar made offline can be refused if another counter used up the limit meanwhile. It stays on the device; raising the limit lets it through.
- The balances of all buyers are on every counter, though the screen shows one customer at a time to staff.
- Balances are added up from the whole book at each change. Fine for a small shop; many years of bills will need stored totals.

**Open.** Points, a customer's sizes and editing a customer at the counter are not connected. Money back cannot be asked for from the counter as an approval.

## 26. All other modules on the live shop (27 Dec 2026)

**Decision.**
- Every module is connected through `src/live/modules` (reading) and `src/live/actions` (saving); the contract is in `docs/live-modules.md`. This work needs internet. Only counter billing, its shift and new customers work offline.
- Stock: count, transfers and reorder need the owner's or a manager's own login; lot correction and offers are the owner's. A counter can only ask for a transfer. Sales speed and pairs promised to retailers come from the server, because a device holds 45 days.
- Pairs kept for wedding and online orders are loaded on every counter, and are not free for transfers or wholesale.
- Orders, karigar, wholesale: office invoices have their own number series, a device row no login uses, because each counter numbers its own bills offline. Online bills of the office use `OF1`. Office cash always goes through a counter's open drawer. A counter gets that cash once: from the online bill in its list, or else as a cash line (`kept.ts`).
- Accounts, GST and reports of a period come from the server (`shop_books`, `shop_papers`), and no figure is shown before the answer. A manager gets no cost there.
- The live backup is a download. Putting a file back could undo bills of other counters, so it is not offered. PIN hashes and login ids are taken out.
- Points, totals and last visit are counted by the server from all bills. Pay is never sent to a counter. A salary is paid only when the server gets the same amount as the screen.
- A manager's code has 80 random bits, is stored as a hash, and works once within 3 days. A manager who leaves loses access at once.
- Catalog visitors can use only four public functions. An order carries an id from the phone, so a retry orders once.

**Cost.**
- An offline sale made before a stock count is sent is taken off twice. Send all bills before counting.
- `shop_snapshot()` sends the landed cost to every device, though screens hide it from staff and managers.
- `save_money()` stops paying a vendor more than is owed in total, but not two people paying the same bill at once while other bills of that vendor are open.
- The catalog sends all photos at once and makes the shop's phone number public.
- The change history keeps names of deleted customers.

**Open.** Not used on the real project yet. HSN codes and GST rates must be confirmed by a CA before filing.

## 27. Reports from one set of rules (27 Dec 2026)

**Decision.** Pair figures of every report come from `saleFacts()`. Long periods are added up by the server in `report_days()`, which repeats the rule in SQL; a test compares the two. A return counts on the day it came back. Sell-through is sold / (sold + left) since the start. Udhaar by age uses only the udhaar account.

**Cost.** The same rule exists twice. Long periods take several requests and are refreshed by hand. Vendor performance, the purchase register and money received have no store filter.

## 28. GST per number and closed months (27 Dec 2026)

**Decision.** Credit counts in the month a bill enters the books. A return kept as filed overrides the books for carried credit, and later changes are shown. Closing a month closes all before it. The server refuses anything dated there, except papers from a counter that was offline: those keep their own day and are listed for the CA. A wrong expense bill is reversed on its own day, or today if that month is closed.

**Cost.** GST papers are read from the start each time. **Open.** A real GSTR-2B file.

## 29. Selling papers stay beside the bill (27 Dec 2026)

**Decision.** Quotations (`QTN/…`), bill notes and collection notes have their own tables; `post_bill` is unchanged. A quotation moves no stock or money. It is billed at the lower of its price and today's, with the usual approval. A bill note is sent after its bill and never holds it back. The owner's first screen is one server function, and profit is sent only to the owner. On the day-end page, cash paid for an expense bill counts as that expense, not as a payment to a vendor.

## 30. Past stock is added up, never stored (27 Dec 2026)

**Decision.** Stock on a past day is added up from movements at each lot's present cost; differences with the books are shown by cause. Adjustments post to stock loss, other expense (samples) or capital (own use), and reverse once at the saved cost. An import is one lot, all or nothing.

**Cost.** GST under section 17(5) is only a note for the CA. A higher MRP or floor waits until shifts are closed, because the server accepts from a counter only an old selling price, for 3 days.

## 31. Brand is a list of its own (27 Dec 2026)

**Decision.** `live_brands()` sends the brand of each design as a small list that is always loaded, because `shop_snapshot()` does not carry it and older apps depend on its shape.

## 32. One deep colour, one bright one (27 Dec 2026)

**Decision.** The app has one deep colour (`brand`), a quiet tint of it for everything around (`slate`), and one bright colour (`accent`) only for the button the work ends with and for where you are. Red, amber and green keep their meaning in every look. The four looks in `src/lib/look.ts` differ only in three values in `src/index.css`, and each device keeps its own. A shoe stands on a pale tint of its own colour, and each group of modules has a colour of its own. The font (Figtree) is part of the app, so it works with no internet.

**Cost.** The menu takes 96 pixels at the side. `slate` in the code is not Tailwind's slate. A test measures that text can be read in every look.

## 33. A missed size is a note, not a paper (27 Dec 2026)

**Decision.** Tapping a size with no pairs notes that it was asked for (`size_requests`). The note is kept on the device first and sent later, so it works without internet, and a note the server refuses is dropped. With a mobile number the shop tells the person through WhatsApp, which a person sends by hand. The number is removed as soon as the request is closed, and the audit trail never has it. Reorder counts these requests like sales, less those who bought later.

**Cost.** What was lost is an estimate: one pair at today's price for each time.

## 34. Repairs move no stock and no money (27 Dec 2026)

**Decision.** A slip (`REP/…`) is linked to the lot, so complaints can be counted by vendor and design against the pairs that left the shop. A new pair or money back goes through Exchange and return. A cash charge is put in the drawer as cash in; a slip needs internet, because the server numbers it. Closed slips stay on a device for 60 days.

**Open.** A charge taken by UPI is entered by hand. GST on repair charges is for the CA to decide.

## 35. Old stock is lowered from the first price (27 Dec 2026)

**Decision.** The page Clear old stock suggests a price by age (10% after 90 days, 20% after 120, 30% after 180; the owner can change these on their device). It counts from the highest price of the last year, so one cut is never cut again, and stops at the highest floor among the lots. The owner says yes and `change_prices()` saves it. A size sold in the last 30 days is shown but not ticked.

**Cost.** A selling price belongs to the size, so pairs of a newer lot get it too. The page says how many.

## 36. Our own barcode reader (27 Dec 2026)

**Decision.** `src/domain/code128.ts` reads our tags from the camera picture, because the iPhone browser has no barcode reader. Where the browser has one, both are used. A code counts only if its own check digit is right, and the same tag counts again only after it was out of sight for 1.5 seconds.

**Cost.** Only our own tags are read, not the barcodes of other makers. The camera needs https or this computer itself.

## 37. The language is put in when a screen is drawn (28 Dec 2026)

**Decision.** The screens are written in English. `src/lang/jsx-runtime.ts` stands between them and React, and replaces each text from `src/lang/hi.json` or `gu.json`. In English it does nothing. `{0}` stands for what is filled in, so a number or a name can move in the sentence. The choice belongs to the device, so the owner's phone and the counter can differ. What is saved stays English, also when it is picked from a list. Papers and messages for customers, vendors and the tax office stay English: their files start with `@jsxImportSource react`, and ready messages stand in `<pre>`.

**Cost.** A new text shows in English until it has a translation; a test asks for one for the counter screens. A name that is exactly the same as a word of the app (a design called "Cash") is shown translated. The translations are ours, not checked by a native Gujarati speaker.

## 38. A gift voucher is a credit note that was paid for (28 Dec 2026)

**Decision.** A voucher (`GV/…`) is a row in `credit_notes` without a return, so the counter, the offline check, the books and the expiry of one year work as for a credit note. The buyer, the way of payment and "taken back" are in `gift_vouchers`, because a credit note is never changed. Selling one is not a sale: it is money owed. It needs internet, because the server numbers it. Only the owner or a manager takes one back, and only if nothing was bought with it.

**Open.** GST is charged on the bill that uses the voucher. The CA must confirm this.

## 39. Combo and coupon are kinds of offers (28 Dec 2026)

**Decision.** "Some pairs for one price" and "one of each kind for one price" are worked out by the same rules on the device and in `app.offer_discount_of`, and the server refuses a bill whose offer does not come out the same. An offer with a code is hidden until the code is typed. A combo that takes a pair below its floor price is refused unless the owner allowed that.

**Cost.** One bill has one offer. A code can be used any number of times while the offer runs.

## 40. A delivery hangs on a bill and moves no stock (28 Dec 2026)

**Decision.** The address is typed before the bill is saved, also without internet, and is sent after the bill. Stock leaves with the bill. If the pairs come back, the person takes them under Exchange and return, or cancels the bill. The delivery charge is taken at the door and put in the drawer as cash in; it is not on the bill. Payment at the door is udhaar until it is paid.

**Open.** GST on delivery charges is for the CA to decide.

## 41. The language of the bill belongs to the customer (28 Dec 2026)

**Decision.** The counter bill and its WhatsApp message can be English, Hindi or Gujarati (`receiptWords.ts`). The choice is kept with a saved customer. Names of goods, numbers and the words TAX INVOICE or BILL OF SUPPLY stay, so that the paper is still a tax invoice.

**Cost.** The A4 invoice stays English. A receipt printer must print pictures, not only letters, for Hindi and Gujarati; this was not tried on a real one.

## 42. What was taken off a bill is noted, as a hint (28 Dec 2026)

**Decision.** The counter notes a pair taken off, a bill cleared and a held bill removed, also without internet, and sends it later. `watch()` puts it beside cancelled bills, discounts, returns and short cash for each person. Only the owner and managers see it. The page says that it is a hint and not a proof, and offers are not counted as discounts.

**Cost.** A device whose browser data is wiped before it was online loses its notes. The limits (5 pairs taken off, for example) are ours and may need another number for a busy shop.

The second screen for the customer is another window of the same browser. It gets only names, prices and the UPI code from the counter, never cost, floor price or people. Bills put aside, pairs out to show and the look of the counter stay on the device.
