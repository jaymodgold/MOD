# Stitch audit (2026-12-17): code-level comparison

The owner's rule: every screen must look the same as its Stitch design (project 18155815755817397882).

## How this audit was done
- All **142 Stitch screens** were downloaded as code (HTML + Tailwind) and read by script; one more entry in the project is a generated product photo, not a screen.
- Each screen was matched to the code that builds it. For every **heading, column, button, filter, placeholder and label** in Stitch's code, the script checked that the same wording exists in our code (our page files and English texts). Sample data (names, currencies, counters, status badges that come from data) was left out.
- The **style values** that Stitch uses for the main elements (title, table, button, input, card, page padding, radius, colour) were compared with our shared components.
- This proves **wording and structure and the main style values**. It does **not** prove pixel positions: the same classes can lay out differently, and a screen can match in words yet differ in order or grouping. A "found" means the wording exists in our code, not that it sits in the same place.
- **Stitch is not consistent with itself:** its table-header style comes in 45 variants across the app screens, table cells in 79, page padding in 75 and primary buttons in 98. Each screen was generated separately, so no single shared style can match all of them exactly. Where Stitch varies, the table below uses its most common value.

## Result in numbers
| | Count |
|---|---|
| Stitch screens | 142 (desktop 86, tablet 29, phone 27) |
| Screens with code in our app | 117 |
| Screens **not built yet** | 25 |
| Built screens whose Stitch wording is all found | 33 |
| Built screens with at least one difference | 84 (desktop 48, tablet 23, phone 13) |

## Fixed on 2026-12-17 (commit `51abe3d`)
The shared style differences below were fixed in the code: page title letter spacing (31 titles), table header padding `py-2.5`, 40px default buttons, inputs and selects, the radius steps (4px / 6px / 12px), and the Sign in for tablet and desktop. Left on purpose: table body weight and padding (Stitch is split about 50/50 on both). Not yet looked at in a browser. Rows below are marked **Fixed**. Reports wording was fixed afterwards (commit `6000ba2`, see below); the other wording differences in section D are **not** fixed yet.

### Reports wording fixed (commit `6000ba2`)
Report centre title and subtitle; page titles "Bullion positions", "Bullion stock valuation", "Bullion profit and losses"; Stitch subtitles on Positions, Profit and losses, Cash and bank book, Daily closing and Audit log; buttons "Print / PDF" and "Excel"; filters "All parties / metals / offices / users / record types / actions"; one **Date range** control (Period on Profit and losses) instead of two date boxes; Positions columns Party, Long g, Short g, Net g; cash book column "Payment no"; Profit and losses "Line item", "Current / Previous period (currency)", headings "Profit and loss statement" and "Monthly breakdown", short month headers; audit log column "Record" and filter "Record type"; French equivalents. **Still different (structure or data, waiting for the owner's decision):** positions value/margin/swap columns; Purchases and sales as a grouped summary with chart; stock valuation market value and difference; Party balances with ageing; cash book Reset / Apply and Description; daily closing split into Sales and Purchases tables with opening / closing stock; the "Premiums & fees" label; the jewellery reports.

### Search placeholders fixed (commit `8fbd381`)
Users, Offices, Suppliers & customers, Agents, Receptions, Invoices, Stock counts (search and scan box), New transfer, the lab result remarks box ("Enter assay observations or sample notes...") and the swap party rate boxes ("Leave empty to use default", now inside the box). The backend searches were checked: each covers the fields the new text names. The desktop wording is used on tablet and phone too (Stitch words a few of them slightly differently per size). **Still different (needs more than wording):** Refining jobs has no search box; Jewellery stock has no scan-tag box; New transfer and Confirm transfer arrival have no scan-barcode field in Stitch's form; the jewellery placeholders belong to screens that are not built.

### Unfixed invoice and reception piece: what was wording and what was not (commit `0220903`)
Only two things were wording or a control: the invoice form label **"Pricing mode"** (the list filter and column keep "Pricing") and the lab report file, now Stitch's dashed drop zone "Click to upload or drag and drop PDF, PNG or JPG up to 10 MB". **Everything else in this group is a feature we do not have, or a design the owner replaced, so it was not changed:** Print and Export PDF (no printed invoice page); the History tab; "Schedule fixing" inside the Fixings tab (we have "Fix price" in the header); "+ Add line" (Stitch adds manual service lines, we add bars with a picker and have fee fields); "Post Invoice" (we have no draft-then-post step); the invoice line columns (Type, Description, Value source, Net g, Premium/g, Charges: ours is the bars table); the reception piece panel (Save draft, Complete reception, Declared Net, Office Net, Add piece, "Measurement & Assay", "Piece type": bars replaced pieces on 2026-12-11 and a reception has no draft state). Waiting for the owner to say which of these to build.

### Swap, transfer and refining headings (commit `d13498c`)
Checked first against all our code: several flagged texts were false alarms (for example Inventory's "Gold · Bar (g)" columns already exist, built from two words). **Changed:** Swap waiting charges "AM/PM rate per g" and "Swap % yearly"; Swap rates "Long % p.a.", "Short % p.a." and "Effective date"; Transfers list "Date", "Sent weight g", "Received weight g" and "Status"; Refining list "Silver recovered g"; French equivalents. **Kept on purpose:** Refining "Input / Output / Loss fine g" (more exact than Stitch's "g"); the transfer print note and detail "Metal · type". **Not wording, not changed:** Swap positions columns Free days left and Today's expected charge, the "New swap" and "Daily charges" buttons; the Rate change history table with "Changed by"; Swap history "Decided by"; Transfers as one row per transfer with separate From and To columns (ours is one row per piece); Confirm arrival "Report a problem"; Inventory "Refiner" column; Refining job "New stock code".

### Print headers (commit `0b1bb88`)
The flag "MOD Gold and Jewellery" on every print screen was a **false alarm**: all printed pages already show the logo and that name (the text lives in the reception texts, which the check did not search for those screens). **Changed:** payment receipt: heading "Invoices covered" above the table, first column "Invoice number", last column "Balance remaining"; fixing confirmation: heading "Invoices allocated", first column "Invoice number"; swap statement: column "Rate per g" (it had been changed to "AM/PM rate per g" by mistake in `d13498c`, which belongs to the waiting-charges table only); French equivalents. **Not changed, not wording:** the "Previously paid" and "Previously fixed g" columns (the earlier amounts depend on whether the payment or fixing was already approved, so a wrong number could print); the lab report as one wide row of results (ours is a vertical list); the reception slip piece columns (bars replaced pieces); the printed invoice, piece labels and the jewellery printouts (not built).

### Wording groups: done
All wording groups of this audit are now done: shared styles, reports, search placeholders, the invoice / reception piece group, swap / transfer / refining headings and print headers. What is left is **not wording** and waits for the owner's decisions: the structural report items, the printed invoice and its History tab, manual invoice lines, a reception draft state, new columns on swap positions and inventory, and the unbuilt jewellery screens.

## A. Style differences that affect many screens (shared parts)
| Element | Stitch (most common) | Ours | Difference |
|---|---|---|---|
| Page title | headline-md: 24px / 32px line, weight 600, letter spacing -0.01em (98 of 122 screens) | `text-2xl font-semibold tracking-tight`: 24px / 32px, 600, letter spacing **-0.025em** | letter spacing (0.36px at 24px) **Fixed.** |
| Table header cell | 12px / 16px, weight 500, colour #45464d, padding **px-4 py-2.5** (most common; 11 screens use py-3) | 12px, weight 500, same colour, padding **px-4 py-3** | 2px more height per header cell than the most common Stitch value **Fixed** (py-2.5). |
| Table body cell | 14px / 20px, weight 500 (label-lg) in the most common variant (9 screens use exactly this; 79 variants exist), padding px-4 py-3 (some py-2.5) | 14px, **weight 400** (normal), padding px-4 py-3 | text is lighter than the most common Stitch variant **Left on purpose:** Stitch is split about 50/50 on weight 500 and on py-3 / py-2.5. |
| Buttons | h-10 (40px), px-4, radius 8px, 14px weight 500; fill #131b2e on most screens, #000000 on some | default button is **h-9 (36px)**; 40px only in the page-header action area, filter bars and side panels; fill #131b2e | buttons in pop-ups and full-page forms (for example the Cancel / Save of New reception) are 4px shorter; the black variant is not used **Fixed** (default is now h-10); the black #000000 variant is not used. |
| Inputs and selects | h-10 (40px), radius 6px or 8px, 14px | default input is **h-9 (36px)**, radius 8px, 16px text below 768px; 40px only in filter bars and side panels | inputs in pop-ups and full-page forms are 4px shorter **Fixed** (default is now h-10). |
| Cards | white, 1px border #c6c6cd, radius 8px, shadow-sm, padding 12px or 16px | white, 1px border, radius 8px, shadow-sm | same (padding varies per screen) |
| Colours | Material navy palette (surface #f8f9ff, text #0b1c30, primary #131b2e, border #c6c6cd, muted text #45464d, header tint #eff4ff) | same values in the theme | **match** |
| Font | Inter | Inter Variable | match |
| Radius scale | 4px / 8px / 12px | 4.8px / 6.4px / 8px / 11.2px (scaled from 8px) | small steps differ (4 vs 4.8, 6 vs 6.4, 12 vs 11.2) **Fixed** (4px / 6px / 8px / 12px). |
| Page padding | p-6 (24px), space between blocks 24px (13 screens) or 16px (others) | p-4 on phones, p-6 from 640px, blocks 24px | match on desktop |

## B. Sign in (Stitch code against ours): **fixed for tablet and desktop on 2026-12-17**
Phones and the Change password screen keep the 40px style, which is what Stitch uses for them.
| Item | Stitch | Ours |
|---|---|---|
| Title size | 20px (`text-xl`) | 24px (`text-2xl`) → **now matches** (tablet and desktop) |
| Input and button height | 36px (`h-9`), radius 6px | 40px (`h-10`), radius 8px → **now matches** (tablet and desktop) |
| Space between label and input | 6px (`space-y-1.5`) | 8px (`space-y-2`) → **now matches** (tablet and desktop) |
| "Forgot your password?" text | 12px | 14px → **now matches** (tablet and desktop) |
| Logo tile | 112px, radius 12px, 28px below | 96px on phones and 112px from tablet up, radius 16px, 32px below, with a ring → **now matches** (tablet and desktop) |
| EN / FR switch | radius 6px, grey background, 12px, active one white with shadow | radius 8px, white background → **now matches** (tablet and desktop) |
| Header padding | 24px everywhere | 16px on phones → phones left at 16px |
| Page background | fixed #F8FAFC | a tint of the theme colours, slightly different → **now matches** (tablet and desktop) |

## C. Sidebar menu
- Stitch items we **also** have: Dashboard, Approvals, Reception, Lab reports, Invoices, Price fixing, Payments, Cash & bank, Party ledger, Swap, Inventory, Transfers, Refining, Metal rates, Suppliers & customers, Agents, Users, Offices, Departments, Currencies, Reports; jewellery: Sales, Custom orders, Repairs, Old gold, Returns, Purchases, Stock, Stock counts, Categories.
- Items **we have that no Stitch screen has** (added later, no design): Laboratories, Weight types, Delivery parties, Ledger import.
- Stitch items **we do not have**: Instalments (jewellery). Some Stitch screens show other names ("Assay & Purity", "Vault Transfers", "Trades & Deals") that appear on one screen each and look like generator variations.
- Our menu has group headings (Operations, Money, Stock, Reports, Setup); Stitch shows them on 16 to 18 screens and not on the others.

## D. Screen by screen: Stitch wording that is not in our code
Only wording differences that look real are listed. "Not in our code" means the same words were not found in our files for that screen. A few may be the same idea in other words; they are still differences from Stitch.

### Desktop screens
- **#11 Users + new user panel**: placeholder: Search by name, username, or email... — **placeholder fixed** (`8fbd381`)
- **#13 Approval details + reject**: column: Document; column: Summary
- **#14 Offices + edit office panel**: placeholder: Search offices by code, name, city... — **placeholder fixed** (`8fbd381`)
- **#30 Suppliers & customers**: placeholder: Search by code, name, phone...; filter: Select an agent — **placeholder fixed** (`8fbd381`)
- **#31 Supplier profile**: column: Gold debit g; column: Gold credit g; column: Running gold balance
- **#32 Agents**: placeholder: Search agents by code, name, or phone... — **placeholder fixed** (`8fbd381`)
- **#34 Bullion metal rates**: column: Entered by; button: 30 days
- **#35 Jewellery metal rates**: column: Entered by; button: 7 days; button: 30 days
- **#48 Receptions**: placeholder: Search receptions by number, supplier... — **placeholder fixed** (`8fbd381`)
- **#50 Reception piece panel**: column: Declared Net (g); column: Office Net (g); button: Save draft; button: Complete reception — not wording: the piece panel was replaced by bars (2026-12-11)
- **#51 Lab work queue**: label: Click to upload or drag and drop PDF, PNG or JPG up to 10 MB; placeholder: Enter assay observations or sample notes... — **remarks placeholder fixed** (`8fbd381`); the upload text is still different — upload box **fixed** (`0220903`)
- **#57 Print lab report**: title: MOD Gold and Jewellery — false alarm (the name is printed); the one-row results table is structure
- **#64 Unfixed purchase invoice**: column: Gross g; column: Rate/g; column: Premium/g; button: Print; button: + Add line; button: History; button: Schedule fixing; label: Pricing mode — label "Pricing mode" **fixed** (`0220903`); the rest is features not built (see the section above)
- **#65 Invoice line and margin history**: column: Reception / Piece; column: Gross (g); column: Rate/g; button: Export PDF; button: Post Invoice; button: + Add line — not wording: features not built (Export PDF, Post Invoice, manual lines)
- **#67 New price fixing**: column: Allocate g
- **#68 Payments**: column: Party or agent
- **#69 New payment**: column: Payment limit; column: Exchange rate; label: Counterparty type; label: Stock piece; filter: Select bar / piece...
- **#70 Cash and bank**: column: Payment number
- **#71 Party ledger**: column: Metal balance g; filter: All metals
- **#73 Print payment receipt**: title: MOD Gold and Jewellery; column: Invoice number; column: Previously paid; column: Balance remaining — **headings and column names fixed** (`0b1bb88`); "Previously paid" not added (depends on approval state)
- **#74 Print fixing confirmation**: title: MOD Gold and Jewellery; heading: Invoices allocated; column: Invoice number; column: Previously fixed g — **heading and column name fixed** (`0b1bb88`); "Previously fixed g" not added
- **#83 Inventory**: column: Gold · Bar (g); column: Gold · Scrap (g); column: Gold · Sample (g); column: Silver · Bar (g); column: Silver · Scrap (g); column: Silver · Sample (g); column: Refiner; button: New transfer — false alarm for the Gold · Bar (g) columns (they exist); "Refiner" is new data
- **#84 Stock piece details**: column: Metal & Type; button: + New Stock Piece
- **#85 Transfers**: column: Sent weight g; column: Actions — **column headings fixed** (`d13498c`); one row per transfer and the From / To columns are structure
- **#86 New transfer**: column: Metal & Type; placeholder: Filter stock code... — **filter placeholder fixed** (`8fbd381`); the scan box and Metal & Type column are still different
- **#87 Confirm transfer arrival**: column: Sent weight g; button: Report a problem; placeholder: Scan barcode or enter stock code... — placeholder **not fixed**: needs a new field or search, not wording — not wording: "Report a problem" is a feature
- **#88 Stock adjustment**: column: Metal & Purity; button: Stock adjustment; button: New piece
- **#89 Refining jobs**: column: Input g; column: Output g; column: Gold recovered g; column: Silver recovered g; placeholder: Filter by job number, refinery... — placeholder **not fixed**: needs a new field or search, not wording — **"Silver recovered g" fixed** (`d13498c`); "Input / Output / Loss fine g" kept (more exact)
- **#90 Refining job**: column: Gold fine g; column: Silver g; column: New stock code; placeholder: Scan barcode or enter stock code... — placeholder **not fixed**: needs a new field or search, not wording
- **#96 Swap charges waiting**: column: Unfixed g; column: AM/PM rate per g; column: Swap % yearly — **fixed** (`d13498c`)
- **#97 Swap positions**: column: Unfixed g; column: Free days left; column: Today's expected charge; button: New swap; button: Daily charges — not wording: new columns and buttons
- **#98 Swap history**: column: Decided by — not wording: needs a "Decided by" column
- **#99 Swap rates and party settings**: heading: Rate change; column: Long % p.a.; column: Short % p.a.; column: Effective date; column: Changed by; placeholder: Leave empty to use default — **placeholder fixed** (`8fbd381`) — **Long / Short % p.a. and Effective date fixed** (`d13498c`); the history table and "Changed by" are new data
- **#100 Print swap statement**: title: MOD Gold and Jewellery — false alarm (the name is printed); **"Rate per g" restored** (`0b1bb88`)
- **#102 Swap history**: column: Decided by — not wording: needs a "Decided by" column
- **#104 Jewellery stock (photos)**: placeholder: Scan tag or barcode... — placeholder **not fixed**: needs a new field or search, not wording
- **#105 Jewellery weight stock**: column: Today's value; column: Actions; button: Export CSV; button: Stock adjustment; button: Reset; placeholder: Filter by office, category, metal...; filter: All categories — placeholder **not fixed**: needs a new field or search, not wording
- **#107 Add many pieces**: heading: Batch defaults — applied to all rows; column: Tag no (auto)
- **#109 Stock counts**: placeholder: Filter by count number or staff... — **placeholder fixed** (`8fbd381`)
- **#131 Report centre**: **fixed** (title, subtitle). Remaining: headings Daily sales; Stock and ageing (jewellery reports, not built)
- **#132 Report: bullion positions**: **wording fixed.** Remaining: columns Provisional value; Margin held; Unpaid swap (new data); we have an extra Invoices column
- **#133 Report: purchases and sales**: **title and buttons fixed.** Remaining (a grouped summary report, not the invoice register we have): headings Bought vs. Sold (fine g); Breakdown by Party; columns Purchases g; Avg buy rate; Purchase value; Sales g; Avg sell rate; Sales value; label Group by
- **#134 Report: bullion stock valuation**: **title, buttons and filters fixed.** Remaining: columns Market value; Difference; Uncosted unfixed g; Type; label As of date
- **#135 Report: bullion profit and losses**: **title, headings, columns, buttons fixed.** Remaining: label "Premiums & fees" (kept "Fees charged": different meaning)
- **#140 Report: party balances**: **not built as a report** (ours opens the Party ledger). Stitch has ageing columns 0-30d, 31-60d, 61-90d, >90d, Gold g, Silver g, labels Party type, As of date, filters All modules, All types
- **#141 Report: cash and bank book**: **buttons and column name fixed.** Remaining: heading Cash & bank book; buttons Reset; Apply; a Description column (we show Method and Reference instead)
- **#142 Report: daily closing**: **subtitle fixed.** Remaining (structure): headings Purchases and receptions; Metal in and out in grams with closing stock; separate Sales table; columns Channel; Net grams; Metal value; Making charges; Collected; Opening stock (g); Metal in (g); Metal out (g); Closing stock (g)
- **#143 Report: audit log**: **fixed** (Print / PDF, filter wording, Record column)

Match on wording (no difference found): #1 Sign in, #2 Sign in, #3 Bullion Dashboard, #8 Jewellery Dashboard, #12 Approvals, #15 Departments + new department panel, #16 Change password, #17 Approvals history, #33 Currencies & exchange rates, #49 New reception, #56 Print reception slip, #63 Bullion invoices, #66 Price fixing, #103 Jewellery categories, #106 Add jewellery piece, #108 Print jewellery tags.

### Tablet screens
- **#9 Jewellery Dashboard (tablet)**: column: Amount or details
- **#18 Users (tablet)**: placeholder: Search by name, username, or email...; filter: All Roles — **placeholder fixed** (`8fbd381`)
- **#20 Approvals (tablet)**: column: Type & Number; column: Office & Requester
- **#22 Approval details + reject (tablet)**: column: Document; column: Amount / Weight
- **#24 Offices and departments (tablet)**: placeholder: Filter offices by code, name, or city... — **placeholder fixed with the desktop wording** (`8fbd381`)
- **#36 Suppliers & customers (tablet)**: column: Gold g; placeholder: Search by code, name, phone... — **placeholder fixed** (`8fbd381`)
- **#38 Supplier profile (tablet)**: column: Source and number; column: Gold debit (g); column: Gold credit (g)
- **#40 Agents (tablet)**: placeholder: Search agents by code, name, or phone... — **placeholder fixed** (`8fbd381`)
- **#42 Exchange rates (tablet)**: label: Effective date & time
- **#44 Bullion metal rates (tablet)**: button: 7 days; button: 30 days
- **#46 Jewellery metal rates (tablet)**: column: Entered by; button: 7 days; button: 30 days
- **#52 Receptions (tablet)**: column: Pieces & gross g; placeholder: Search receptions by number, supplier... — **placeholder fixed** (`8fbd381`)
- **#53 New reception (tablet)**: button: Take photo / attach assay documents
- **#54 Reception piece (tablet)**: heading: Measurement & Assay; label: Piece type — not wording: the piece panel was replaced by bars (2026-12-11)
- **#55 Lab work queue (tablet)**: label: Assay Certificate / Attachment; label: Click to upload or drag and drop — PDF, PNG or JPG up to 10 MB — upload box **fixed** (`0220903`); the Assay Certificate label is still different
- **#75 Bullion invoices (tablet)**: column: Fine g / Unfixed g
- **#77 Unfixed invoice (tablet)**: column: Gross / Net g; column: Rate/g; button: Print; button: + Add line; button: History — not wording: same as #64
- **#79 New price fixing (tablet)**: column: Allocate g
- **#81 New payment (tablet)**: column: Payment limit; column: Exchange rate; label: Counterparty type
- **#91 Inventory (tablet)**: heading: Totals by Office & Type; column: Gold · Bar (g); column: Gold · Scrap (g); column: Silver · Bar (g); column: Silver · Scrap (g); button: + New transfer — same as #83
- **#94 Confirm arrival (tablet)**: column: Sent weight (g); placeholder: Scan barcode or enter stock code... — placeholder **not fixed**: needs a new field or search, not wording
- **#95 Refining job (tablet)**: column: Gold fine g; column: Silver g; column: New stock code; placeholder: Scan barcode or enter stock code... — placeholder **not fixed**: needs a new field or search, not wording
- **#110 Count stock list (tablet)**: column: Lot / Category; column: Expected Qty; column: Counted Qty; column: Expected Grams; column: Counted Grams — placeholder **not fixed**: needs a new field or search, not wording

Match on wording (no difference found): #5 Sign in (tablet), #6 Bullion Dashboard (tablet), #28 Departments (tablet), #29 Change password (tablet).

### Phone screens
- **#25 Offices (phone)**: placeholder: Search offices by code, name, or city... — **placeholder fixed with the desktop wording** (`8fbd381`)
- **#37 Suppliers & customers (phone)**: placeholder: Search by code, name, phone... — **placeholder fixed** (`8fbd381`)
- **#41 Agents (phone)**: placeholder: Search agents by code, name, or phone... — **placeholder fixed** (`8fbd381`)
- **#43 Exchange rates (phone)**: label: Effective date & time
- **#45 Bullion metal rates (phone)**: heading: Today's rates
- **#59 Receptions (phone)**: placeholder: Search receptions by number, supplier... — **placeholder fixed** (`8fbd381`)
- **#60 New reception (phone)**: button: Take photo / attach assay documents
- **#61 Reception piece (phone)**: label: Weight in water (g) — not wording: the piece panel was replaced by bars (2026-12-11)
- **#62 Lab result (phone)**: label: Density (g/cm³); label: Assay Certificate / Attachment; label: Tap to upload — PDF, PNG or JPG up to 10 MB
- **#76 Bullion invoices (phone)**: placeholder: Search invoices by number, party... — **placeholder fixed** (`8fbd381`)
- **#78 Unfixed invoice (phone)**: heading: Assay & handling fee; button: Margin details; button: Add line — not wording: same as #64
- **#80 New price fixing (phone)**: label: Allocate g
- **#93 New transfer (phone)**: heading: Scanned pieces; placeholder: Scan next piece — placeholder **not fixed**: needs a new field or search, not wording

Match on wording (no difference found): #4 Sign in (phone), #7 Bullion Dashboard (phone), #10 Jewellery Dashboard (phone), #19 New user (phone), #21 Approvals (phone), #23 Approval details (phone), #26 Departments (phone), #27 Change password (phone), #39 Supplier profile (phone), #47 Jewellery metal rates (phone), #82 New payment (phone), #92 Inventory (phone), #101 Swap approvals (phone).

## E. Stitch screens with **no code in our app yet** (25)
- #58 Print piece labels (desktop)
- #72 Print invoice (desktop)
- #111 Jewellery purchases (desktop)
- #112 New jewellery purchase (desktop)
- #113 Tag purchased pieces (desktop)
- #114 Tag purchased pieces (tablet) (tablet)
- #115 Print purchase note (desktop)
- #116 Sales (desktop)
- #117 New sale (desktop)
- #118 New sale (tablet) (tablet)
- #119 Custom order (desktop)
- #120 Repairs (desktop)
- #121 Old gold buy and exchange (desktop)
- #122 Sales return (desktop)
- #124 Print sale documents (desktop)
- #125 Jewellery payments (desktop)
- #126 New jewellery payment (desktop)
- #127 Instalment plan (desktop)
- #128 Instalments due (desktop)
- #129 Instalments due (phone) (phone)
- #130 Print balance reminder (desktop)
- #136 Report: daily sales (desktop)
- #137 Report: sales person (desktop)
- #138 Report: jewellery stock and ageing (desktop)
- #139 Report: jewellery profit (desktop)

Print piece labels and Print invoice are bullion; every other entry is jewellery (purchases, sales, orders, repairs, old gold, returns, payments, instalments, their printouts, and four jewellery reports). They show "Coming soon" in the menu.

## F. Built here with no Stitch design
Weight types, Laboratories, Delivery parties, Ledger import, lab lots and purity reports, deliveries, party currency rates tab, "Create from image" on New reception, and the searchable party selector.

## G. Not checked by this audit
- Positions, spacing and exact sizes of individual elements beyond the main style values in section A.
- Dark mode (Stitch has only light designs).
- Change password was compared by wording only (section D), not by style values.
- How tablet and phone layouts reflow (the Stitch phone screens are 780px wide designs); only their wording was checked.
- Icons (Stitch uses Material Symbols, we use Lucide icons: shapes differ by design).

---
## Earlier audit (2026-12-14), kept as history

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

