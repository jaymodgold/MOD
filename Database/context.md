# MOD Gold: project context

Read this first when continuing the project. It records what was decided, what exists and what is
next. Last updated: 2026-12-07.

## 1. The project
An ERP for a gold and silver business with two modules, **bullion** and **jewellery**, in one
database with separate processes and accounting.

Requested modules: suppliers/customers, reception, invoices with dynamic items, laboratory
reports, office locations, users (role, location and department based), payments, gold inventory,
gold rates, agents (brokers).

## 2. How to work with the project owner
- **Suggest first.** Change files only after the owner approves.
- When designing, ask questions **one table or one role at a time**, with options to choose from.
- Write in **simple, plain English**.
- The owner often adds or corrects an earlier answer later. Update the documents and carry on.
- "Check what is missing" means: audit the whole design, ask about gaps, then suggest the next step.
- A rejected approval box usually means there is something more to add first.

## 3. Current status

| Item | State |
|---|---|
| Database design `mod_gold.json` | Done: 55 tables, 284 links. Opens and saves in the owner's design tool |
| `mod_gold.backup.json` | The original one-table file |
| `schema.sql` | Done: PostgreSQL, 55 tables, 7 roles. Tested in an in-memory PostgreSQL only |
| `business_rules.md` | Done, but **approval rules are out of date** (see section 6) |
| Application plan | Approved (section 7) |
| Step 1 of the application | **Not started.** The first checks were interrupted; no files changed |
| `MOD-Backend/` | Only `package.json` with Express 5 |
| `MOD-Frontend/` | Untouched Vite + React (JavaScript) starter |
| Root `README.md` | Title only ("Gold-Bullion-erp") |

The folder is now a git repository. Google Stitch (UI design) is set up as an MCP server named
`stitch`, privately for this project in the user's Claude settings; never put its API key in a
project file. Node 24 is installed. PostgreSQL is not installed; Docker
Desktop is installed but was not running when last checked.

## 4. Design summary
Field lists are in `mod_gold.json` and `schema.sql`. Rules and formulas are in
`business_rules.md`.

- **Shared (9):** user, role, user_role, location, department, party, agent, currency,
  exchange_rate.
- **Bullion (20, `bullion_`):** metal_rate, reception, reception_item, lab_report, invoice,
  invoice_item, invoice_valuation, fixing, fixing_allocation, payment, payment_allocation,
  account, party_ledger, swap_rate, party_swap_setting, swap_charge, inventory,
  inventory_movement, process, process_input.
- **Jewellery (26, `jewellery_`):** metal_rate, category, stock, stock_movement, stock_count,
  stock_count_line, purchase, purchase_item, fixing, fixing_allocation, invoice, invoice_item,
  installment, sale_return, sale_return_item, old_gold, old_gold_item, order, order_item, repair,
  process, process_input, payment, payment_allocation, account, party_ledger.

Choices that are easy to get wrong:
- A user can hold many roles, each per module. One location and one department per user.
- Unfixed invoices: a changeable provisional rate and margin % limit part payments. Price is set
  later by fixing, which can be partial, cover many invoices, or come before the invoice.
- Swap is a daily yearly-percent charge on unfixed metal (long/short, AM/PM rate, per invoice or
  per party's net position).
- Silver is traded separately. Silver inside a gold bar is never charged.
- Bullion sale stock leaves when invoiced; jewellery stock leaves on delivery.
- Invoices can be edited at any time. Ledger rows are overwritten (the owner's choice).
- No tax, no manufacturing, no stones, no full chart of accounts.
- `"user"` must be quoted in SQL.

## 5. Application decisions

| Topic | Choice |
|---|---|
| Stack | Express + Prisma + PostgreSQL; React + Vite + shadcn/ui; MVC; **JavaScript** |
| Development database | Docker |
| Hosting | Shared hosting with Node.js and PostgreSQL |
| Build order | Access first, then bullion, then jewellery; delivered step by step |
| Navigation | Bullion / Jewellery switcher; menu follows the user's roles |
| Languages | English and French, more later |
| Sign-in | Username and password; Admin sets a temporary password, changed at next sign-in |
| Printing | Invoices and receipts, reception and lab, statements, barcode tags |
| Files | Folder on the hosting disk, opened only after sign-in |

### UI design (in progress)
Design all screens one at a time, questions first, following shadcn/ui, as **Stitch mockups**.
Left sidebar layout; **neutral ERP colours** (shadcn slate, dark slate primary, colour only for
status) with a light/dark switch. The owner rejected logo-based gold/brown theme colours; they
appear only inside the logo. Must work on computer, tablet and phone.
**Design all screens in Stitch first; coding starts only after that.**
Stitch project `18155815755817397882` ("MOD Gold ERP"), design system `assets/16198534678716365649`.
Work **one group at a time** (questions, screens, review), in **desktop, tablet and phone** sizes.
Dashboard: rates, approvals, stock summary, money and positions, shown according to role.
Made, awaiting review: group 1, sign-in (3 sizes); group 2, layout and dashboard for Bullion and
Jewellery (3 sizes each). Stitch screen `3acf49ef...` is the rejected gold sign-in (ignore it).
Generation calls often time out but still finish: check with `list_screens`, do not retry.
Groups 1 and 2 approved. Group 3 (desktop made, awaiting review; tablet and phone after approval):
users + new-user panel, approvals, approval details + reject, approvals history, offices,
departments, change password.
Decisions: simple records use a right side panel (big documents get full pages); roles are a tick
grid by module (Sales roles jewellery only); approvals are a table with Approve / Send back /
Reject, row click opens details, reason required on reject, bulk approve, History tab.
**New from this:** `approval_request.status` also needs `returned` (sent back), for Step 1.
Menu SETUP includes Departments (the dashboard mockups do not show it).
Group 3 now complete in all three sizes.
Group 4 (desktop made, awaiting review): suppliers/customers list, party profile with tabs
(balances, ledger, invoices, payments, swap settings), agents, currencies + exchange rates (one
page, two tabs), bullion and jewellery rate sheets (quick grid, chart and history).
Group 4 approved and complete in all sizes.
Group 5, reception and lab (awaiting review): receptions list, new reception page, piece side
panel (declared vs office test, sampling, net loss), lab work queue (desktop + tablet each; phone
after approval), printable reception slip, lab report and piece labels. Desktop and tablet matter
equally here.
Group 5 approved; phone versions made.
Group 6 (awaiting review, desktop): invoices list, unfixed invoice (lines + sticky summary), line
panel with margin history, price fixing list and new fixing with allocation, payments list and new
payment with allocation and over-limit warning, cash & bank, party ledger, printable invoice,
payment receipt, fixing confirmation. (Cash & bank, ledger and the three printouts were still
generating at last check.) Fixing starts from the invoice or the fixing screen.
Groups still to design after 6: stock, transfers, refining; swap; jewellery stock; jewellery
purchases; sales, orders, repairs, old gold, returns; jewellery money; reports.
Group 6 approved. Rule decided: **fees on service lines are deducted from a purchase limit and
added to a sale** (recorded in `business_rules.md`). Tablet/phone made for invoices list, unfixed
invoice, new fixing, new payment.
Group 7 (awaiting review, desktop): inventory (totals then pieces), piece details, transfers, new
transfer, confirm arrival, stock adjustment, refining jobs and job page. Barcode scanners are used.
Group 7 approved, with tablet/phone for the scanning screens.
Group 8, swap (awaiting review): waiting charges grouped by party (approve or reject only, no
editing), positions, history, default rates + party settings panel, printable statement, phone
approvals. **All bullion groups are now designed.**
Still to design: jewellery categories and stock; purchases and fixing; sales, orders, repairs, old
gold, returns; jewellery payments and ledger; reports.
Group 8 approved.
Group 9, jewellery stock (awaiting review): categories, stock photo grid / table toggle, weight
stock, add one piece, add many pieces, tag printing (barcode, tag no, karat, weight, design no,
price), stock counts list and tick-list counting (tablet).
Group 10 (awaiting review): purchases list, new purchase by **category totals**, tag pieces from the
purchase (desktop + tablet), purchase note. Jewellery fixing reuses the bullion fixing layout.
**Rule from this:** purchased weight in tag-tracked categories stays untagged after approval until
pieces are tagged (a stock record with no tag number); tagged weight must not exceed it.
Group 11 (awaiting review): sales list, new sale as an **invoice form** (desktop + tablet), custom
order, repairs, old gold, return, printouts (A4 invoice, small receipt, purity slip).
Groups 10 and 11 approved.
Group 12 (awaiting review): jewellery payments and new payment (split methods), instalment plan
panel (auto split or typed), instalments due (desktop + phone), printable reminder, overdue card on
the jewellery dashboard. Jewellery cash & bank and ledger reuse the bullion layouts. Menu adds
"Instalments" under MONEY.
Group 12 approved. Group 13, reports (screen, print/PDF, Excel): report centre; bullion positions,
purchases and sales, stock valuation, profit and losses; jewellery daily sales, sales person, stock
and ageing, profit; party balances, cash and bank book, daily closing, audit log.
**UI design phase is complete** (13 groups, about 140 Stitch screens). Most screens were not
visually checked by the assistant; sidebars differ slightly between mockups, so the code uses one
shared sidebar. **Next: coding Step 1** (needs Docker Desktop running).
Older list (partly done): bullion invoices, fixing, payments, accounts, ledger;
stock, transfers, refining; swap; jewellery stock; purchases; sales, orders, repairs, old gold,
returns; jewellery money; reports.
Order: sign-in, main layout, dashboard, users and offices, bullion, jewellery.

Screen 1, sign-in (answers given, mockup not yet made): app name "MOD Gold"; centred card with
logo, username, password with show/hide, "Sign in", "Forgot password? Ask your admin"; English/French
switch; no theme switch, remember-me or office choice. The owner will add a logo file
(expected at `MOD-Frontend/public/logo.png`).

Logo added: "MOD Gold and Jewellery", metallic gold on a solid dark brown square. Proposed theme from
it: brown about `#43190F`, gold about `#C9A13B` (to be confirmed with the first mockup).
Stitch setup note: VS Code looks up the project as `c:/...` (small c); the server is now registered
under that path and needs one window reload.

## 6. Roles and approvals (newer than `business_rules.md`)

| Role | Sees | Creates and edits | Approves |
|---|---|---|---|
| Admin | All | Everything. Only Admin changes users, roles, offices, departments, currencies, exchange, metal and swap rates | Anything |
| Accounts | All offices | Invoices, jewellery purchases, payments, fixings, cash/bank accounts, opening balances, suppliers/customers, agents | - |
| Finance Manager | All offices | Same as Accounts | Money records |
| Inventory Manager | Own office, with values | Reception, lab, transfers, adjustments, counts, refining, suppliers/customers, jewellery stock setup | Stock records |
| Inventory Assistant | Own office, with values | Bullion: reception and lab. Jewellery: tag and enter stock, counts, transfers | - |
| Sales (jewellery only) | Own office, own sales | Sales, orders, repairs, old gold, customers | - |
| Sales Manager (jewellery) | Department sales | Same as Sales | Sales records, low making charge, early delivery, old gold cash, returns |

Bullion and jewellery inventory roles are normally different people; Admin may give one person both.

Approval rules:
- Needed for money, stock, sales counter and master records.
- A manager's records need no approval inside their own area. Others go to the line manager:
  Accounts to Finance, Inventory Assistant to Inventory, Sales to Sales Manager. New
  suppliers/customers go to the creator's line manager. Admin can approve anything.
- Stock adjustment and count: Inventory Manager. Jewellery purchase: Finance. Return: Sales Manager.
- A waiting record is saved but has no effect on stock or accounts until approved. A jewellery
  piece on a waiting sale is still reserved.
- Money received by Sales counts at once; the sale waits for approval before delivery.
- Editing a paid invoice is applied only after approval. Daily swap charges always need Finance.

## 7. Approved application plan

Request flow: React page, `/api` route, middleware (sign-in, permission, office scope,
validation), controller, service (business rules, one transaction), Prisma, PostgreSQL.

- One Node app in production: Express serves `/api` and the built React files.
- Sign-in token in an HTTP-only, same-site cookie; hashed passwords; limited sign-in attempts.
- Permissions live in one file used by both the API and the menu.
- `schema.sql` is the master design; Prisma models are generated from the database.
- Money and weights use Prisma decimals, never floating point.
- Documents print from the browser. The daily swap job runs from the host's cron.

### Step 1: foundation
**Database**
- Add `approval_request`: module, table_name, record_id, action (create/update/cancel/other),
  proposed_changes (JSON), location_id, department_id, approver_role_id, requested_by,
  requested_at, status (pending/approved/rejected/cancelled), decided_by, decided_at,
  decision_note.
- Add `audit_log`: user_id, action, table_name, record_id, changes (JSON), created_at.
- Add `user.must_change_password` and `user.token_version`.
- Update `schema.sql`, `mod_gold.json` (57 tables; re-read and back it up first) and
  `business_rules.md` (section 6 above).

**Project root:** `docker-compose.yml` (PostgreSQL, loads `schema.sql`), `.env.example`,
`.gitignore`, `git init` (no commits unless asked).

**Backend**
```
MOD-Backend/
  prisma/schema.prisma
  src/ app.js, server.js, config/, middlewares/, permissions/permissions.js, utils/
       modules/shared/<name>/  <name>.routes.js, .controller.js, .service.js, .validation.js
         (auth, users, roles, locations, departments, approvals, audit)
  scripts/create-admin.js      credentials from .env
  tests/
```
Packages: prisma, @prisma/client and its PostgreSQL adapter, zod, jsonwebtoken, bcrypt,
cookie-parser, helmet, express-rate-limit; tests with node:test and supertest.

**Frontend:** Tailwind and shadcn/ui, `@` alias, React Router, TanStack Query, React Hook Form with
Zod, react-i18next (`locales/en`, `fr`).
```
src/ components/ui, components/layout, features/{auth,users,locations,departments,approvals},
     lib/, locales/, routes/
```
Screens: sign-in, change password, layout (module switcher, sidebar, language), users with roles
and password reset, offices, departments, approval inbox.

**Done when:** the schema loads in Docker (57 tables); backend tests cover sign-in, forced password
change, permissions, office limits, approval routing and audit; frontend lint and build pass; and
each role shows the right menu in both languages.

### Later steps
2. Suppliers/customers, agents, currencies, exchange rates
3. Bullion rates, reception, lab
4. Bullion invoices, margin, fixing, payments, accounts, ledger
5. Bullion stock, transfers, refining
6. Swap
7. Jewellery rates, categories, stock
8. Jewellery purchases and fixing
9. Jewellery sales, orders, repairs, old gold, returns
10. Jewellery payments and ledger
11. Reports and deployment (printing is built within each step)

## 8. Open points
- Confirm with the host: Node.js and PostgreSQL versions, scheduled tasks, disk space, backups.
- Review which fields are required; `schema.sql` marks only the clearly mandatory ones.
- Confirm the working assumptions in section 6 of `business_rules.md` (commission timing,
  refining cost, jewellery ledger and order handling).
- `payment_status` and jewellery `fixing_status` values were taken from the bullion invoice.
