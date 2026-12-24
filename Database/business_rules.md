# MOD Gold: business rules

The table design is in [mod_gold.json](mod_gold.json) and the PostgreSQL script is
[schema.sql](schema.sql). This document holds rules, calculations, approvals and allowed values.

## 1. Scope
One database serves two ERP modules with separate processes and accounting.

| Part | Table names | Flow |
|---|---|---|
| Shared | no prefix | Users, roles, offices, departments, suppliers/customers, agents, currencies |
| Bullion | `bullion_` | Reception, lab report, invoice, fixing/payment, ledger, daily swap; stock transfer, refining, adjustment, return |
| Jewellery | `jewellery_` | Purchase, stock, sale/order/repair, delivery, payment, ledger; old gold, returns, refinery |

Metals are gold and silver. Jewellery has no manufacturing and no stones.
Accounting with a chart of accounts and journals was decided on 2026-12-23 (management accounts,
not the official books; see "Accounting" in section 2); it is **not built yet**, and until it is,
the party ledgers, cash books and the Profit and losses report are the only accounting.

## 2. Common rules

### Users and access
- Sign-in is by username and password. Admin sets a temporary password; `must_change_password`
  forces a change at the next sign-in. Raising `token_version` signs the user out everywhere.
- Seven fixed roles: Admin, Accounts, Inventory Manager, Finance Manager, Inventory Assistant,
  Sales, Sales Manager.
- Inventory Manager needs a location. Sales and Sales Manager need a department that belongs to the
  user's location.
- A user may hold several roles, in one or both modules. Removing a role keeps its history.
- Permissions are defined in the application code.
- Admin assigns roles and module access, and can perform any allocation.
- (Decided 2026-12-23, context merge point 5; not built yet.) **Restrictions per user:** on top of
  roles and offices, a user can be restricted from particular suppliers/customers (and agents) and
  cash, bank or mobile-money accounts. Open by default: a user sees what their role and office
  allow, except what is on their restriction list. Each entry has a level: **Hidden** (the party or
  account does not exist for that user: not in lists, pickers or search, its documents and ledger
  cannot be opened, report rows show "Restricted" while totals stay complete) or **No amounts**
  (the user can see and choose the party and open its documents, but not its balances, ledger,
  statement, or the amounts and declared values on its documents). Finance Manager and Admin are
  never restricted. Admin and Finance Manager set restrictions, both on the user's page
  ("Restrictions" tab) and on the party's profile or the account ("Restricted for"); every change
  is in the audit log. A user is never shown their own restrictions.

### Suppliers/customers and agents
- (Decided 2026-12-23, context merge point 2; not built yet.) **Each supplier/customer and each
  agent belongs to one module** (Bullion or Jewellery; Shipping and Remittance later). A module
  shows, picks and searches only its own parties and agents, and a party links only an agent of
  its module. Someone who deals with both modules is two separate records. Until this is built,
  the rules below still describe one shared list.
- (Decided 2026-12-23, context merge point 6; not built yet.) **Agent commission rates per party,
  with dates.** A supplier/customer still has at most one agent (`party.agent_id`, as today). Each
  party-agent pair can have its own commission rate (per gram and/or per invoice, in a currency);
  where it has none, the agent's own rate is the default. Both the agent's rate and a pair's rate
  keep a **history with "from" dates** (like party currency rates, B23): a new rate starts on its
  date and the older ones stay. An invoice takes the rate in force on the **invoice's date**
  (the pair's rate, else the agent's), so a back-dated invoice gets the rate of its date. The
  invoice keeps its commission as today, so later rate changes never change it; it is looked up
  again only when the invoice's party or date changes. A pair's history stays if the party is
  linked to another agent and later back. Applies to both modules (agents belong to one module,
  point 2). Changed and seen by those who manage agents (Accounts, Finance Manager, Admin);
  every change is in the audit log.
- Codes are automatic: `P-00001` for suppliers/customers, `AG-0001` for agents.
- Everyone signed in sees agents and suppliers/customers, except Sales and Sales Manager, who
  see and add only customers (`customer` or `both`).
- Adding a supplier/customer: Accounts, Finance Manager, Inventory Manager, Inventory Assistant,
  Sales, Sales Manager and Admin. A manager's or Admin's new record is approved at once; others go
  to the creator's line manager (`approval_status` = `pending`).
- A waiting supplier/customer can be used on documents and is shown as waiting. If rejected (or
  the request is cancelled) it becomes `rejected` and inactive; its documents stay.
- Edits apply at once (audit log only). Saving a name or phone that already exists shows the
  matching records as a warning; saving is still allowed.
- Agents are added and edited by Accounts, Finance Manager and Admin, without approval. Per-gram
  and per-invoice commission may both be filled; a commission currency is required when either is.
- Only active agents can be linked to a supplier/customer.

### Data rules
- Unique: usernames, codes, document numbers and tag numbers.
- Only one active `user_role` row per user, role and module.
- Exactly one base currency. The first currency added becomes the base. The base can be
  changed only until any exchange rate or document exists, and cannot be made inactive.
- Currency codes are 3 capital letters and fixed once created. Offices, agents and documents
  must use an existing, active currency.
- Exchange rates are typed as **1 foreign = X base** (`rate_to_base`, 8 decimals, more than 0),
  one per currency and start time. Only Admin adds them.
- A document's default rate is the newest rate entered **on the same business day** up to the
  document's time (day boundaries use `APP_TIMEZONE`). No rate that day: the user types one. The
  base currency is always 1. The rate can be changed on the document.
- Admin can edit or delete a rate until a document has used it; after that, add a new rate.
- Combined reports use the base currency.
- An office metal rate overrides the company rate. A company rate applies only to offices that use
  the same currency. Old rate rows are never changed.
- Fill exactly one of these alternative links:

| Table | Links |
|---|---|
| `bullion_lab_report` | received piece or stock record |
| `bullion_payment`, `bullion_party_ledger` | party or agent |
| `bullion_payment_allocation` | invoice or swap charge |
| `jewellery_payment` | party, agent or walk-in name |
| `jewellery_payment_allocation` | one target document (`installment_id` is added beside its invoice) |

### Weights and money
- Fine weight = net weight x purity % / 100 (purity ‰ / 1000).
- (Decided 2026-12-18.) **Purity is shown and typed in per mille (‰) on the bullion screens**, with 2
  decimals (91.675 % = 916.75 ‰; 24 carat = 999.9 ‰ is typed as such). The database and the API keep
  `purity_pct` as a percentage with 3 decimals; the screens convert (‰ = % x 10; typed ‰ ÷ 10).
  Where a purity is typed it goes up to 1000. Carat figures are unchanged, and the silver, copper
  and other-metal shares of a lab result stay in %. Jewellery screens keep % for now.
- 1 troy ounce = 31.1034768 g. 1 tola = 11.6638 g. **The ounce used by the program is the weight type marked as the ounce in Setup > Weight types** (one active type; metal rates typed in ounces take its grams and keep them on the rate; purity report ounces use it); with none marked it is the troy ounce above.
- Decimal places: weights 3, purity 3 (as %; 2 as ‰), rates 4, money 2, currency exchange rates 8.
- (Decided 2026-12-19.) **Money follows each currency's Decimals** (Setup > Currencies: XOF 0, AED 2, BHD 3;
  2 when not set), not only on the screens: on bullion documents every amount the server works out (line
  amounts, sub-total, total, commission, margin, payment limit, fixing and allocation amounts, converted
  payment amounts, swap charges, stock cost shares) is rounded to them, and a typed fee, discount or
  other charge is rounded to them first. A payment or an allocation with more decimals than its currency
  has is refused (AMOUNT_DECIMALS). So a total in a no-decimal currency is a whole number the party can
  pay exactly. Amounts saved before a currency's Decimals were lowered (an XOF invoice with cents once XOF is set to 0 decimals) are rounded by `npm run recost` (dry run first, then `--apply`): fixings, then invoices (lines, fees, discount, other charges, commission, totals; an unfixed invoice is worked out again from its rounded fixings), with stock costs, the amount paid and the ledger following. A bar's own charges are used as typed, as for a new invoice. Payments (money that moved) and swap charges (already posted) are listed, never changed. Bullion rates per gram keep 8 decimals (a rate typed for an ounce, tola or bar is divided by its grams; premiums keep 4). Amounts saved before this keep their cents; jewellery
  still uses 2 decimals.
  Never use floating point.
- Account balance = opening balance + counted money received - counted money paid.
- (Decided 2026-12-12, B7.) The cash & bank page shows each account's statement for a period
  (approved payments only, running balance); it prints and exports to CSV. Accounts are added and
  edited in a pop-up; an account is retired by making it inactive, never deleted.

### Accounting (decided 2026-12-23, context merge points 3 and 4; not built yet)
These are **management accounts**, not the official books (an outside accountant keeps those).
Until this is built, the rules elsewhere in this file still describe how the system works today;
"Rules that change" at the end lists where they will differ.

**Structure and chart**
- One chart of accounts for the whole company. Every journal line carries its **module** and its
  **office**, so the P&L and trial balance can be shown per module, per office or combined.
- A general chart: 1xxx assets, 2xxx liabilities, 3xxx equity, 4xxx income, 5xxx cost of sales,
  6xxx expenses. Starting list: cash (one account per cash account), bank (one per bank account),
  mobile money, card (jewellery), receivables, advances to suppliers, metal stock (gold, silver),
  metal sold not yet fixed, jewellery stock, old gold, stock in transit, stock in refining;
  payables, customer advances and deposits, agent commission payable; capital, retained earnings,
  opening balances; bullion sales, sales discounts, jewellery sales, making charges, charges
  income (one account per charge type), swap income, repair income, FX gain, other income; cost of
  metal sold, cost of jewellery sold, refining fees, weight loss, lab differences, agent
  commission, stock adjustments and write-offs; operating expenses (by hand), charges expense
  (one account per charge type), swap expense, FX loss.
- Admin and Finance Manager add, rename and deactivate accounts. An account with entries is
  deactivated, never deleted. System accounts used by automatic postings cannot be deleted or have
  their type changed.
- One Receivables and one Payables account; each module's party ledger is the detail under them.
  Each cash, bank and mobile-money account gets its own account automatically.

**Currency**
- Base currency **AED** for the whole company. Every journal line keeps the amount in the
  document's currency and its AED value.
- AED value = the **last known approved company exchange rate** at the document's date and time
  (pending or rejected rates are never used). A document is refused only when its currency has
  never had a rate; when the rate used is older than today the document and the dashboard show a
  warning. A party's own rate (B23) still decides how much of an invoice a payment covers; the AED
  value always uses the company rate, and the gap shows as FX.
- **Realized FX gain/loss** is posted automatically when a payment settles a document in another
  currency than AED. **Unrealized FX is a report only** (open foreign balances at today's rate;
  nothing posted). An FX report per office.
- The supplier portal (later) has its own currency, XOF, and never posts to these books; only a
  sale request the bullion desk confirms becomes a bullion document (in USD, valued in AED).

**Two ledgers**
- A **money ledger** (AED; debits = credits) and a **metal ledger** (fine grams per metal; debit
  grams = credit grams). Money and grams are never on the same line.
- Metal ledger accounts: vault stock, in transit, in refining, refining loss, owed to suppliers
  (unfixed), owed by customers (unfixed), and one **Metal position (priced)** per metal and office:
  the grams bought or sold at a fixed price, i.e. the grams on which the company carries the price
  risk. Vault + transit + refining = position + owed to suppliers - owed by customers.
- Metal held for others (stock owned by a supplier/customer) is not on the books; reports show it
  in grams only.
- Metal is valued **at cost, once fixed**. A valuation of metal (stock and unfixed positions) at a
  current rate is a **report only** in the P&L: the rate box starts from the latest rate sheet and
  can be overwritten; the rate used is printed; nothing is posted.

**Invoice parts**
- The **premium** keeps its sign (+ above the rate, - below) and is part of the price: inside Metal
  stock cost on a purchase, inside Bullion sales on a sale. It may also be typed per ounce or any
  weight type (divided by its grams, like the rate in B32).
- The header **discount** stays: it lowers Metal stock cost on a purchase and goes to Sales
  discounts on a sale.
- Fee lines, the header "other charges" and a bar's own charges become **named charge types**
  (Setup list). Each charge type has an income account (charged by us) and an expense account
  (charged to us), and how it is worked out (fixed amount, or per gram / weight type, e.g.
  shipping from the B33 rates).
- **Direction by module and invoice type:** bullion charges are taken off the invoice (purchase:
  charged by us, income; sale: charged to us, expense); jewellery charges are added (purchase:
  charged to us, expense; sale: charged by us, income). A charge type can be marked as the
  opposite way (an exception, e.g. shipping billed by us on a bullion sale).
- A charge to us always goes to its expense account, **never into stock cost**.
- A bar's own charge (mostly a testing charge on a purchase) is a named charge on that bar: it is
  not part of the gold's cost and shows as its own line on the invoice and the party's statement.

**What each bullion document posts** (money ledger / metal ledger)
- Reception, lab, lots, purity reports, deliveries: nothing.
- Fixed purchase: Metal stock (cost) / Payables; charges as above. Metal: vault + / position -.
- Unfixed purchase: only the premium in money (Metal stock / Payables), charges as above. Metal:
  vault + / owed to supplier +.
- Buy fixing: Metal stock value (grams x rate) / Payables. Metal: owed to supplier - / position +.
  When part of that gold was already sold, a separate automatic entry right after the fixing moves
  the sold part's cost from Metal stock to Cost of metal sold.
- Fixed sale: Receivables / Bullion sales; Cost of metal sold / Metal stock (cost). Metal:
  position - / vault -.
- Unfixed sale: at invoice Metal sold not yet fixed / Metal stock (cost), so stock always matches
  the vault. Metal: owed by customer + / vault -.
- Sell fixing: Receivables / Bullion sales (grams x rate, with the premium share); Cost of metal
  sold / Metal sold not yet fixed (cost share by grams fixed). Metal: position + / owed by
  customer -.
- Settle on lab (relicat), valued at each bar's own rate + premium: Metal stock while the bar is in
  the vault (its cost is corrected), **Lab differences** once it is sold; against Payables (or the
  reverse when the lab finds less). Metal: vault and position move by the grams difference.
- Agent commission: Agent commission (expense) / Agent commission payable.
- Payments: out Payables / Bank or Cash; in Bank or Cash / Receivables; an unallocated part is an
  advance to suppliers (out) or a customer advance (in). FX on settlement to FX gain or FX loss.
- Swap charge: a positive % is Receivables / Swap income; a negative % is Swap expense / Payables.
- Refining: sent Stock in refining / Metal stock (both ledgers); done Metal stock (fine out at the
  inputs' cost per fine g) and **Weight loss** (lost fine g x that cost, at once) / Stock in
  refining; metal: vault + and refining loss + / in refining -. The refinery fee invoice: Refining
  fees / Payables.
- Transfers move grams **and value**: sent In transit / Stock of the sending office; arrived Stock
  of the receiving office / In transit; a weight difference on arrival is a stock adjustment at
  the receiving office.
- Adjustments and write-offs: Stock adjustments / Metal stock (or the reverse for a gain), both
  ledgers.
- Opening balances (parties, cash, stock): against Opening balances (equity).
- A document waiting for approval posts nothing. Postings are automatic; the party ledger and the
  journal come from the same posting.
- Still to settle with a worked example when built: metal payments (stock paying grams owed).

**Financial year and editing** (3.6)
- The financial year is a Setup value (default 1 January - 31 December; Admin may change it).
  There is no monthly lock date.
- Closing a year is optional: it moves the year's income and expenses into Retained earnings and
  carries the balances (money, metal ledger, party ledgers) forward. Finance Manager and Admin
  close a year, and may re-open it with a reason (audit log).
- A closed year can still be changed: documents dated in it can be added, edited or cancelled and
  its closing is worked out again automatically. Only Finance Manager and Admin may do it, after a
  warning ("This changes the closed year 2026"); other roles cannot.
- An edited document always rewrites its journal entry (open or closed year), as the party ledger
  does today; the audit log records every change.

**Manual journals and openings** (3.7)
- Accounts creates manual journals (rent, salaries, cash deposited in the bank, corrections, other
  income); they wait for the Finance Manager (or a Manager PIN). Finance Manager and Admin post at
  once. A journal has a date, a description, lines (account, module, office, debit or credit,
  currency) and optional files, and is saved only when debit = credit. Edited or cancelled (with a
  reason) like other documents.
- A manual journal may post to Receivables and Payables only with a party on each line (it then
  shows in that party's ledger and statement), and to Cash, Bank and Mobile money (it shows in the
  cash book). It may not post to stock accounts (Metal stock, In transit, Metal sold not yet fixed,
  Stock in refining, Jewellery stock, Old gold) or to the metal ledger: stock moves only through
  stock documents. Other accounts are free. A money transfer between two parties is a manual
  journal with a Receivables/Payables line for each party.
- Openings all go against Opening balances (equity): party openings (money and grams, as built),
  cash/bank account openings (as built), jewellery opening stock (B19), a **new bullion opening
  stock** (company bars with weight, purity and cost per bar, by office) and an **opening journal**
  (a manual journal marked opening: capital, loans, fixed assets). When all openings are in, a check
  shows what is left in Opening balances (the starting net worth) and the Finance Manager moves it
  into Capital with one journal.

**Reports and export** (3.8, 3.9)
- Trial balance (AED and document currencies), metal trial balance (grams), profit and loss (by
  account, with the period before and change %, and the metal valuation section at a typed rate),
  balance sheet, general ledger (one account, running balance, links to documents), journal list
  (source and user filters), FX report (realized per office and currency; unrealized at today's
  rate, report only), charges report (by charge type, earned and paid, per party). Filters:
  period, module or combined, office or all; Print/PDF and Excel like the other reports.
- Finance Manager and Admin see all of them; Accounts sees the trial balances, general ledger,
  journal list, FX report and charges report (not the profit and loss or the balance sheet).
- Export for the outside accountant: one journal file per period (Excel/CSV): date, document
  number, description, party, account code and name, module, office, debit, credit, currency, AED
  amount. No separate accountant's code.

**Rules that change when this is built**
- Bullion fee lines are today taken off a purchase and added to a sale; they become charge types
  with the module direction (a bullion sale's charge is ours to pay unless the type is an
  exception).
- Header "other charges" (today added to what we pay on a purchase and part of stock cost, audit
  item 8) and a bar's own charges (today part of the line amount and the average premium, audit
  item 13) become named charges, outside stock cost.
- The B33 shipping suggestion becomes a charge type ("Shipping", per gram), marked as an exception
  on bullion sales if it is billed by us.

## 3. Bullion

### Metal rates
- Only Admin adds rates, singly or several at once (all saved or none). Rates are never edited or
  deleted; a wrong rate is fixed by adding a newer one.
- Typed per gram, ounce, tola or kg and stored as typed; calculations convert to per gram.
- One rate per metal, place (office or company), currency, session and start time. An office
  rate must be in the office's currency.
- A document's default rate uses rates entered **that business day** up to the document time,
  **per session**: for AM and for PM, the office's own rate if it has one, otherwise the company
  rate of that session (in the office's currency). When no session is asked, the newer of the
  two is used. None that day: the user types it.
- **AM and PM rates are both required every day** (for each metal, from the office or the
  company). The dashboard warns when today's AM or PM rate is missing.

### Reception, laboratory, stock (decided 2026-12-08; A4.2 and A4.3 built)
- Numbers: `<office code>-RC-<year>-00001` for receptions, `<office code>-ST-<year>-00001` for
  stock records and `<office code>-LAB-<year>-00001` for lab reports, restarting each year per
  office (`document_counter`). The year is the business-local year of the document date.
- Receptions are made by the Inventory Manager, Inventory Assistant and Admin, in the user's own
  office (Admin chooses). Accounts and Finance Manager can view all offices' receptions.
- Metal, entry type and office are fixed once saved. The supplier/customer must be active (a
  waiting one is allowed).
- Per piece, empty values are worked out: net = gross; purity from karat (and karat from
  purity); density = dry weight / (dry weight - weight in water); purity estimated from density
  (gold with silver, silver with copper); fine = net x purity / 100. Typed values are kept.
- The piece's stock is reduced by sampling (before - after). A sample needs a disposition.
- While waiting for approval the Inventory Assistant can edit; once approved, only the Inventory
  Manager or Admin can. Editing stops when the reception is invoiced, closed or cancelled.
- A piece with a lab report or an invoice cannot be removed; the last piece cannot be removed.
- Cancelling (or a rejected approval) marks the reception cancelled and its stock returned.
  Stock that had counted gets a `return_out` movement; waiting movements become rejected.
- A reception by an Inventory Assistant needs the Inventory Manager's approval; its stock does
  not count until approved.
- Each received piece creates its stock record and an `in` movement at reception.
- Inventory-only stock belongs to the supplier/customer (`owner_party_id`), has no cost and is
  left out of company stock value.
- A piece's stock carries the best known weights (latest lab report, else office test, else
  declared) until it is invoiced.
- Density tests calculate density and estimated purity; the user can overwrite them.
- Receptions and lab reports can have many attached files (PDF, JPG, PNG; up to 10 MB each).
  The file content is checked, not just its name. Anyone who can view the document can open its
  files; those who can manage it can add or remove them.
- Lab (A4.3 built): pieces are sent to the lab (status "at the lab"); the lab queue lists waiting
  and at-the-lab pieces of the user's offices, oldest first. A lab report sets the piece to
  tested; when every piece is tested, the reception is tested.
- A lab report is never edited or deleted; a retest is a new report and the latest one counts.
  Reports need no approval. Reports can also be added for stock that did not come from a
  reception.
- For silver, the purity is the silver %, so "silver %" is left empty. Purity plus silver,
  copper and other metals cannot pass 100%.
- A returned or cancelled piece cannot be tested.
- (Decided 2026-12-11, from the Gold Settlement Ledger the ERP will replace; B2.4 built the API.)
  - Lab lots: pieces are sent to the lab in a lot `<office>-LOT-<year>-00001` for one lab; a lot
    can mix receptions and suppliers/customers of the office and metal. A retest goes in a retest
    lot `<office>-RT-<year>-00001` at a different lab.
  - Labs are a list in Setup (unique code, name, contact, phone, email, address, active), kept by
    the Inventory Manager and Admin without approval; everyone signed in can see it.
  - A lot is open (pieces can be added or removed), then sent (waiting received pieces are "at
    the lab"), then completed by itself when every piece has its result. Open or sent lots can be
    cancelled with a reason; pieces at the lab without any report wait again. Inventory Manager,
    Inventory Assistant and Admin make lots, in their own office.
  - A piece is in at most one open or sent lot. A normal lot takes untested pieces; a retest lot
    takes pieces with a report, at a lab that has not tested them. One result per piece per lot.
  - Single reports without a lot remain possible.
  - Purity is entered in ppt (‰, as on the certificate); the API also accepts %, and given both they
    must agree. (The screens ask for ‰ only since 2026-12-18.)
  - Each lab result keeps the lab's own reference and the certificate: a file attached to the
    lot and the page number for the piece.
  - After a retest, the first report counts until the retest has results; then the user chooses,
    per piece, which report counts (default: the retest). This replaces "the latest one counts".
  - Purity from the lab is parts per thousand ÷ 10 as %, **cut (not rounded)** to 3 decimals.
  - The supplier-declared (agreed) carat is what was agreed: it is never worked out from density.
  - Lab reports stay never edited or deleted (the ledger's "remove lab results" is not taken).
  - Reception bars as in the ledger (decided 2026-12-11, B2.4b): each bar is "Barre 1, 2, 3…"
    with its weight (g) and the agreed carat; purity = carat ÷ 24 and pure weight = weight ×
    purity are worked out. A reception may carry an optional agreed carat (above 0, up to 24)
    that new bars start with. No office test, sampling or density is entered at reception; those
    database fields stay but are hidden from the screens. Bars are typed as rows in a table.
  - Screens (B2.5): a lot is made by ticking waiting bars in the lab queue (same office and
    metal, not already in a lot) and choosing the lab. A retest is started from the reception
    page on tested bars; only labs that have not tested them can be chosen. Results are typed
    on the lot page one row per bar (lab ref, purity in ‰ with the carat worked out from it, certificate page); one test
    method and one certificate file are chosen for the rows. The report that counts is chosen
    per bar on the reception page.

### Reception, laboratory, stock
- An office flagged `bullion_inventory_only` makes only inventory-only entries. Other offices
  choose purchase or inventory-only on each reception.
- A supplier/customer is required on every reception. One reception can have several invoices.
- Declared values, office test and sampling are recorded per piece.
- Net loss = weight before sampling - weight after sampling - sample weight.
- One lab report per piece; a retest is a new report and the latest one counts. No approval step.
  Bars produced by refining get their own report.
- Stock enters at reception and is company owned.
- A sample kept by the office becomes its own `sample` stock record and reduces the original piece.
- Sale stock leaves when the sales invoice is saved. Cancelling the invoice returns it.
- Transfers are confirmed and reweighed on arrival. Adjustments need approval.
- (Decided 2026-12-09; A8.1 built.) Transfers are sent by the office's Inventory Manager or
  Assistant; an Assistant's waits for the Inventory Manager before it leaves. Then the stock is
  in transit, and only the receiving office's Inventory Manager (or Admin) confirms arrival with
  the reweighed weight; the stock then belongs to that office. The sender can stop a transfer
  until it arrives.
- A different arrival weight is explained by an adjustment created on arrival (sent and received
  weights in its reason); the stock takes the arrival weight, fine at the same purity.
- Adjustments correct gross/net weight and purity (fine recalculated) or write the record off
  (`written_off`), always with a reason. An Assistant's wait for the Inventory Manager; the
  Manager's and Admin's apply at once. Stock of a received piece not yet invoiced follows the
  reception and is changed there.
- (Decided 2026-12-09; A8.2 built.) Melting, refining and silver separation are run by the
  Inventory Manager or Admin, without approval. Numbers `<office>-PR-<year>-00001`. Inputs are
  company stock of one office and one metal, already bought (a received piece must be
  invoiced); silver separation takes gold. Inputs are `in_process` while open and `melted` when
  completed; outputs are new stock records. Output fine cannot exceed input fine; loss is shown
  in grams and %. Silver input of a gold process comes from the inputs' lab reports (silver %).
- Input cost is shared over the outputs: silver separation by market value (fine x latest buy
  rate per metal; by fine weight if a rate is missing), melting and refining by fine weight
  (confirms working assumption 2). Any input without cost leaves the outputs without cost.
- (Decided 2026-12-19.) **The outputs carry the cost of the fine grams that came out, not of the grams
  lost.** The lost grams' cost (loss fine g × input cost ÷ input fine g) is expensed when the job is
  completed, as "weight loss" in Profit and losses; if it also stayed in the outputs' cost it would be
  counted again when they are sold. Example: 100 g bought at 50,000 (5,000,000), melted to 98 g: the
  output costs 4,900,000, the weight loss is 100,000; sold for 4,998,000 the result is -2,000, not
  -102,000. `npm run recost` (dry run; `--apply`) lowers the outputs of jobs completed before this rule.
- The refinery fee is a fee-only purchase invoice made by Accounts and linked to the process; it
  is not stock cost. An open process can be cancelled; its inputs return to stock.
- Stock with a waiting transfer or adjustment takes part in nothing else until it is decided.
  Inventory Manager/Assistant see and move their own office's stock; Accounts and Finance see all.
- One metal per reception, invoice and fixing.
- Silver inside a gold bar is never charged to the supplier or customer.
- Silver separation returns both metals to stock. The refinery fee is a service invoice (metal
  empty), paid in money.

### Invoices
- Invoices have gold, silver or service lines. The user chooses each line's value source
  (declared, office, lab or manual).
- An invoice can be made before the lab report. Authorised users can edit it at any time, even
  after payment. No revision history is kept.
- On a fixed-price invoice the rate stays when weights change.
- Gold or silver line amount = fine weight x (rate per gram + premium per gram) + other charges.
- Header `other_charges` is positive to add and negative to deduct. There is no tax.
- Commission = agent's per-gram rate x net weight. If the invoice currency differs from the
  agent's, the user enters the rate.
- (Decided 2026-12-09; A5.1 built.) Numbers: `<office>-PI-<year>-00001` for purchases and
  `<office>-SI-<year>-00001` for sales, per office and year.
- Accounts, Finance Manager and Admin make invoices, in any office. No approval, except: editing
  a paid invoice and cancelling an invoice wait for Finance approval unless Finance or Admin does it.
- Fixed price: final at save. Unfixed: provisional until fully fixed (A6); its metal lines have
  no rate or amount yet, only the premium.
- Default rate: the office's rate of the invoice day (else the company rate), buy for a purchase
  and sell for a sale, from the chosen session or the newest. Only when the invoice is in the
  office's currency; otherwise, or with no rate that day, the user types it.
- On an edit, existing lines keep their rate unless a new one is typed. Invoice number, type,
  metal, pricing and office are fixed once saved.
- A purchase's metal lines are received pieces from one or more receptions (B3.1) of the same supplier/customer,
  office and metal, not inventory-only, each on one active invoice only. Empty value source takes
  the best known (lab, else office, else declared). Office values with only a purity use the
  declared weights.
- (Decided 2026-12-19.) The stock cost of a purchase is what we really pay for the metal: the line amounts
  **plus the header's other charges, less its discount**, spread over the pieces in proportion to their
  cost (the last piece takes the rounding). The fee lines are not cost: they are the party's charges to
  us (income, the "fees" line of Profit and losses). A sale's trading profit is what the customer pays
  for the metal, after the header discount and other charges (the total less the fees added to it),
  minus the cost of the pieces sold. `npm run recost` costs earlier purchases again.
- The piece becomes invoiced and its stock takes the line amount as cost; when every piece is
  invoiced the reception is invoiced. Cancelling frees the pieces and reopens the reception.
- A sale's metal lines are company stock (not owned by a party, counted) of that office and metal;
  it leaves stock as `sold` with a `sale_out` movement; cancelling adds `sale_return`.
- Fee lines are deducted on a purchase and added on a sale. A fee-only invoice has no metal and
  its total is its fees. The total cannot be below zero.
- Commission also adds the agent's per-invoice amount when in the same currency.
- (Decided 2026-12-11, from the Gold Settlement Ledger; B3.1 built the API.) The ledger's "paid"
  invoice is a fixed-price purchase: base = rate per fine gram. Lines start on the agreed carat
  (provisional). Engagement per invoice (default Yes): Yes = settled on the lab result; No = the
  agreed carat is final and there is nothing to settle.
  - Settlement shows per bar the provisional and lab values: lab amount = lab fine weight x
    (rate + premium) + other charges, from the report that counts. Relicat = lab − provisional:
    positive, we owe the supplier; negative, the supplier owes us.
  - Settling needs every bar's lab result and switches the lines to lab values, rates kept, as a
    normal edit (a paid invoice's edit waits for Finance approval). Payments then follow the new
    total. Only fixed-price metal purchases are settled this way.
  - Screens (B3.2, sales B3.3): a sale goes to a customer or a "both" party and takes company
    stock picked from the office's counted stock; one base for all lines as on a purchase.
  - Screens (B3.2): one base for all bars of a fixed purchase, each bar may have its own rate
    under "More". Bars are picked from the supplier's open bars grouped by reception.
  - (Decided 2026-12-12, B15.) Every purchase of metal has a report to send to the supplier,
    marked "Report sent" with undo (undo refused once settled). The relicat is settled only after
    the report is marked sent ("Send the report first").

### Purity deals, lab settlement and water tests (decided 2026-12-23, context merge point 7; not built yet)
- **Priced by carat or by purity.** A reception chooses "Priced by: Carat / Purity ‰"; the
  supplier/customer has a setting that gives the default for its new receptions. Priced by carat
  works as today. Priced by purity, each bar has a purity ‰ instead of a carat and its fine
  weight = weight x purity ‰ (no carat rounding). Carat and purity stay different things: a carat
  is never turned into a purity behind the user's back, nor the reverse.
- **The agreed discount** of a purity deal is the negative premium (premium with its sign, typed
  per gram, per ounce or any weight type; Accounting, invoice parts). No discount % of the value or
  % of the fine weight.
- **Settlement on the lab is automatic** when "Report sent" is marked on the invoice and every bar
  has its lab result: the bars switch to their lab values and the difference (relicat) is posted
  at once; it waits for approval when the user who marked it would need approval to settle. The
  "Settle on lab" click goes away. When a settled invoice's bar gets another counting report (a
  retest chosen in "Report used"), the settlement is worked out again automatically and only the
  difference is posted.
- **Settlement weight.** The lab's report weight is saved on each bar's lab result and shown
  beside ours. Which weight counts at settlement is a supplier/customer setting: **our weight**
  (default; fine = our weight x lab purity) or **the lab's weight** (fine = lab weight x lab
  purity). A warning shows when the lab weight differs from ours by more than a limit set in Setup
  (for example 0.5 g).
- **Density table (water tests).** Setup > Density table, one per metal, kept by Inventory Manager
  and Admin: rows "density from - to = carat and purity ‰". A bar can take an optional water test
  (weight in air, weight in water); density = weight in air / (weight in air - weight in water).
  The table's matching carat or purity is **only a suggestion**: it fills the bar's carat or ‰ box,
  which can be changed. The test, the density and the suggestion are saved on the bar.
- Rules that change when this is built: B15 (settling needed a "Settle on lab" click after
  "Report sent"), B2.4 (density not used at reception) and B2.6 (the reception's agreed purity ‰
  only recorded; on a purity reception it can fill new bars, as the agreed carat does).

### Unfixed invoices, margin and fixing
- Unfixed grams = total fine weight - fixed grams - grams settled in metal.
- Final money appears as grams are fixed, using the invoice's average premium.
- Fixings can be partial, cover several invoices, or exist before the invoice. They are allocated
  to the whole invoice, for the same party, metal and currency: buy to purchase, sell to sale.
- If the fine weight drops below the fixed grams, the allocation must be reduced.
- The provisional rate (from the rate table or typed) and margin % can be changed at any time.
  Each change adds a `bullion_invoice_valuation` row. These values never reach the ledger.

| Value | Formula |
|---|---|
| Provisional amount | unfixed grams x (provisional rate + average premium) |
| Margin amount | provisional amount x margin % / 100 |
| Purchase limit (maximum to pay) | fixed value + provisional amount - margin amount - swap amount - fees |
| Sale limit (minimum to collect) | fixed value + provisional amount + margin amount + swap amount + fees |

- (Decided 2026-12-19.) **Stock cost of an unfixed purchase:** once the invoice is fully fixed in money,
  each piece takes its cost: the money at the fixing rates shared by fine weight, plus its own premium
  (the last piece takes the rounding), so the pieces add up to the invoice's metal value. Until then,
  or when grams were settled in metal, the pieces have no cost; removing a fixing's grams takes the
  costs away again. (Before, such pieces never had a cost and their sales stayed "not yet valued".)
- Fees are the amounts charged to the party on service lines (for example assay and handling).
  They are deducted on a purchase and added on a sale. Example: purchase 100,000 - margin 10,000 -
  swap 16.67 - fee 250 = limit 89,733.33.

- (Decided 2026-12-09; A5.2 built.) The margin % is typed on each unfixed invoice (required). The
  provisional rate is typed or defaults to the same rate as the lines (office, else company; buy
  for a purchase, sell for a sale). Average premium = (sum(fine x premium) + the bars' own other
  charges) / total fine. (Decided 2026-12-19: a bar's other charges on an unfixed invoice were ignored
  before; they are a lump that does not depend on the fixing rate, so they are spread over the fine
  grams like the premium: counted in the valuation, in each allocation, in the total, in the ledger's
  invoice row and in the piece's stock cost.)
- Accounts, Finance and Admin revalue by hand (no approval); an empty rate takes the latest rate
  now. A daily automatic revaluation is added with swap (A9). An edit values the invoice again
  with its current rate and margin. A history row is added only when something changed.
- Fixed invoices have no margin or provisional rate. Fixed value is 0 until fixing (A6); swap is
  0 until A9. Header discount and other charges are not part of the limit.
- (Decided 2026-12-09; A6.1 built.) Fixing numbers: `<office>-FX-<year>-00001`. Accounts,
  Finance and Admin make fixings; Accounts' fixings wait for Finance approval and do nothing until
  approved. The rate is typed; the day's office rate (buy/sell by fixing type) is suggested.
  Fixing amount = grams x rate. Currency defaults to the office's.
- When a fixing starts counting it is allocated to the party's oldest open unfixed invoices
  first (can be turned off); a new unfixed invoice takes the party's open fixings, oldest first.
  Users can add or remove allocations by hand.
- Allocation amount = grams x (fixing rate + the invoice's average premium); it follows premium
  changes. (Decided 2026-12-19, so the cents agree everywhere.) It is made of two parts, each to the
  cent: the fixing part (grams x rate; when a fixing is fully allocated its last allocation takes the
  rounding, so its allocations add up to the fixing's amount) and the premium part (grams x average
  premium; when the invoice is fully fixed its last part takes the rounding, so the parts add up to
  the premium rounded once). Then a fully fixed invoice's total equals what the ledger holds
  (fixing amounts + the invoice's premium row) and a party's account closes at zero when the total
  is paid. Other invoices sharing a fixing are brought up to date when its allocations change. Fixed grams set the invoice's fixing status; fully fixed → final. Money so far =
  fixed value -/+ fees - discount + other charges.
- A fixing is edited only while waiting or open with nothing allocated. Cancelling an allocated
  fixing needs Finance approval (unless Finance/Admin) and releases its allocations; a rejected
  fixing never counts. An invoice with fixings cannot change supplier/customer or currency.
- A purchase paid above its limit, or a sale collected below it: show a warning, set
  `exceeds_limit`, and count it only after Finance approval.
- An unfixed invoice cannot be `overpaid` until fully fixed.
- (Decided 2026-12-12, B5.) The new fixing screen fills the party's unfixed invoices oldest first
  (the invoice it was opened from goes first); the user may change each line, and grams not
  allocated stay open on the fixing. Typed allocations replace auto-allocation and, for Accounts,
  apply when Finance approves. The rate is always typed; the day's AM/PM office rate is only
  offered. Each fixing prints a confirmation signed by MOD and the party.
- Cancelling an invoice releases its allocations.

### Payments and ledger
- A payment can cover several invoices. Without an allocation it is an advance or open amount.
- (Decided 2026-12-09; A6.2 built.) Bullion cash/bank accounts are made by Accounts, Finance and
  Admin; code `<office>-CASH|BANK|MOMO-01`; type, office and currency are fixed once saved.
- All bullion payments by Accounts wait for Finance approval; Finance and Admin's count at once.
  A payment with an allocation above an unfixed purchase's limit always goes to Finance (another
  Finance user or Admin when Finance made it). Only approved payments count.
- Numbers: `<office>-RV-<year>-00001` for money in, `<office>-PV-<year>-00001` for money out.
  Money in goes to sale invoices, money out to purchase invoices. Cash uses a cash account; bank
  transfer and cheque a bank account; mobile money a mobile money account. The payment's
  currency is its account's.
- Allocation: oldest open invoices of the party in the payment's currency first, never above
  the invoice total (or, for unfixed, its limit); the user can add or remove allocations.
  Another currency needs a typed rate or same-day rates of both currencies.
- Paid amount and payment status follow approved allocations. An unfixed invoice stays partly
  paid until fully fixed. Cancelling a waiting payment is immediate; an approved one needs
  Finance. Cancelling an invoice frees its payment allocations as an advance.
- (Decided 2026-12-12, B4.1.) Refunds: money back on an overpaid invoice of the other kind (a
  supplier repaying a negative relicat on a purchase, or money returned to a customer on a sale)
  is allocated to that invoice, never above the overpaid part. Paid amount = payments minus
  refunds. Auto-allocation fills open invoices first, then overpaid ones, oldest first.
- Agent payments are not allocated to invoices.
- (Decided 2026-12-12, B4.2.) A new payment fills the party's invoices automatically, oldest first
  (the invoice it was opened from goes first); the user may change each line. What is not
  allocated stays an advance. "Add payment" on an invoice proposes its remaining amount; on an
  overpaid invoice it proposes the refund the other way. Every payment prints a receipt (money in)
  or voucher (money out) with the invoices it covers and three signatures.
- (Decided 2026-12-09; A8.3 built.) Metal payments settle unfixed invoices only, in fine grams,
  for the same party and metal (out → purchases, in → sales); left-over grams are a metal
  advance. Allocated oldest first unless allocations are sent; a waiting metal payment already
  holds its grams on the invoice.
- Metal out: chosen company stock of the office and metal (bought, not held for others); its
  fine weight is the payment; on approval it leaves as `used_as_payment`. Metal in: weight and
  purity typed; a company stock record is made at once (no cost), counting when approved.
- Same approval as money payments. Rejected: the stock never moves (received metal is marked
  returned). An approved one cancelled (Finance): the stock goes back with its own movement;
  received metal that was already used cannot be given back.
- Settled grams reduce the invoice's open grams; fixing + settled covering all grams → fully
  fixed and final. The settled grams keep the invoice's premium in money. In the ledger a metal
  payment posts fine grams (out = debit, in = credit).
- (Decided 2026-12-09; A8.4 built.) Returns to supplier/customer: a received piece not on an
  invoice, or stock held for its owner (any time). Company stock and kept samples are not
  returned. A `return_out` movement; stock and piece become `returned`. The Inventory Manager
  (or Admin) returns at once; an Assistant's return waits for the Manager (area STOCK).
- The reception becomes `returned` when all its pieces are returned; otherwise it follows the
  other pieces (all invoiced → `invoiced`; else received/in_lab/tested, ignoring returned ones).
- (Decided 2026-12-09; A7 built.) Ledger sides: debit = the party/agent owes the company; credit =
  the company owes them; the same for metal in grams. Balance = debits - credits.
- Fixed invoice: its total, credit on a purchase and debit on a sale. Unfixed invoice: the fine
  grams as metal at invoice, plus in money the premium, fees, discount and other charges. Each
  counting fixing turns grams into money (buy: metal debit, money credit). Fully fixed: metal
  nets to 0 and money equals the invoice total. Waiting, rejected or cancelled documents post
  nothing; a cancelled invoice's rows are removed.
- Approved payments: money out is a debit, money in a credit. The allocated part posts in the
  invoice's currency at the allocation's rate; the advance in the payment's currency.
- Agent commission is credited to the agent when the invoice is final (confirms working
  assumption 1).
- (Decided 2026-12-12, B20.) Stock count screens: a tagged piece is found by scanning its tag or
  ticking it by hand, at its recorded weight unless the counter types a weighed weight (a different
  weight becomes a weight correction on approval). Counters see the expected pieces and grams while
  counting (not a blind count). Submitting needs every lot weighed; pieces not ticked are missing.
  A printed count sheet lists every piece and lot with blank boxes for counting by hand.
- (Decided 2026-12-12, B19.) Adding jewellery stock by hand is opening stock (what is already in
  the shop), with no supplier; pieces bought from a supplier come in through Purchases. One batch
  shares office, category, karat, purity and (tagged pieces) making charge; tagged pieces get the
  next tag automatically unless one is typed; weight rows are added to the office's lot of that
  category and karat. Tags print on A4 sheets (dumbbell 70×12, 65×10 or 80×15 mm, two columns) with
  a Code 128 barcode of the tag number, karat • net g, design no and the price on the chosen price
  date (the office's rate sheet in force that day, plus the making charge); no rate, no price.
- (Decided 2026-12-12, B18.) A jewellery stock record can carry pictures (JPG/PNG); the first
  one is its photo on the stock screens. Anyone who sees the record sees them; stock managers add
  or remove them while it is in stock. The stock screen shows a tagged piece's "today's price" as a
  sale would start it: net g × the office's sell rate for its karat, plus the making charge (the
  piece's own, else its category's when in the same currency); no rate for the karat → no price.
  Cost is shown to whoever may see the stock (as on bullion stock).
- (Decided 2026-12-12, B17.) The Gold Settlement Ledger is brought into the ERP from its backup
  file, by an Admin only, into one office chosen at import (ledger locations and WhatsApp groups
  are kept as notes). A preview first shows what is new, what lists will be created and every
  problem record by record; the import then saves everything or nothing, and is refused while any
  problem remains. Every imported record gets a new ERP number and keeps its ledger number as
  "Ledger ref" (shown and searchable); a record whose ledger ref is already in the ERP is skipped,
  so a newer backup adds only what is new. Suppliers, labs and delivery parties are matched by
  name or created; a supplier with purity-report invoices becomes "both". Receptions and bars (the
  agreed carat of a paid invoice becomes the bar's declared carat), lab lots and retests (sent,
  with their results; the first report counts unless the ledger chose a retest), results entered
  without a lot, paid invoices as fixed-price purchases at the ledger base (engagement kept;
  report sent on its ledger date; settled on the lab results when every bar has one), their
  payments (provisional and relicat paid = out, relicat received = in; into the cash, bank or
  mobile-money account chosen at import; Gold/Other methods go to cash with a note), purity-only
  invoices as purity reports with the buyer weights and sent date, and deliveries. Pictures and
  certificate files are not in the backup and are not imported.
- (Decided 2026-12-12, B16.) Deliveries `<OFFICE>-DL-<year>-00001` ship company stock pieces of one
  office and metal, "delivered by" a carrier and "delivered to" a recipient chosen from the Setup
  list of delivery parties (kept by stock managers). The pieces become `delivered`: out of the
  office and no longer "in stock" (ledger: in stock = received and not delivered), still company
  stock until a sale invoice takes them; they cannot be transferred, refined, tested or delivered
  again. Cancelling a delivery (with a reason) puts the pieces back in stock and is refused while
  any piece is sold; cancelling such a sale first gives the piece back as delivered. The delivery
  note (bon de livraison) prints in French. No approval step.
- (Decided 2026-12-12, B15.) Purity reports (the ledger's "purity report only" invoices) are their
  own document `<OFFICE>-PR-<year>-00001` with no money, ledger rows or payments. They go to a
  customer (or a party that is both) and take bars of one office and metal from any supplier's
  receptions; a bar is on at most one open purity report (and may also be on a purchase). Purity
  = the lab report that counts (ppt ÷ 1000, cut to 3 decimals); pure weight = the buyer's total
  weight (before sampling) × purity; ounces = grams ÷ the ounce (the weight type marked as the ounce, else 31.1034768). While a bar lacks its lab result or
  buyer weight, the report's agreed purity (else the bar's declared purity) gives provisional
  values. "Report sent" needs every buyer weight and lab result and can be undone; a sent report
  cannot be edited or cancelled. The print is in French; the bars' certificate pages print as one
  PDF after it. Lab staff (reception permissions) manage them.
- (Decided 2026-12-12, B14.) Bars can be pasted from the scale printout or Excel (weight, carat
  if known; a missing carat is the agreed carat). Lab results can be imported for a whole sent lot,
  matched by bar ref or in lot order, with one method and certificate file for all rows. The import
  is all or nothing: one bad row stops it, and nothing is saved.
- (Decided 2026-12-12, B13.) Bullion profit and losses, per currency (never converted):
  trading profit = final sales' metal value minus the cost of the stock pieces sold (sales still
  provisional, or with a piece of unknown cost, are shown as "not yet valued", not guessed); plus
  fees charged, approved swap charges, minus agent commission (in the invoice's currency, as the
  ledger posts it, 2026-12-19), refinery fee invoices and the
  value of refining weight loss (loss fine g × the inputs' cost per fine g). Compared with the
  period of the same length before. Finance Manager and Admin only.
- Daily closing (one office, one day; Accounts, Finance, Admin): each account's opening, in, out
  and closing; the day's invoices; metal moved; stock now; approvals still waiting.
- The audit log is seen by Finance Manager and Admin only, newest first, with what changed.
- (Decided 2026-12-12, B12.) Reports have their own menu item and a report centre. Each user sees
  only the reports of the areas they may view (invoices, stock, accounts). Every report can be
  downloaded for Excel (CSV) and printed with the filters used. Party balances stay in the Party
  ledger. Profit and losses, daily closing and the audit log are a later piece.
- (Decided 2026-12-12, B11.) A refining job is started from the Refining page or by ticking
  company stock of one office and one metal in Inventory. The bars that come out are entered as
  rows on the job page and the job is completed there; output fine may not exceed input fine.
  An open job can be cancelled with a reason. The refinery's fee-only invoice is linked on the job
  page by Accounts or the process manager.
- (Decided 2026-12-12, B10.) Transfers are made per piece; pieces sent together share one
  delivery note signed by sender, carrier and receiver. A transfer is started from the Transfers
  page or by ticking pieces of one office in Inventory. Only the receiving office's Inventory
  Manager (or Admin) confirms arrival, entering the reweighed weight; only the sending office
  stops a transfer that has not arrived.
- (Decided 2026-12-12, B9.) The inventory page shows totals per office and metal, then the
  pieces; each piece opens its page with its movements. Adjustments (correct weights or write
  off) are made from the piece page with a reason. Held pieces are returned to their owners by
  ticking them in the list (one reason for all) or from the piece page. The list exports to CSV.
- (Decided 2026-12-12, B8.) The party ledger page lists every party's (or agent's) balance and
  opens its statement, each entry linked to its document; statements print for the party to sign
  and balances export to CSV. Opening balances are entered there.
- Opening balances (money and/or metal per party or agent) by Accounts wait for Finance; Finance
  and Admin's count at once. Only Finance or Admin removes one.
- A metal payment records the weight on the allocation and moves stock.
- Supplier metal reaches the ledger at **invoice**, not at reception.
- Ledger rows are overwritten when the source changes. Opening balances are ledger rows.

### Swap (daily charge on unfixed metal)
- Daily charge = unfixed fine grams x AM or PM rate per gram x swap % / 100 / 360.
- **Long** = net purchased unfixed metal: uses `long_pct` and the buy rate.
  **Short** = net sold: uses `short_pct` and the sell rate.
- A positive % means the party pays the company; a negative % means the company pays the party.
- If a day has no rate, use the latest rate of the same session.
- Percent: the party's setting if filled, otherwise `bullion_swap_rate`. It is copied to the
  invoice, where percent, basis, free days and session can be changed.
- **Invoice basis:** one charge per unfixed invoice per day, at the office rate, after the free
  days. Approved charges total into `swap_amount` (positive = party owes), which reduces a
  purchase's limit and net payable and increases a sale's.
- **Net position basis:** one charge per party and metal per day on the balance across all offices
  (invoices, metal payments, unallocated fixings), leaving out invoice-basis invoices. Uses the
  company rate in the setting's currency. Free days count from when the position opens or changes
  side. It is not split over invoices: show one account-level limit warning.
- Calculated automatically; posted to the ledger only after Finance approval.
- (Changed 2026-12-09, A9.2.) Past days are never re-charged or adjusted: a lab weight change or
  a back-dated fixing affects only days from now on. No `adjustment` charges are made.
- (Decided 2026-12-09; A9.1 built.) The daily job runs at midnight (APP_TIMEZONE, pg-boss) for
  the day just ended, and catches up missed days (up to 400). Admin can run it by hand. A missed day is charged on the grams that were open at the end of that day (grams fixed or settled in metal after it count as open), not on today's open grams.
- Calendar days, weekends included. Invoice basis: charged from the invoice day + free days;
  a day already charged (even if rejected) is not charged again. Charged on the open grams
  (fine - fixed - settled in metal) at the invoice's session rate (office rate; company rate when
  the invoice is in another currency); no rate at all → that day waits for the next run.
- New unfixed invoice: typed swap terms, else the party's active setting, else the default rate
  (office first, then company); basis invoice, 0 free days, PM if nothing set. No % → no swap.
  Terms can be changed on the invoice; fixed invoices take none.
- Default swap rates: Admin only. Party settings: Accounts, Finance, Admin (a change replaces the
  active one).
- Every charge waits for Finance. Approved: posts to the ledger (`swap`) and adds to the
  invoice's swap amount (payment limit follows). Cancelling an invoice cancels its charges.
- The same job revalues every open unfixed invoice at the office's latest rate, keeping its
  margin (invoices in another currency than the office keep their rate).
- (Decided 2026-12-09; A9.2 built.) Net position counts only the open grams of the party's
  net-position invoices in all offices (purchase long +, sale short -); metal advances and
  unallocated fixings do not count until allocated. Needs an active net-position party setting
  (its free days, session, % and currency; % empty → company default rate; currency empty →
  base currency). Free days restart when the position opens or changes side.
- A net-position charge is one per party, metal and day; in the ledger it is split over the
  offices by their open grams (one row per office; the last takes the rounding).
  GET /bullion/swap/positions shows the account-level position and swap so far.
- (Decided 2026-12-12, B6.) Finance approves or rejects swap charges in bulk on the Swap page,
  per party or all at once (a rejection needs one reason for the group); they also stay in the
  Approvals inbox. Party swap terms are edited on the Swap page and on the party's profile. The
  swap statement lists a party's approved charges for one metal and period, for the party to sign.

## 4. Jewellery

### Stock and pricing
- Selling price = net weight x karat rate + making charge. No tax.
- Each category is tracked by **tag** (one record per piece) or by **weight** (one running balance
  per office, category and karat, at average cost).
- Making charge (per gram or per piece) defaults from the category, then the item, and can be
  changed at billing. Store the default, billed value and difference for the sales person's report.
  Billing below the category minimum needs Sales Manager approval.
- Pieces are reserved from the invoice or order and leave stock on delivery.
- Transfers are confirmed and reweighed. Adjustments and stock counts need approval.
- (Decided 2026-12-10; A10.1 built.) Jewellery rates per karat: each row names its karat (e.g.
  18K / 75%) with sell (retail), wholesale, old gold buy and exchange rates per gram (at least
  one). Rows are never edited; the newest counts. Active sheet of an office = per metal and karat
  the newest office row, else the newest company row in the office's currency. Company rates:
  Admin; office rates: Admin or that office's Sales Manager. No approval. The karats offered are
  the ones on the active sheet.
- Categories: set up by the Inventory Manager and Admin, no approval. Unique code; tracking tagged
  or weight (fixed once the category has stock); a making charge (default and minimum) needs its
  type and currency, and the minimum is not above the default.
- (Decided 2026-12-10; A10.2 built.) Opening stock (before purchases, A11): entered by the
  Inventory Manager/Assistant (jewellery) and Admin; an Assistant's entry waits for the Inventory
  Manager and creates nothing until approved. Tagged: one piece per line; tag automatic
  `<OFFICE>-<CATEGORY>-00001` unless typed or scanned (unique). Weight: added to the office's one
  lot per category, metal and karat; its cost is added (average cost; one cost currency per lot).
- Transfers like bullion: an Assistant's wait for the Manager; then in transit; the receiving
  office (Manager or Assistant) confirms with the reweighed weight; a difference is an adjustment
  (an Assistant's waits for the Manager). A tagged piece moves whole. Part of a lot can be sent:
  it is split off with its share of cost by weight, and on arrival merged into the receiving lot
  (the part becomes `merged`) or becomes that office's lot. Stopped transfers go back to the lot.
- Adjustments like bullion (Assistant → Manager; Manager/Admin at once): correct or write off.
  A piece may change weights and karat; a lot changes weight (and piece count) only, kept as a
  difference; weight taken off a lot takes its share of the cost. Waiting movements lock the record.
- Inventory roles manage jewellery stock; Accounts, Finance, Sales and Sales Manager view it.
- (Decided 2026-12-10; A10.3 built.) Stock counts (`<OFFICE>-SC-<year>-00001`): one office,
  optionally some categories; opening lists the in-stock pieces and lots with expected quantity and
  weight, and locks them (no transfer, adjustment, entry into a counted lot, or second count) until
  approved or cancelled. Stock with a waiting movement cannot be counted.
- Tagged pieces are scanned (weight optional); a tag not on the count is refused with the reason;
  pieces not scanned are missing. Every lot must be weighed before submitting.
- Submitted counts wait for the Inventory Manager (the Manager's and Admin's apply at once). On
  approval each difference becomes an adjustment linked to its count line: missing pieces written
  off, weight and lot piece-count differences corrected (lot cost by average). Rejected → open
  again for a recount; cancelled → nothing changes.

### Purchases
- Settlement: money at a fixed price; metal plus making charge in money; or unfixed, fixed later.
  Unfixed purchases have fixing only, with no margin or swap.
- Metal debt is kept in fine grams and paid from jewellery stock only.
- Weights and purity are entered once. Stock and ledger update after approval.
- No wastage, other charges, discount or due date.
- (Decided 2026-12-10; A11.1 built.) Purchases `<OFFICE>-JP-<year>-00001`, entered as a draft by
  Accounts, Finance, Admin or the jewellery Inventory Manager; every purchase is approved by
  Finance (or Admin) before it changes stock or the ledger. A rejected draft is edited (PUT) or
  sent again; a draft is cancelled at once.
- Line: category, karat (name + %), weights; fine = net x purity. Making charge per gram of net or
  per piece; not sent → the category's (when in the purchase currency). Money: metal value =
  fine x rate per fine gram; line amount = metal value + making. Metal / unfixed: no rate; we owe
  the fine grams, plus the making charge in money (unfixed grams are fixed in A11.2).
- On approval: a tagged line (one piece) becomes a piece with an automatic tag; a weight line goes
  into the office lot. Stock cost = line amount (money) or the making charge (metal / unfixed);
  the supplier is kept on the stock.
- Ledger (posted now, as in bullion): money purchase → credit the total; metal / unfixed → credit
  the fine grams and the making charge.
- An approved purchase is cancelled with Finance approval (Finance/Admin at once) only while all
  its stock is untouched and it has no payments or fixings: pieces become `returned`, lot weight
  is taken off with the line's cost, and its ledger rows are removed.
- (Decided 2026-12-10; A11.2 built.) Jewellery fixings `<OFFICE>-JFX-<year>-00001` by Accounts,
  Finance and Admin, like bullion: Accounts' wait for Finance (pending → open); Finance/Admin's
  count at once. Amount = grams x rate (no premium). Edit while unallocated; cancel at once when
  unallocated, with Finance approval when allocated.
- A counting buy fixing goes to the supplier's oldest approved unfixed purchases (same metal and
  currency); a newly approved unfixed purchase takes open buy fixings; allocations can be added
  or removed by hand. Sell fixings stay open until unfixed wholesale invoices (A12).
- Purchase: fixed value = allocated grams x fixing rate; total = making + fixed value; fully fixed
  → `fixed`. Each change of fixed value is shared over the purchase lines by fine weight and added
  to (or taken off) their stock cost. Ledger: a buy fixing debits the grams and credits the money.

### Sales, delivery, returns
- Retail is a fixed price paid in money. Wholesale can also be metal plus making charge, or unfixed.
- A walk-in name and phone is enough for retail, old gold and repairs. Wholesale, credit and
  orders need a saved party.
- (Decided 2026-12-10; A12.1 built.) Retail invoices `<OFFICE>-JSI-<year>-00001` by Sales, the
  Sales Manager and Admin in their office; the user is the sales person. Sales see only their own
  sales. Saved as draft or final (final at save by default); a final invoice cannot go back to
  draft. Customer: a saved customer, or a walk-in name (and phone).
- Line price = net x the karat's retail rate (office sheet at invoice date; typed rate allowed)
  + making charge (the piece's, else the category's in the invoice currency; per gram of net or
  per piece). Stored per line: default, billed value and difference (making report per sales
  person). An optional header discount, never above the invoice. No tax.
- A tagged piece is reserved (`reserved`); a lot line takes grams (and optional pieces) from the
  office lot and reserves them on it. Stock leaves on delivery (A12.3).
- Making below the category minimum (same currency; a minimum in another currency cannot be compared) waits for the Sales Manager before
  delivery; the Sales Manager's and Admin's own are approved at once. The minimum is per gram or per piece: what is charged on the line is compared with what the minimum gives on that line (net grams, or pieces), so a piece with its own making type (per piece in a per-gram category) is checked too (decided 2026-12-21; before, it was skipped when the types differed).
- Editable (PUT, replacing lines; reservations follow) and cancellable before delivery; cancelling
  needs no payments. A final sale to a saved customer posts a ledger debit; walk-ins none.
- (Decided 2026-12-10; A12.2 built.) Wholesale needs a saved customer and is made by Sales, the
  Sales Manager, Admin, Accounts and Finance (Accounts and Finance: wholesale only). Money: net x
  the karat's wholesale rate + making. Metal / unfixed (one metal, no rate): the customer owes the
  fine grams and the making (less discount) in money; retail is always money.
- Unfixed sales: sell fixings go to the customer's oldest final unfixed invoices (same metal and
  currency), and a new final unfixed invoice takes open sell fixings; invoice total = making -
  discount + fixed value; fully fixed → `fixed`. An invoice with fixings cannot be edited or
  cancelled until they are removed. Ledger: a sell fixing credits the grams and debits the money.
- Agent commission on any sale: per gram of net (default: the agent's per-gram rate in the same
  currency) or per invoice (default: the agent's per-invoice amount). It posts to the agent's
  jewellery ledger when the invoice is final, delivered and (unfixed) fully fixed.
- Delivery needs full payment, or Sales Manager approval.
- (Decided 2026-12-10; A12.3 built.) Delivery is for the whole invoice, by Sales, the Sales Manager
  or Admin of its office. The invoice must be final and any low making charge approved. Fully
  settled (money: paid_amount ≥ total; metal also no grams left owed; unfixed also fully fixed) →
  delivered at once. Otherwise an early-delivery request goes to the Sales Manager (area SALES; the
  Manager's and Admin's go at once). On delivery tagged pieces become `sold`; lot grams, pieces
  and their share of cost (average) leave the lot; each line gets a `sale_out` movement; the
  agent commission posts. A delivered invoice is changed only by a sales return.
- (Decided 2026-12-10; A12.4 built.) Old gold is taken by Sales, the Sales Manager or Admin
  (receipt `<OFFICE>-JOG-<YEAR>-00001`). Each item: calculated = net x the sheet's old gold buy
  rate (buy) or exchange value (exchange), or a typed rate, less an optional deduction %; or an
  agreed amount. Buy: saved customer or walk-in; waits for the Sales Manager (the Manager's and
  Admin's apply at once) → `approved`. Exchange: against a final, undelivered money invoice of
  the same office, no more than it still owes; no approval → `completed`; adds to the invoice's
  `old_gold_amount`, which counts as paid for delivery. On apply the gold enters one OLD GOLD
  weight lot (category `OLDGOLD`, created on first use) per office, metal and karat at its value,
  with an `old_gold_in` movement; a saved customer is credited its value. Old gold lots cannot be
  sold. Cancel: pending at once; applied by the Sales Manager / Admin while unpaid, the invoice
  undelivered and the grams still in the lot (they leave with their value). An invoice with old
  gold cannot be cancelled until the old gold is. `order_metal`: see orders.
- (Decided 2026-12-10; A12.5 built.) Custom orders (`<OFFICE>-JOR-<YEAR>-00001`) are for a saved
  customer, taken, edited (while `ordered`), cancelled and billed by Sales, the Sales Manager and
  Admin. Inventory Manager, Accounts, Finance and Admin send them to a supplier (`sent`) and
  receive them through an approved jewellery purchase from that supplier (`received`): each order
  line takes one tagged piece of that purchase, held for the order (`reserved`). Rate `locked`:
  the retail sheet rate at order time (or typed) stays on the line; `delivery`: the sheet at
  billing. Making: typed, else the category's. Estimate = weight x rate + making.
- Order advances now: the customer's own metal as old gold `order_metal` (exchange value, no
  approval, `completed`; credited to the customer; fine grams in `customer_metal_fine_g`). Money
  advances come with payments (A13). Bill: a final retail invoice of the held pieces
  (`order_id`), the metal advances move to it as `old_gold_amount` (not more than its total) →
  order `ready`; delivery (A12.3) → `delivered`. An order invoice is not edited: cancel it (the
  order goes back to `received`, pieces held again, advances unlinked) and bill again. An order is
  cancelled before billing only, after its metal advances are cancelled; held pieces go back.
- Invoices can be edited at any time.
- Returns use a return document linked to the invoice, with approval; the piece goes back to stock.
- (Decided 2026-12-10; A12.6a built.) Sales returns (`<OFFICE>-JSR-<YEAR>-00001`) are for lines
  of a delivered money invoice, made by Sales, the Sales Manager or Admin of its office: a whole
  tagged piece, or grams (and pieces) of a lot line, never more than was sold less earlier live
  returns. Amount = what the line was really charged: its amount less its share of the invoice's discount (shared over the lines by amount, the last line takes the rounding), pro rata for grams (decided 2026-12-21, B34; before, the discount was ignored and the refund too high); refund = amount - typed deduction;
  refund_type `credit` (default) or `refund` (paid out with payments, A13). Waits for the Sales
  Manager (the Manager's and Admin's apply at once). On approval tagged pieces go back
  `in_stock`, lot grams go back to the office lot at its average cost per gram, each line gets a
  `sale_return` movement and a saved customer is credited the refund. Only pending returns can be
  cancelled (status `cancelled` added). The agent's commission on the returned goods goes back when the return is approved (decided 2026-12-21, B34): per gram = the returned net grams x the invoice's commission rate; a fixed amount per invoice goes back in full only when every line of the invoice has come back; never more than the invoice's commission less what already went back. It is kept on the return (`commission_reversed_amount`) and the agent's ledger gets the opposite entry, also for a walk-in sale. Returns approved before this are corrected by `npm run recost` (dry run first, then `--apply`), oldest first: their lines are re-priced at what was charged and the commission goes back (a fixed amount per invoice with the last return). A refund already paid for more than the corrected amount is left as it is and listed for review; its commission still goes back.

### Old gold, orders, repairs
- Old pieces can be resold, used to pay suppliers, or refined. They do not move to bullion.
- Value is calculated (weight, purity, deduction) or agreed. Cash purchases need Sales Manager
  approval.
- Custom orders are made by an outside supplier and received through a purchase. Advances can be
  money, old gold value or the customer's own metal. The rate is locked at order or taken at
  delivery, chosen per order.
- Repairs are done in-house or by an outside supplier.
- (Decided 2026-12-10; A12.6b built.) Repairs (`<OFFICE>-JRP-<YEAR>-00001`) are handled at every
  step by Sales, the Sales Manager and Admin of the office, for a saved customer or a walk-in. The
  piece is not company stock. received → in_progress (in-house) or sent (outside: supplier
  chosen) → ready → delivered; cancelled any time before delivery while unpaid. Ready: weight
  after, added metal g x the sheet's retail rate for the piece's karat (or typed) + repair
  charge = total; added metal is charged, not taken from a lot. Outside: the supplier's charge
  is required and noted only (posts with payments, A13). A saved customer owes the total from
  `ready` (ledger, office currency); walk-ins: no ledger. Delivery: paid, or the Sales Manager
  approves (theirs and Admin's at once).
- Agent commission is per gram or per invoice.

### Payments and ledger
- Methods: cash, bank transfer, cheque, mobile money, card, metal. Instalments are supported.
- Outgoing payments need Finance approval. Customer receipts count immediately.
- Jewellery has its own cash/bank accounts and party ledger.
- (Decided 2026-12-10; A13.1 built.) Jewellery accounts: like bullion plus a `card` type (code
  `<office>-CASH|BANK|MOMO|CARD-01`), made by Accounts, Finance and Admin; Sales can view them.
- Money in (`<office>-JRV-<year>-00001`) is taken by Sales, the Sales Manager, Accounts, Finance
  and Admin and counts at once. Method → account type: cash → cash, bank transfer / cheque →
  bank, mobile money → mobile money, card → card; the payment's currency is its account's.
- Allocations go to final invoices (owed = total - old gold - order advances - paid), orders not
  yet billed (advances, up to the estimate) and ready or delivered repairs; same customer and
  currency, never above what is owed. Without allocations a saved customer's receipt goes to the
  oldest open invoices, then repairs; the rest stays an advance. A walk-in's receipt must be fully
  allocated to named documents. Allocations can be added or removed later (not on walk-ins).
- An order's money advances count as paid on its invoice once billed. Cancelling an invoice,
  order or repair frees its allocations (the money stays on the payment as an advance).
- Cancelling a receipt: Finance and Admin at once, others ask Finance; its allocations stop
  counting. A saved customer's receipt credits their ledger.
- (Decided 2026-12-10; A13.2 built.) Money out (`<office>-JPV-<year>-00001`) is made by
  Accounts, Finance and Admin only; Accounts' wait for Finance (area money), Finance's and
  Admin's count at once. It pays approved purchases (owed = total - paid), approved old gold buys
  (total value) and approved sales returns kept as `refund` (completed when fully paid), oldest
  first unless named; or an agent (commission, never allocated); a walk-in must name what it
  pays. A waiting payment already holds its amounts. Rejected or cancelled while waiting: freed
  at once. Ledger: the payee is debited.
- Metal payments (`/jewellery/payments/metal`, saved party only) settle metal / unfixed documents
  in fine grams, same party and metal; left-over grams are a metal advance. Out (to a supplier's
  purchases): chosen office stock (a piece whole or lot grams, old gold included); fine = grams x
  its purity; waits like money out; the stock is held by a pending `payment_out` movement and
  leaves on approval (piece `used_as_payment`, lot grams with their share of cost). In (from a
  customer's wholesale invoices): weight and purity typed, counts at once, goes to the office's
  OLD GOLD lot (karat named by purity, no cost) with a `payment_in` movement. Settled grams
  update `metal_settled_weight_g`; unfixed documents become fully fixed when fixings + settled
  cover them. Ledger posts fine grams (out = debit, in = credit). An approved metal payment is
  not cancelled; a payment the other way corrects it.
- (Decided 2026-12-10; A13.3 built.) Instalment plans are for final invoices of saved customers,
  made, replaced or removed by the Sales Manager, Accounts, Finance and Admin. A plan splits what
  is still owed (total - old gold - paid): equal parts by count from a first due date, every week
  or month (whole units; the last part takes the rest), or typed parts that add up exactly.
  Payments stay on the invoice and are spread over the parts oldest due first (money paid before
  the plan is set aside); each part is due, partly_paid, paid or overdue (past due, not paid; also
  set by the daily job). A plan does not change delivery. Cancelling the invoice drops its plan.
- (Decided 2026-12-10; A13.4 built.) The jewellery ledger works like bullion's: a statement per
  party or agent with running balances per currency and per metal (positive: they owe us), a
  balances list, and opening balances (money and/or metal per party or agent and office;
  Accounts' wait for Finance, Finance's and Admin's count at once; only Finance or Admin removes
  one). Everyone sees only ledger rows of offices in their scope; Sales and the Sales Manager can
  read statements and balances but not enter openings.

### Dashboard and reports
- (Decided 2026-12-10; A14.1 built.) The dashboard shows today's figures (the business day of a
  chosen date, default today) for each module the user works in, only for the offices they see,
  per office and currency. Bullion: purchases and sales (count, amount, fine g; cancelled left
  out), approved money in and out, approved metal in and out (fine g). Jewellery: final sales
  (count, amount, net g), approved money and metal in and out, old gold taken (value) and
  approved returns (refund). Reports (A14.2 bullion, A14.3 jewellery) are JSON, or CSV with
  `?format=csv`.
- (Decided 2026-12-10; A14.2 built.) Bullion reports, limited to the offices the user sees:
  invoices register (period, type, party, office, status; cancelled left out unless asked; fine
  g, amount, paid, open, fixing and payment status; totals per type and currency) and unfixed
  positions (open grams per party and metal, bought vs sold, net) need invoice view; stock
  (company and held-for-others stock in stock, in transit or in process, per office, metal,
  owner and status: items, gross, fine, cost) needs stock view, so Inventory sees it; the cash
  book (one account's approved payments with opening, running balance and closing) needs
  accounts view.
- (Decided 2026-12-10; A14.3 built.) Jewellery reports, limited to the offices the user sees
  (Sales: their own sales): sales register (final invoices by period, office, salesperson,
  customer, sale type, delivery: net g, making, discount, amount, old gold, paid, open; totals per
  currency; sale view); stock valuation (in stock, reserved, in transit per office, category,
  metal, karat and status: pieces, net g, fine g, cost; old gold apart; stock view); receivables
  (open invoices and ready repairs per customer and currency, aged 0-30 / 31-60 / 61-90 / 90+
  days at a chosen date, plus overdue instalments; payment view); cash book (one jewellery
  account; accounts view). What is still owed on a jewellery invoice (the sales register's "open",
  receivables, an instalment plan, and the room left for a payment) is its total less the old gold,
  less what approved sales returns gave back (their refunds, as the customer's ledger shows), less
  the payments (decided 2026-12-21; before, returns were ignored and a customer who had returned
  goods still showed as owing them).
- (Decided 2026-12-10; B1.2 built.) Sign-in screen: centred card with logo, username, password
  (show/hide), "Forgot password? Ask your admin", English/French switch. No remember-me, theme
  switch or office choice. English is the default; the user's language choice is remembered in
  that browser. When an account must change its password, nothing else opens until it does (same
  rules as the server: 8-72 characters, a letter and a number, different from the current one).
- (Decided 2026-12-10; B1.3 built.) Menus show only what the user's role may open, per module;
  a screen or module they cannot open sends them to their dashboard. The Bullion | Jewellery
  switch appears only for users with both modules and keeps the same screen when the other
  module has it. The office picker is for users who see all offices ("All offices" or one
  office; remembered in the browser); everyone else works in their own office. The bell and the
  sidebar count show approvals waiting for the user. Search is left out for now.
- (Decided 2026-12-10; B1.4 built.) Dashboards show, for the module and office chosen, only the
  blocks the user's role may see: today's rates (bullion buy/sell per metal with a warning when an
  AM or PM rate is missing; jewellery sell and old-gold buy per karat), unfixed position (net open
  grams, long or short), payments due (bullion: to receive and to pay; jewellery: what customers
  owe), cash & bank balance, approvals waiting (count and the first five, each opening the
  approval), stock by office (bullion fine g of company stock; jewellery pieces and net g, old gold
  and stock in transit left out), jewellery orders and repairs due by tomorrow or late, and
  today's sales. Money is shown per currency, never converted. Approve/Reject is done on the
  Approvals screen.
- (Decided 2026-12-10; B1.5 built.) Approvals screen, per module (shared requests such as users
  and suppliers appear in both): Waiting (what the user may decide), History (decided requests
  they decided or asked for) and My requests. Each request shows its document number, party,
  amount or weight as they are on the record now. Rejecting or sending back needs a reason the
  requester sees. Several waiting requests can be approved together; each is decided on its own,
  so one failure does not stop the others. A requester can cancel their request while it is
  waiting or sent back; resubmitting is done from the document's own screen.
- (Decided 2026-12-10; B1.6 approved 2026-12-11.) Users, offices and departments screens. A new user gets a
  generated temporary password (it can be edited before saving); it is shown once, to copy and
  hand over, and the user must change it at first sign-in. Reset password works the same way. A
  role is given per module; a role allowed in both modules may be ticked for both (stored as
  "all"); Sales and Sales manager are jewellery-only. Users are deactivated, not deleted. A
  department's office is chosen once and cannot change. Users without setup.manage can open
  offices and departments read-only.
- (Decided 2026-12-11; B1.7 approved 2026-12-11.) Currencies and exchange rates on one screen. Common
  currencies can be picked from a short list; any other 3-letter code can be typed. The first
  currency added becomes the base; another can be made base only before any exchange rate or
  document exists, after a confirmation. Rates are typed as "1 unit = X base" with up to 8
  decimals and an effective date and time. A rate can be corrected or deleted until a document
  uses it; after that a new rate is added instead.
  (Added 2026-12-11, approved.) A currency that has never been used can be deleted, after a
  confirmation. Once anything uses it (an office, any exchange rate on record including past
  ones, a metal rate or a document) it can only be made inactive. The base currency can be
  neither deleted nor made inactive.
- (Decided 2026-12-11; B1.8 approved 2026-12-11.) Metal rates screens. Bullion: rates are entered per session
  (AM or PM, defaulting to the current half of the day), effective when saved, for the company (any
  active currency) or an office (its own currency). Buy and sell are both needed for each metal
  saved. The screen shows the last rate for the same metal, scope and currency and the change as
  you type. Jewellery: the sheet lists the usual karats (24K, 22K, 21K, 18K; silver 999 and 925)
  and any other karat already used or added with "Add purity". Saving adds a new row only for the
  karats changed, carrying over that karat's other rates. Rates are never edited in either module.
- (Decided 2026-12-11; B1.9 approved 2026-12-11.) Suppliers & customers screen. "Suppliers" and "Customers"
  filters both include parties that are both. Sales roles see, add and edit customers only. A
  name or phone already on file is shown as a warning while typing; it never blocks saving. A new
  party that needs approval shows "Pending approval" until decided; a rejected one stays inactive
  and must be added again. Balances in the list and on the profile come from the current
  module's ledger, money per currency (never converted), positive when they owe us.

### Shipping charge per gram (decided 2026-12-21, piece B33)
- Each office has a default shipping rate per gram, and a bullion supplier/customer can have its own rate for an office, which wins over the office default. The rate is in the office's own currency (CFA for BKO); the currency is never typed.
- On a bullion invoice (purchase or sale) the screen suggests the charge = the invoice's gross grams x the rate, rounded to the currency's decimals. It is only a suggestion: nothing is added to the invoice unless the user adds it as a fee. On the invoice form the suggestion shows under the fees (the amount, the gross grams x the rate, and whether it is the supplier/customer's own rate or the office default) with an "Add as a fee" button that adds a fee line called Shipping; it is hidden once a Shipping fee is there, and when the invoice is in another currency than the office's it only says so. The fee follows the fee rules (taken off a purchase, added to a sale).
- Kept by Accounts, Finance Manager and Admin without approval (same rights as party exchange rates); a rate can be switched off; every change is in the audit log.

### Weight types and metal rates (decided 2026-12-17, pieces B21 and B22)
- Weight types (Setup, bullion menu) are a list of names with a weight in grams only, kept by the Inventory Manager and Admin without approval.
- A bullion metal rate is typed for a weight type (or for 1 gram). The rate per gram is the typed rate divided by the grams of that weight type. The grams are copied onto the rate, so changing a weight type later never changes a saved rate.
- A bullion invoice keeps the weight type its rate was typed for, like a price fixing (B32): the base of a fixed invoice, or the provisional rate of an unfixed one. The weight type, its grams and the typed rate are copied onto the invoice (a later change to the weight type changes nothing); the typed rate divided by the grams must be the rate per gram on the invoice's lines (or its provisional rate), else the invoice is refused (`RATE_MISMATCH`). Typing a gram rate, or a new provisional rate (a revaluation, the daily rate), takes the weight type away. Totals use only the rates per gram.
- Only while no weight type exists, the old units (ounce, tola, kg) are still offered. Rates saved before this keep working by their unit.

### Exchange rates assigned to a party (decided 2026-12-17, piece B23)
- A bullion supplier/customer can have its own exchange rate for a currency (1 unit = X of the base currency) from a date. The newest rate that has started stays in force until a newer one is added. Several currencies and a history are allowed.
- Where a party has no rate for a currency, the company rate (the newest rate entered the same business day) is used, as before. The base currency is always 1.
- Used when a bullion payment in one currency is allocated to an invoice in another: the party rate first, then the company rate; a rate typed on the payment still wins. A saved allocation keeps the rate it was worked out with.
- Bullion only: jewellery does not read these rates. Accounts, Finance Manager and Admin keep them, no approval.

### Create a reception from an image (decided 2026-12-17, piece B24)
- On a new bullion reception, the user can add photos, screenshots or PDFs of what the supplier or customer gave (invoice, weigh slip, handwritten note, screen of the old program). Claude reads them and fills the form; the user checks every value and saves as usual. Nothing is saved by the reading itself. Same roles as creating a reception.
- Read: date, supplier/customer (best matches in our list, by name or phone), agreed carat, and each bar (weight, carat, density, water weight). Prices, bases and amounts on the paper are not reception data and are only shown as notes. The paper number is added to the remarks and the images are attached to the saved reception.
- "Eaux" on the papers is the weight lost in water, so the weight in water stored is the dry weight less the eaux; density = weight / eaux.
- The reading is checked against the paper itself: pure weight = weight x carat / 24, density = weight / eaux, and the printed totals and bar count. A figure that does not agree is flagged so the user looks at it.

## 5. Roles and approvals

| Role | Sees | Creates and edits | Approves |
|---|---|---|---|
| Admin | All | Everything. Only Admin changes users, roles, offices, departments, currencies, exchange, metal and swap rates | Anything |
| Accounts | All offices | Invoices, jewellery purchases, payments, fixings, cash/bank accounts, opening balances, suppliers/customers, agents | - |
| Finance Manager | All offices | Same as Accounts | Money records |
| Inventory Manager | Own office, with values | Reception, lab, transfers, adjustments, counts, refining, suppliers/customers, jewellery stock setup | Stock records |
| Inventory Assistant | Own office, with values | Bullion: reception and lab. Jewellery: tag and enter stock, counts, transfers | - |
| Sales (jewellery only) | Own office, own sales | Sales, orders, repairs, old gold, customers | - |
| Sales Manager (jewellery) | Department sales | Same as Sales | Sales records, low making charge, early delivery, old gold cash, returns |

### How approval works
- (Decided 2026-12-23, context merge point 4; not built yet.) **Manager PIN:** when an action needs
  approval, the screen also offers "Manager present? Enter PIN". The right approver (the role the
  request would go to, or Admin) types their own PIN and it is approved at once, recorded as their
  approval (approval history and audit log) as if they had clicked Approve. Without a PIN the
  request waits in the Approvals screen as today. Each manager sets their own PIN; wrong attempts
  are limited as for sign-in.
- Needed for money, stock, sales counter and master records.
- A manager's records need no approval inside their own area. Others go to the line manager:
  Accounts to Finance, Inventory Assistant to Inventory Manager, Sales to Sales Manager. New
  suppliers/customers go to the creator's line manager. Admin can approve anything.
- A waiting record is saved but has no effect on stock or accounts until approved. A jewellery
  piece on a waiting sale is still reserved.
- Money received by Sales counts at once; the sale waits for approval before delivery.
- Editing a paid invoice is applied only after approval.
- Each request is an `approval_request` row. The approver can approve, send back (`returned`, the
  creator edits and resubmits) or reject (a reason is required). Every decision is written to
  `audit_log`.
- **A decision can be taken back** (decided 2026-12-21; the owner wants every kind of approval re-openable, built in pieces): a decided request can be re-opened (`POST /approvals/:id/reopen`, a reason is required): it waits again (`pending`) and can be decided anew. Whoever could decide that request, and Admin, may do it (never the requester). The earlier decision (who, when, why) stays in the history: re-opening writes a `reopen` row to `audit_log` with the reason and the previous decision, and nothing is overwritten. A kind says how in its approval handler: `reopen` undoes a rejection, `reopenApproved` undoes an approval together with its effects, `canReopen` refuses a record whose state no longer allows it (for example a payment cancelled since, or stock already used). A decision whose effects later work depends on is refused, with the screen not offering the button, rather than breaking the books. **Re-openable so far, rejected and approved:** bullion money payments (an approved one stops counting in the invoices' paid amounts, the party ledger and the cash book), bullion and jewellery price fixings (an approved one releases its allocations and waits; an approved cancellation is undone by opening the fixing again), swap charges, suppliers/customers, exchange rates, opening balances (an approved one is removed again; one approved before 2026-12-21 has no link to its row and cannot be taken back), and, from piece B, **jewellery sales returns** (an approved one puts the pieces and grams back as sold and waits; refused once the refund has payments or the piece was sold or moved again), **old gold receipts** (the grams leave the lot again, with their value; refused when paid, its exchange invoice is delivered, or the grams were used), **jewellery purchases** (an approved one goes back to a draft: its fixings are released, its stock goes back to the supplier and the ledger entry is removed; refused with payments or when the stock was sold, moved or counted; an approved cancellation is undone by approving the purchase again, with new stock records), **repairs** (an approved early delivery: the repair is ready again) and **jewellery sales** (an approved early delivery brings the pieces and grams back, reserved for the invoice, and it waits for delivery again, refused after a return or when its stock was used; an approved low making charge goes back to waiting, only before delivery). **Bullion stock** (piece C, first part), rejected and approved: a **transfer** (an approved one that has not arrived goes back to waiting and the stock is in the office again; refused once received), an **adjustment** (a correction puts the weights and fine weight back; a write-off puts the stock back; refused when the stock was changed again) and a **return to a supplier/customer** (the piece comes back to the office and its received piece and reception are reopened). Also re-openable when rejected: the kinds whose rejection changed nothing (bullion invoices, opening stock); a send-back of any kind. **Still refused (to build, in this order):** jewellery stock transfers, adjustments and opening stock, jewellery counts, bullion receptions (rejected and approved); then bullion invoice edits and cancellations, jewellery payments and metal payments. A record cannot be re-opened while another open request exists for it. On the Approvals screen, the request's side panel shows a "Re-open" button (when the user could decide it and it can be re-opened) that asks for the reason; the request then shows both decisions in its history ("Rejected", then "Re-opened" with the reason) and can be approved, sent back or rejected again.

| Action | Module | Approver |
|---|---|---|
| All payments | Bullion | Finance |
| Price fixing | Both | Finance |
| Swap charge (always) | Bullion | Finance |
| Payment outside the margin limit | Bullion | Finance |
| Outgoing payments | Jewellery | Finance |
| Making charge below the minimum | Jewellery | Sales Manager |
| Delivery before full payment | Jewellery | Sales Manager |
| Cash purchase of old gold | Jewellery | Sales Manager |
| Stock adjustment | Both | Inventory Manager |
| Stock count | Jewellery | Inventory Manager |
| Purchase | Jewellery | Finance |
| Sales return | Jewellery | Sales Manager |

## 6. Working assumptions
These were part of the approved design but were proposed rather than stated by the business.
Confirm them before building the related feature.

1. Agent commission reaches the agent's account when the invoice is Final (both modules).
2. Bullion refining shares input cost over the gold and silver outputs by market value; the fee is
   an expense. Other melting shares cost by fine weight.
3. Bullion stock cost comes from the purchase invoice or fixing. Unfixed metal and metal held for
   others have no cost.
4. Jewellery uses one metal per purchase and per wholesale metal or unfixed invoice.
5. Jewellery ledger rows are overwritten as in bullion; walk-ins have no ledger entry.
6. A custom order is billed and delivered through a sales invoice, and its advances move there.
7. A customer's metal for an order is held in stock and credited to their account in grams.
8. After delivery, a jewellery piece changes stock only through a return.
9. The jewellery refinery fee is recorded on the process and paid by a payment.

## 7. Open points
- Review which fields are required. `schema.sql` marks only the clearly mandatory ones `NOT NULL`.

## 8. What the database enforces
`schema.sql` enforces links between tables, allowed values, unique codes and document numbers, one
active role per user and module, one base currency, the "exactly one link" rules, a customer on
sales, old gold and repairs, a saved party on wholesale sales, matching user location and
department, and one live daily swap charge per day.

The application must enforce everything else, including calculations, approvals, role location and
department requirements, stock movements, ledger posting and updating `updated_at`.

## Appendix: allowed values
Store these exact values. `payment_status` in `jewellery_purchase`, `jewellery_invoice`,
`jewellery_old_gold` and `jewellery_repair`, and `jewellery_invoice.fixing_status`, were not listed
in the design; `schema.sql` reuses the `bullion_invoice` values.

| Table | Field | Values |
|---|---|---|
| `user_role` | `module` | bullion, jewellery, all |
| `approval_request` | `module` | bullion, jewellery, shared |
| `approval_request` | `action` | create, update, cancel, other |
| `approval_request` | `status` | pending, approved, returned, rejected, cancelled |
| `party` | `party_type` | supplier, customer, both |
| `party` | `entity_type` | individual, company |
| `party` | `approval_status` | pending, approved, rejected |
| `bullion_metal_rate` | `metal` | gold, silver |
| `bullion_metal_rate` | `rate_unit` | gram, ounce, tola, kg |
| `bullion_metal_rate` | `rate_session` | am, pm |
| `bullion_reception` | `metal` | gold, silver |
| `bullion_reception` | `entry_type` | purchase, inventory_only |
| `bullion_reception` | `status` | received, in_lab, tested, invoiced, closed, cancelled, returned |
| `bullion_reception_item` | `item_type` | bar, scrap |
| `bullion_reception_item` | `sample_disposition` | returned, kept, consumed |
| `bullion_reception_item` | `status` | received, in_lab, tested, invoiced, in_stock, returned |
| `bullion_lab_report` | `test_method` | fire_assay, xrf, density |
| `bullion_invoice` | `metal` | gold, silver |
| `bullion_invoice` | `invoice_type` | purchase, sale |
| `bullion_invoice` | `pricing_type` | fixed, unfixed |
| `bullion_invoice` | `fixing_status` | unfixed, partly_fixed, fixed |
| `bullion_invoice` | `swap_basis` | invoice, net_position |
| `bullion_invoice` | `swap_rate_session` | am, pm |
| `bullion_invoice` | `status` | provisional, final, cancelled |
| `bullion_invoice` | `payment_status` | unpaid, partly_paid, paid, overpaid |
| `bullion_invoice_item` | `line_type` | gold, silver, service |
| `bullion_invoice_item` | `value_source` | declared, office, lab, manual |
| `bullion_fixing` | `metal` | gold, silver |
| `bullion_fixing` | `fixing_type` | buy, sell |
| `bullion_fixing` | `status` | pending, open, partly_allocated, allocated, rejected, cancelled |
| `bullion_payment` | `direction` | in, out |
| `bullion_payment` | `method` | cash, bank_transfer, cheque, mobile_money, metal |
| `bullion_payment` | `metal` | gold, silver |
| `bullion_payment` | `status` | pending, approved, rejected, cancelled |
| `bullion_account` | `account_type` | cash, bank, mobile_money |
| `bullion_party_ledger` | `source_type` | opening, invoice, fixing, payment, swap, adjustment |
| `bullion_party_ledger` | `metal` | gold, silver |
| `bullion_swap_rate` | `metal` | gold, silver |
| `bullion_party_swap_setting` | `metal` | gold, silver |
| `bullion_party_swap_setting` | `swap_basis` | invoice, net_position |
| `bullion_party_swap_setting` | `rate_session` | am, pm |
| `bullion_swap_charge` | `metal` | gold, silver |
| `bullion_swap_charge` | `charge_type` | daily, adjustment |
| `bullion_swap_charge` | `position` | long, short |
| `bullion_swap_charge` | `status` | pending, approved, rejected, cancelled |
| `bullion_inventory` | `metal` | gold, silver |
| `bullion_inventory` | `item_type` | bar, scrap, sample |
| `bullion_inventory` | `status` | in_stock, in_transit, in_process, delivered, sold, returned, melted, written_off, used_as_payment |
| `bullion_inventory_movement` | `movement_type` | opening, in, transfer, adjust, process_in, process_out, sale_out, sale_return, payment_in, payment_out, return_out, delivery_out, delivery_return |
| `bullion_inventory_movement` | `status` | pending, completed, rejected |
| `bullion_process` | `process_type` | melting, refining, silver_separation |
| `bullion_process` | `status` | open, completed, cancelled |
| `jewellery_metal_rate` | `metal` | gold, silver |
| `jewellery_category` | `tracking_type` | tagged, weight |
| `jewellery_category` | `making_charge_type` | per_gram, per_piece |
| `jewellery_stock` | `metal` | gold, silver |
| `jewellery_stock` | `status` | in_stock, reserved, in_transit, in_process, sold, used_as_payment, melted, returned, written_off, merged |
| `jewellery_stock_movement` | `movement_type` | opening, purchase_in, sale_out, sale_return, old_gold_in, transfer, adjust, payment_in, payment_out, process_in, process_out, repair_out, return_out |
| `jewellery_stock_movement` | `status` | pending, completed, rejected |
| `jewellery_stock_count` | `status` | open, submitted, approved, cancelled |
| `jewellery_purchase` | `metal` | gold, silver |
| `jewellery_purchase` | `settlement_type` | money, metal, unfixed |
| `jewellery_purchase` | `fixing_status` | unfixed, partly_fixed, fixed |
| `jewellery_purchase` | `status` | draft, approved, cancelled |
| `jewellery_fixing` | `metal` | gold, silver |
| `jewellery_fixing` | `fixing_type` | buy, sell |
| `jewellery_fixing` | `status` | pending, open, partly_allocated, allocated, rejected, cancelled |
| `jewellery_invoice` | `sale_type` | retail, wholesale |
| `jewellery_invoice` | `metal` | gold, silver |
| `jewellery_invoice` | `settlement_type` | money, metal, unfixed |
| `jewellery_invoice` | `commission_type` | per_gram, per_invoice |
| `jewellery_invoice` | `delivery_status` | pending, delivered |
| `jewellery_invoice` | `status` | draft, final, cancelled |
| `jewellery_invoice_item` | `metal` | gold, silver |
| `jewellery_installment` | `status` | due, partly_paid, paid, overdue |
| `jewellery_sale_return` | `refund_type` | refund, credit |
| `jewellery_sale_return` | `status` | pending, approved, rejected, completed, cancelled |
| `jewellery_old_gold` | `transaction_type` | buy, exchange, order_metal |
| `jewellery_old_gold` | `status` | pending, approved, completed, rejected, cancelled |
| `jewellery_old_gold_item` | `metal` | gold, silver |
| `jewellery_old_gold_item` | `valuation_method` | calculated, agreed |
| `jewellery_order` | `rate_type` | locked, delivery |
| `jewellery_order` | `status` | ordered, sent, received, ready, delivered, cancelled |
| `jewellery_order_item` | `metal` | gold, silver |
| `jewellery_repair` | `metal` | gold, silver |
| `jewellery_repair` | `repair_type` | in_house, outside |
| `jewellery_repair` | `status` | received, in_progress, sent, ready, delivered, cancelled |
| `jewellery_process` | `process_type` | melting, refining |
| `jewellery_process` | `metal` | gold, silver |
| `jewellery_process` | `status` | open, completed, cancelled |
| `jewellery_payment` | `direction` | in, out |
| `jewellery_payment` | `method` | cash, bank_transfer, cheque, mobile_money, card, metal |
| `jewellery_payment` | `metal` | gold, silver |
| `jewellery_payment` | `status` | pending, approved, rejected, cancelled |
| `jewellery_account` | `account_type` | cash, bank, mobile_money, card |
| `jewellery_party_ledger` | `source_type` | opening, purchase, invoice, sale_return, old_gold, order, repair, process, fixing, payment, adjustment |
| `jewellery_party_ledger` | `metal` | gold, silver |
