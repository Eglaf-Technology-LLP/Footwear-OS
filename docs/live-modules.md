# Connecting a module to the live shop

Read entries 22 to 25 of [decisions.md](decisions.md) first.

| Part | File | Rule |
|---|---|---|
| SQL | `supabase/migrations/2026122700NN00_*.sql` | One new file per group; never change an older file. One function without arguments answers with the data of the module as JSON. `security definer`, `set search_path = public`, revoked from `public, anon`, granted to `authenticated`, and it checks who asks with `app.my_shop()`, `app.senior()`, `app.owner()` or `public.current_device()`. A counter never gets pay, bank or vendor money. |
| Reading | `src/live/modules/<name>.ts` | A `LiveModule` (`types.ts`), added on its own line in `modules/index.ts`. `fill()` puts the answer in the module's store and returns what belongs in `useData`. Must not import `engine.ts` or `account.ts`. |
| Doing | `src/live/actions/<name>.ts` | `theEngine().post(kind, input, (api, id, snapshot) => ...)` for a paper, `.change()` for a plain list, `.query()` for a question. The server decides; the screen says "saved" only after its answer. |
| Screen | `src/features/...` | `if (!LIVE) { old code }` stays as it is. Live, call the action inside `useChange(notify).run()`. Use `useSenior()` and not the PIN's role for owner's or manager's work. For cash on an office login use `useOfficeCounters(true)` and `CounterSelect`. |
| Tests | `tests/live/<group>.test.ts`, `e2e/live-<group>.spec.ts` | `LiveShop` of `tests/live/helpers.ts`. In the browser test log in with an e-mail of your own at example.com: each one is a new shop. |

- Every button of a connected screen works live or is not shown. Nothing may look saved when it is not.
- Stock on the device is one row per lot and place, not a history. Bills and returns are those of the last 45 days. A screen that needs more asks the server.
- What a party owes is right in every account of `useData` (see `balancing()` in `src/live/snapshot.ts`), but single old entries are not there.
- After saving, a screen is drawn again with the new data before its dialog closes. It must not fail then.
- Money is whole paise. SQL messages with an amount go through `inRupees()` in `src/live/api.ts`.
- A database without the newest file must keep the counter working.

## Reports and lists

- Use `ReportTable` (`src/components/ReportTable.tsx`) for every new list of figures: search, sort, totals, Excel, CSV and print come with it. Money is in paise.
- `src/lib/xlsx.ts` writes and reads Excel files; `readDay()` reads a typed day.
- Figures of a period: `usePapers` and `useBooks` (`src/live/period.tsx`). A new question to the server follows the same way: no figure before the answer, and `OLD_DATABASE` when its SQL is missing.
- A manager never gets cost or profit from the server.
