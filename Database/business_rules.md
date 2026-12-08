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
Full accounting (chart of accounts, journals) is not included.

## 2. Common rules

### Users and access
- Seven fixed roles: Admin, Accounts, Inventory Manager, Finance Manager, Inventory Assistant,
  Sales, Sales Manager.
- Inventory Manager needs a location. Sales and Sales Manager need a department that belongs to the
  user's location.
- A user may hold several roles, in one or both modules. Removing a role keeps its history.
- Permissions are defined in the application code.
- Admin assigns roles and module access, and can perform any allocation.

### Data rules
- Unique: usernames, codes, document numbers and tag numbers.
- Only one active `user_role` row per user, role and module.
- Exactly one base currency.
- Exchange rates are filled from `exchange_rate` and can be changed on the transaction.
  Combined reports use the base currency.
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
- Fine weight = net weight x purity % / 100.
- 1 troy ounce = 31.1034768 g. 1 tola = 11.6638 g.
- Decimal places: weights 3, purity 3, rates 4, money 2, currency exchange rates 8.
  Never use floating point.
- Account balance = opening balance + counted money received - counted money paid.

## 3. Bullion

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

- Fees are the amounts charged to the party on service lines (for example assay and handling).
  They are deducted on a purchase and added on a sale. Example: purchase 100,000 - margin 10,000 -
  swap 16.67 - fee 250 = limit 89,733.33.

- A purchase paid above its limit, or a sale collected below it: show a warning, set
  `exceeds_limit`, and count it only after Finance approval.
- An unfixed invoice cannot be `overpaid` until fully fixed.
- Cancelling an invoice releases its allocations.

### Payments and ledger
- A payment can cover several invoices. Without an allocation it is an advance or open amount.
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
- A lab weight change affects future days only. A back-dated fixing creates one `adjustment`
  charge for the difference, also approved by Finance.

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

### Purchases
- Settlement: money at a fixed price; metal plus making charge in money; or unfixed, fixed later.
  Unfixed purchases have fixing only, with no margin or swap.
- Metal debt is kept in fine grams and paid from jewellery stock only.
- Weights and purity are entered once. Stock and ledger update after approval.
- No wastage, other charges, discount or due date.

### Sales, delivery, returns
- Retail is a fixed price paid in money. Wholesale can also be metal plus making charge, or unfixed.
- A walk-in name and phone is enough for retail, old gold and repairs. Wholesale, credit and
  orders need a saved party.
- Delivery needs full payment, or Sales Manager approval.
- Invoices can be edited at any time.
- Returns use a return document linked to the invoice, with approval; the piece goes back to stock.

### Old gold, orders, repairs
- Old pieces can be resold, used to pay suppliers, or refined. They do not move to bullion.
- Value is calculated (weight, purity, deduction) or agreed. Cash purchases need Sales Manager
  approval.
- Custom orders are made by an outside supplier and received through a purchase. Advances can be
  money, old gold value or the customer's own metal. The rate is locked at order or taken at
  delivery, chosen per order.
- Repairs are done in-house or by an outside supplier.
- Agent commission is per gram or per invoice.

### Payments and ledger
- Methods: cash, bank transfer, cheque, mobile money, card, metal. Instalments are supported.
- Outgoing payments need Finance approval. Customer receipts count immediately.
- Jewellery has its own cash/bank accounts and party ledger.

## 5. Approvals

| Action | Module | Approver |
|---|---|---|
| All payments | Bullion | Finance |
| Price fixing | Both | Finance |
| Swap charge | Bullion | Finance |
| Payment outside the margin limit | Bullion | Finance |
| Outgoing payments | Jewellery | Finance |
| Making charge below the minimum | Jewellery | Sales Manager |
| Delivery before full payment | Jewellery | Sales Manager |
| Cash purchase of old gold | Jewellery | Sales Manager |
| Stock adjustment | Both | Not yet decided |
| Stock count | Jewellery | Not yet decided |
| Purchase | Jewellery | Not yet decided |
| Sales return | Jewellery | Not yet decided |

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
- Choose the approver role for the actions marked "Not yet decided".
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
| `party` | `party_type` | supplier, customer, both |
| `party` | `entity_type` | individual, company |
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
| `bullion_inventory` | `status` | in_stock, in_transit, in_process, sold, returned, melted |
| `bullion_inventory_movement` | `movement_type` | opening, in, transfer, adjust, process_in, process_out, sale_out, sale_return, payment_in, payment_out, return_out |
| `bullion_inventory_movement` | `status` | pending, completed, rejected |
| `bullion_process` | `process_type` | melting, refining, silver_separation |
| `bullion_process` | `status` | open, completed, cancelled |
| `jewellery_metal_rate` | `metal` | gold, silver |
| `jewellery_category` | `tracking_type` | tagged, weight |
| `jewellery_category` | `making_charge_type` | per_gram, per_piece |
| `jewellery_stock` | `metal` | gold, silver |
| `jewellery_stock` | `status` | in_stock, reserved, in_transit, in_process, sold, used_as_payment, melted, returned |
| `jewellery_stock_movement` | `movement_type` | opening, purchase_in, sale_out, sale_return, old_gold_in, transfer, adjust, payment_in, payment_out, process_in, process_out, repair_out, return_out |
| `jewellery_stock_movement` | `status` | pending, completed, rejected |
| `jewellery_stock_count` | `status` | open, submitted, approved |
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
| `jewellery_sale_return` | `status` | pending, approved, rejected, completed |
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
