# Stitch audit (2026-12-14)

The owner's rule: every screen must look the same as its Stitch design (project 18155815755817397882).
Method: every Stitch screen downloaded; the running app (demo data, 1280×1024, light) screenshotted;
compared side by side. Fixes go one group at a time, with a review after each.

## Progress (fix order: screen by screen, menu order — owner, 2026-12-14)
- Group 1, sign-in + top bar + dashboards: **approved** (search box, moon icon, h-16 bar; US-style
  English dates and a short table date; bullion rate cards Buy|Sell side by side with AM/PM chip; jewellery
  rate cards Sell + Old gold buy; approvals panel with Number, Amount, Approve / Reject; 7/5 column layout;
  jewellery Tagged pieces; dashboard rates fall back to the office of the latest rates; sign-in logo was fine).
- Group 3, operations (reception, lab, invoices, price fixing): **built; in review** (open: invoice print page, fixing Party filter).
- Group 2, approvals + setup: **approved** (shared: underline tabs by default, FilterSelect "Type: All",
  DateRange button, Tone badges, one-line table rows, h-10 search; approvals relative times, red Reject,
  history Action + Reason; users Username column, per-module role badges, Role filter, row menu; offices
  Inventory only column + subtitle; departments Users column; metal rates header row with AM/PM, Scope,
  Currency; jewellery sheet Currency picker + Save in header; histories 10 rows + Show all; parties tabs,
  type badges, no approval filter; party profile Unfixed grams, Print statement, Invoices, Payments, Swap
  settings tabs, ISO ledger dates; agents and categories without extra filters/columns).
- Next: Operations (reception, lab, invoices, price fixing).

## A. Differences on every screen (fix once, in shared parts)
1. Top bar: the **Search…** box (between the office picker and EN|FR) is missing; the colour-mode
   button shows a monitor icon where Stitch shows a moon.
2. **Tabs** are pill-shaped; Stitch tabs are text with an underline under the active one.
3. **Dates in tables** use the long form ("Saturday, 12 December 2026") and wrap; Stitch uses
   "Oct 28, 2024" on one line.
4. **Table rows wrap**: document numbers, amounts ("XOF" on one line, the number on the next) and
   names break over 2–4 lines; Stitch rows are one line, compact, with the currency shown once
   (its own column or before the amount on the same line).
5. **Badges**: Stitch shows kinds as coloured badges (Purchase / Inventory only, Fixed / Unfixed,
   Tag / Weight, Supplier / Customer / Both, Per invoice / Net position) and statuses as light tinted
   badges; the app shows plain text and a dark "In stock" badge.
6. **Filters**: Stitch filters read "Metal: All", "Status: All" inside the dropdown, sit in one row,
   and a period is one date-range control ("Oct 1 – Oct 28, 2024"); the app shows "All (Metal)",
   wraps to a second row and uses two date boxes.
7. **Page subtitles**: most Stitch list pages have no subtitle under the title (Offices, Agents,
   Categories, Metal rates, Cash & bank have one); the app adds one everywhere.
8. **Sign-in**: the MOD logo is missing from the box above the card.

## B. Screen by screen
- **Bullion dashboard**: rate cards show Buy and Sell side by side with an AM/PM chip; "Waiting for
  your approval" has Number and Amount columns and Approve / Reject buttons; money tiles on one line.
- **Jewellery dashboard**: rate cards per karat (24K, 22K, 21K, 18K, 925) with Sell and Old gold buy —
  the app says "No rates entered yet" although FCFA rates exist (bug: looks in the wrong currency);
  approvals panel columns and buttons as bullion; Stock by office has Tagged pieces and Weight.
- **Approvals**: close; "Send back" is an outlined button.
- **Users**: Username in its own column.
- **Parties**: Type as coloured badges; fewer columns so nothing wraps.
- **Party profile**: 4th card "Unfixed grams" (Long/Short chip); "Print statement" button; tabs Details,
  Ledger, Invoices, Payments, Swap settings (app lacks Invoices and Payments).
- **Metal rates**: AM/PM, Scope and Currency in the card header row; "Last synced" at the top right.
- **Categories**: Tracked by as coloured badges.
- **Receptions** (title "Receptions"): Entry type badge; filters in one bordered row with date range.
- **New reception**: Cancel / Print slip / Save reception at the top right; "Reception details" card with
  Gold|Silver and Purchase|Inventory only in its header; supplier "+ New"; photos drop zone; full width.
  (Bars table instead of pieces stays: decided in B2.4b.)
- **Lab**: underline tabs; Declared and Office test cards side by side above the result form.
- **Invoices**: tabs All / Purchase / Sales; filters Metal, Pricing, Status, Payment, date range; Pricing
  badge; one "New invoice" button; short dates; amounts on one line.
- **Invoice page**: Stitch is the document laid out as a form (Invoice details card, Lines table, right
  column Metal summary / Margin / Payment summary, tabs Fixings / Payments / History, buttons Print,
  Fix price, Add payment, Save at the top).
- **Price fixing**: Metal and Party filters; short dates; one-line rows.
- **Payments**: tabs All / Money in / Money out; Method, Status, Account filters and date range;
  "Showing x of y"; Currency column.
- **Cash & bank**: close; statement header with date range and Print.
- **Inventory**: 4 tiles (Gold fine g, Silver fine g, Pieces, Stock cost); "Totals by Office × Type"
  table; Scan barcode, Adjust stock, New transfer at the top; compact pieces table.
- **Transfers**: one row per transfer (Number, Date, From, To, Pieces, Sent g, Received g, Difference,
  Status); tabs Outgoing / Incoming (n) / History.
- **Swap**: "Approve all" at the top; tabs Waiting / Positions / History / Default rates; groups per party
  with Approve / Reject.
- **Jewellery stock**: Scan tag box and Print tags in the header; filters "Category: All", "Karat: All",
  "Metal: All", "Office: All", "Status: All" in one row with Grid | Table on the right.
- **Stock counts**: no subtitle; short dates; status "Open" in the list.

Not yet compared side by side (done group by group while fixing): departments, jewellery metal rates,
agent profile, lab lots / purity / reports, payment and fixing forms, ledger, inventory piece,
deliveries, transfer form, refining list / job, reports, report pages, jewellery weight stock, add
pieces, tags, count page, prints.
