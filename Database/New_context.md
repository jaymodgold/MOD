# Multi-Company, Multi-Branch ERP — Master Context & Domain Specification

## Tech Stack & Workflow
- **Database / ORM:** PostgreSQL + Prisma
- **Package Manager:** pnpm
- **Merged so far:** point 1 (company structure) is decided and lives in `context.md` section 9: one company with modules. Below, read "company" as "module", `companyId` as the module and `branchId` as `location_id`.
- **Business line isolation (still open: points 2 and 3):** Each business line (`BULLION`, `JEWELLERY`, `SHIPPING`, `REMITTANCE`) has its own chart of accounts, party master, balances, and P&L. Only the Core Foundation layer is shared.

---

## 1. Core Foundation (Shared Across All Companies)
- **Auth & Account-Level Security (`UserAccountAccess`):** Role-based permissions plus granular account/party visibility controls (e.g., restricting junior staff/cashiers from viewing VIP accounts, sensitive balances, or declared values).
- **Soft Period Close (`lockedUntilDate`):** Optional lock date per company to prevent accidental backdating into closed commission, swap, or accounting periods. Overridable only with a **Manager PIN**.
- **Multi-Currency & FX Gain/Loss:** Every non-base currency invoice, payment, and transfer snapshots `fxRateToBase`. Realized **FX Gain/Loss** posts automatically on settlement.
- **Auditability:** Append-only audit logs for sensitive overrides, Manager PIN approvals, voided/cancelled entries, and variance closures.
- **Shared Broker Foundation:** `PartyBrokerLink` + `PartyBrokerRateHistory` (shared pattern where applicable).

---

## 2. Module 2A — Bullion (`BULLION`)
- **Independent Company:** Own chart of accounts, P&L, and **Bullion party master** (strictly separated from Jewellery parties).
- **Multi-Currency by Default:** Bullion trading, fixing, hedging, and regular party accounts support **multi-currency** (e.g., `AED`, `USD`, `EUR`, etc.), using `fxRateToBase` snapshots and automatic realized **FX Gain/Loss** on settlement.
  - Regular Bullion parties who **do not** use the Party/Supplier Portal transact directly in whatever currency is agreed on their account/deal.
- **Deals With Parties on the Supplier/Party Portal (Special Rule):**
  - Strictly **purity-based in USD** (fine weight with agreed discount)—never CFA, never karat pricing, never `ENGAGEMENT`.
  - **Two-Stage Assay Flow:**
    1. Provisional payment/credit based on estimated fine weight (from supplier's uploaded invoice/water test).
    2. When Main Bullion uploads the official **Dubai Lab Assay PDF** (`finalLabPurity`, `reportWeight`, derived `finalLabKarat`), it recalculates actual fine weight and **automatically posts the assay adjustment delta** directly to the supplier's USD ledger account.
    3. Automatically pushes a verified, read-only snapshot (`PDF + reportWeight + finalLabPurity + derived finalLabKarat`) to the supplier's portal.

---

## 3. Module 2B — Jewellery (`JEWELLERY`)
- **Separate Party Master:** Distinct from Bullion parties.
- **Strict Metal & Weight Rules:**
  - **Single-metal invoices only:** Gold (`XAU`) and Silver (`XAG`) are never mixed on the same invoice.
  - **Gross-weight pricing:** All pricing, invoicing, and stock tracking use **gross weight**.
  - **Fine-weight fixing only:** Fixing uses **fine weight**, bridged from gross weight via an exact `karatPurity` snapshot stored on the document.
- **Karat Presets:** Company-level defaults (`21K`: `880`/`875`, `22K`: `920`/`916`, `18K`: `750`/`745`), overridable per company/invoice.
- **Making Charge Hierarchy:**
  1. `PartyDesignMaking` (with `isActive` flag)
  2. `CompanyDesignMaking`
  3. Invoice-level override (enforcing floor limit; overridable only with **Manager PIN**).
- **Design & Category Lifecycle:** `isActive` flag for deactivation without deleting history, plus optional `reorderMinPieces` / `reorderMinGrams` reorder thresholds.
- **Multi-Currency & FX Gain/Loss:** Snapshots `fxRateToBase` on non-base invoices, payments, and transfers; posts realized **FX Gain/Loss** automatically on settlement.
- **Two-Part Salesman Commission Formula:**
  $$(\text{NetGramsSold} \times \text{ratePerGram}) + (\text{NetOvermakingAmount} \times \text{overmakingPct})$$
  - Strictly excludes returns and cancellations.
  - Handled via forward-only **Month 2 negative clawbacks**.
- **Operational Workflows:**
  - **Goldsmith Repairs (`RepairJob`):** Tracks `addedMetalGrams`, `repairLossGrams`, and `labourFee`.
  - **Approval Stock (`MEMO_OUT`):** Tracks jewellery out on approval before invoicing/return.
  - **Multi-Karat `MeltBatch` (Old Gold → Bullion Bridge):** Many-to-one mapping (multiple OG intake slips across `21K`/`22K`/`18K` → one melted bar) with full slip traceability, weighted expected fine weight, and melting variance tracking.
  - **Purchase Returns, Stock / Vault Audits & Customer Advances.**
  - **Party-to-Party Journal Transfer:** Direct cash or metal transfer between parties (`debitPartyId`, `creditPartyId`, `metal` or `currency`, `amount`, `reason`) without fake invoices.
- **Retail POS & Shift Management:**
  - `ShiftSession` with Z-reports.
  - **1-to-Many `PosPayment` (for both POS Sales and Sales Returns):** Supports split settlements across Cash, Card, Bank Transfer, Advance Applied, Rounding Adjustment, and Old Gold Exchange.

---

## 4. Module 2C — Standalone Shipping (`SHIPPING`)
- Completely independent company with **zero cross-module foreign keys** to Bullion or Jewellery.
- **Own Party Master & Chart of Accounts:**
  - `SHIPPING_REVENUE` (freight/handling fees charged to clients).
  - `SHIPPING_COST` (amounts paid to couriers/airlines/vendors).
  - `SHIPPING_CASH`, `SHIPPING_BANK`, `SHIPPING_AR`, `SHIPPING_AP`.
- **Custody-Only Cargo:** Client parcels (`JEWELLERY`, `BULLION`, `CASH`, `DOCUMENTS`, `GENERAL`) stay strictly off-balance-sheet—never touch inventory or cash tills. Only fees and carrier costs post to accounting.
- **Lean `Dispatch` / `Shipment` Model:**
  - `scope`: `LOCAL` | `INTERNATIONAL`
  - Core fields: sender/receiver (party ID or walk-in), category, description, piece/bag count, gross weight, optional `sealNumber`, optional `cashAmount` + `currency` (reference only).
  - Status lifecycle: `PENDING` → `OUT_FOR_DELIVERY` / `IN_TRANSIT` → `DELIVERED` (plus `CANCELLED` / `RETURNED`).
  - Billing: `deliveryFee` (`PREPAID` | `COLLECT_ON_DELIVERY` | `ON_ACCOUNT`) and `carrierFee` (`margin = deliveryFee - carrierFee`).
  - Handover proof: recipient name, ID/phone, timestamp, optional photo/signature note.
  - Optional International fields (hidden on local runs): `originCountry`, `destinationCountry`, `carrierName`, `trackingOrAwbNumber`, `declaredValue` + `currency`, single `attachmentUrl`.

---

## 5. Module 2D — Standalone Money Transfer / Remittance (`REMITTANCE`)
- Completely independent company with its own party master, cash tills, agent/correspondent balances, and P&L.
- **Fixed Base Currency:** `AED`.
- **Pricing & Fee Engine (Supports all 3 modes):**
  - Same-currency or cross-currency transfers.
  - Fee modes: Fixed amount, Percentage, or combined, with toggle (`FEE_ON_TOP` vs `DEDUCT_FROM_AMOUNT`).
  - Optional `agentCommission` cut from the fee.
- **Dual FX Tracking:**
  1. **Instant FX Spread (`REMITTANCE_FX_MARGIN`):** Operating profit locked on booking (`SendAmount × (marketCostRate - customerRate)`).
  2. **Realized FX Gain/Loss (`FX_GAIN_LOSS`):** Difference when foreign currency collected/owed is later settled at a different rate relative to `AED`.
- **Partial Payments & Split Settlements:**
  - 1-to-many child payment lists on both **Collection (send side)** and **Payout (receive side)**.
  - Status lifecycle: `PENDING_PAYOUT` → `PARTIALLY_PAID` → `PAID_OUT` (plus `ON_HOLD` / `CANCELLED` / `REFUNDED`). Pickup code/reference required on cash pickup.
- **Internal Agent / Branch Settlement (4 Methods):**
  1. Counter-Offset (Netting)
  2. Bank Wire / Transfer
  3. Physical Cash Run (`CASH_TRANSFER`)
  4. Third-Party / Account Offset

---

## 6. Supplier / Party Sub-Portal (West Africa CFA → Dubai Corridor)
- **Optional Per Party & Tenant-Isolated:** Only enabled for suppliers/parties who opt to use the portal (other Bullion parties operate directly in the main multi-currency Bullion ledger). Each portal user is scoped strictly to their own `supplierTenantId` and cannot access the main company's Bullion ledger, pricing tables, or other suppliers' data.
- **Two Separate Sales Channels inside Supplier Portal:**
  1. **Selling to Main Company (`isLinkedMainCompany = true`):**
     - Strictly **purity-based in USD** (discount formula; never CFA, never karat, never `ENGAGEMENT`).
     - Appears inside the supplier's portal as a **verified, read-only Customer Statement** auto-synced from the main Bullion ledger (provisional debit, payments credited, auto lab-assay adjustment delta).
     - Request-only handshake: Supplier uploads their own **invoice / packing slip / water-test photo or PDF** (`invoiceAttachmentUrl`) to submit a `SaleRequest` → Main Bullion desk reviews and confirms before creating a real Bullion ledger entry.
  2. **Selling to Other External Buyers (`externalCustomer = true`):**
     - Stays strictly inside the supplier's own portal tenant.
     - Supports both **USD Purity + Discount** deals and **CFA Karat** deals.
- **Strict Currency-to-Pricing Rule (Inside Supplier Portal):**
  - **`CFA` deals = Karat only** (`grossWeight × cfaRatePerGram`; never purity/discount).
  - **`ENGAGEMENT` term applies strictly to CFA karat deals** (provisional water-test karat settlement → final settlement upon lab report).
  - **`USD` deals = Purity + Discount only.**
- **Hydrostatic Water-Testing (`DensityBareme`):**
  - Editable density lookup table (`minDensity`/`maxDensity` → `karat`, `purityPct`).
  - Records `weightInAir` and `weightInWater`; calculates `Density = WeightInAir / (WeightInAir - WeightInWater)`.
  - Snapshots matched `karat` and `purityPct` onto each receipt.
- **Many-to-Many Fixing ↔ Reception Allocation (`PurchaseAllocation`):**
  - One local `SupplierPurchaseFix` can be allocated across 2 or more receptions/invoices (and vice versa).
  - Unallocated balance / over-delivery uses explicit 4-state `resolutionStatus`:
    - `PENDING` (left open for next receipt)
    - `IGNORED_CLOSED` (waived, zero adjustment, reason logged)
    - `ROLLED_BACK` (returned to open fix pool)
    - `MANUAL_ADJUSTMENT` (settled via new rate, offset, or transfer with note)
- **Dubai Lab Assay Auto-Sync & One-Click Apply:**
  - When Main Bullion uploads the official Dubai Lab Assay PDF (`finalLabPurity`, `reportWeight`, derived `finalLabKarat`), it updates the main Bullion ledger AND pushes the read-only lab result to the supplier's matching ticket (preserving original water-test estimate).
  - Supplier gets a **one-click apply** action to pull `finalLabKarat` and `reportWeight` straight onto their linked local `ENGAGEMENT` CFA purchase statements.
- **Dollar Exchange Tracking (`DollarExchangeDeal`):**
  - Tracks USD → CFA sales with `FxCounterparty` (dollar buyers/sellers).
  - Split payment tracking (`usdDeliveredAmount` vs `cfaReceivedAmount`) to surface open exposure whenever USD is released before CFA is received.
