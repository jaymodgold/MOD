import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { env, isProduction } from './config/env.js';
import { errorHandler, notFoundHandler } from './middlewares/error.js';
import authRoutes from './modules/shared/auth/auth.routes.js';
import usersRoutes, { rolesRouter } from './modules/shared/users/users.routes.js';
import locationsRoutes from './modules/shared/locations/locations.routes.js';
import departmentsRoutes from './modules/shared/departments/departments.routes.js';
import approvalsRoutes from './modules/shared/approvals/approvals.routes.js';
import auditRoutes from './modules/shared/audit/audit.routes.js';
import partiesRoutes from './modules/shared/parties/parties.routes.js';
import agentsRoutes from './modules/shared/agents/agents.routes.js';
import labsRoutes from './modules/shared/labs/labs.js';
import deliveryPartyRoutes from './modules/shared/delivery-parties/delivery-parties.js';
import bullionDeliveryRoutes from './modules/bullion/stock/deliveries.js';
import bullionMetalLotRoutes from './modules/bullion/lots/metal-lots.js';
import { currenciesRouter, exchangeRatesRouter } from './modules/shared/currencies/currencies.routes.js';
import bullionRatesRoutes from './modules/bullion/rates/rates.routes.js';
import bullionReceptionsRoutes from './modules/bullion/receptions/receptions.routes.js';
import bullionLabRoutes from './modules/bullion/lab/lab.routes.js';
import bullionInvoiceRoutes from './modules/bullion/invoices/invoices.routes.js';
import bullionFixingRoutes from './modules/bullion/fixings/fixings.routes.js';
import bullionAccountRoutes from './modules/bullion/accounts/accounts.js';
import bullionPaymentRoutes from './modules/bullion/payments/payments.routes.js';
import bullionLedgerRoutes from './modules/bullion/ledger/ledger.js';
import bullionStockRoutes from './modules/bullion/stock/stock.routes.js';
import bullionProcessRoutes from './modules/bullion/processes/processes.js';
import bullionSwapRoutes from './modules/bullion/swap/swap.routes.js';
import bullionReportRoutes from './modules/bullion/reports/reports.js';
import jewelleryCategoryRoutes from './modules/jewellery/categories/categories.js';
import jewelleryRateRoutes from './modules/jewellery/rates/rates.js';
import jewelleryStockRoutes from './modules/jewellery/stock/stock.routes.js';
import jewelleryCountRoutes from './modules/jewellery/counts/counts.js';
import jewelleryPurchaseRoutes from './modules/jewellery/purchases/purchases.routes.js';
import jewelleryFixingRoutes from './modules/jewellery/fixings/fixings.js';
import jewellerySaleRoutes from './modules/jewellery/sales/sales.routes.js';
import jewelleryOldGoldRoutes from './modules/jewellery/oldgold/oldgold.js';
import jewelleryOrderRoutes from './modules/jewellery/orders/orders.js';
import jewelleryReturnRoutes from './modules/jewellery/sales/returns.js';
import jewelleryRepairRoutes from './modules/jewellery/repairs/repairs.js';
import jewelleryAccountRoutes from './modules/jewellery/accounts/accounts.js';
import jewelleryPaymentRoutes from './modules/jewellery/payments/payments.js';
import jewelleryMetalPaymentRoutes from './modules/jewellery/payments/metal.js';
import jewelleryInstallmentRoutes from './modules/jewellery/payments/installments.js';
import jewelleryLedgerRoutes from './modules/jewellery/ledger/ledger.js';
import jewelleryReportRoutes from './modules/jewellery/reports/reports.js';
import dashboardRoutes from './modules/shared/dashboard/dashboard.js';
import attachmentsRoutes from './modules/shared/attachments/attachments.routes.js';
import ledgerImportRoutes from './modules/shared/ledger-import/ledger-import.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // shared hosting runs behind a proxy

  app.use(helmet());
  if (!isProduction && env.CORS_ORIGIN) app.use(cors({ origin: env.CORS_ORIGIN, credentials: true }));
  // A ledger backup (B17) is one large JSON file; everything else stays small.
  const bigJson = express.json({ limit: '50mb' });
  const json = express.json({ limit: '1mb' });
  app.use((req, res, next) => (req.path.startsWith('/api/ledger-import') ? bigJson : json)(req, res, next));
  app.use(cookieParser());

  const api = express.Router();
  api.get('/health', (_req, res) => res.json({ ok: true }));
  api.use('/auth', authRoutes);
  api.use('/users', usersRoutes);
  api.use('/roles', rolesRouter);
  api.use('/locations', locationsRoutes);
  api.use('/departments', departmentsRoutes);
  api.use('/approvals', approvalsRoutes);
  api.use('/audit', auditRoutes);
  api.use('/parties', partiesRoutes);
  api.use('/dashboard', dashboardRoutes);
  api.use('/agents', agentsRoutes);
  api.use('/labs', labsRoutes);
  api.use('/delivery-parties', deliveryPartyRoutes);
  api.use('/currencies', currenciesRouter);
  api.use('/exchange-rates', exchangeRatesRouter);
  api.use('/bullion/metal-rates', bullionRatesRoutes);
  api.use('/bullion/receptions', bullionReceptionsRoutes);
  api.use('/bullion/lab', bullionLabRoutes);
  api.use('/bullion/invoices', bullionInvoiceRoutes);
  api.use('/bullion/deliveries', bullionDeliveryRoutes);
  api.use('/bullion/metal-lots', bullionMetalLotRoutes);
  api.use('/bullion/fixings', bullionFixingRoutes);
  api.use('/bullion/accounts', bullionAccountRoutes);
  api.use('/bullion/payments', bullionPaymentRoutes);
  api.use('/bullion/ledger', bullionLedgerRoutes);
  api.use('/bullion/stock', bullionStockRoutes);
  api.use('/bullion/processes', bullionProcessRoutes);
  api.use('/bullion/swap', bullionSwapRoutes);
  api.use('/bullion/reports', bullionReportRoutes);
  api.use('/jewellery/rates', jewelleryRateRoutes);
  api.use('/jewellery/categories', jewelleryCategoryRoutes);
  api.use('/jewellery/stock', jewelleryStockRoutes);
  api.use('/jewellery/stock-counts', jewelleryCountRoutes);
  api.use('/jewellery/purchases', jewelleryPurchaseRoutes);
  api.use('/jewellery/fixings', jewelleryFixingRoutes);
  api.use('/jewellery/invoices', jewellerySaleRoutes);
  api.use('/jewellery/old-gold', jewelleryOldGoldRoutes);
  api.use('/jewellery/orders', jewelleryOrderRoutes);
  api.use('/jewellery/returns', jewelleryReturnRoutes);
  api.use('/jewellery/repairs', jewelleryRepairRoutes);
  api.use('/jewellery/accounts', jewelleryAccountRoutes);
  api.use('/jewellery/installments', jewelleryInstallmentRoutes);
  api.use('/jewellery/ledger', jewelleryLedgerRoutes);
  api.use('/jewellery/reports', jewelleryReportRoutes);
  api.use('/jewellery/payments/metal', jewelleryMetalPaymentRoutes);
  api.use('/jewellery/payments', jewelleryPaymentRoutes);
  api.use('/attachments', attachmentsRoutes);
  api.use('/ledger-import', ledgerImportRoutes);
  api.use(notFoundHandler);
  app.use('/api', api);

  // In production one Node app also serves the built React files.
  const web = fileURLToPath(new URL('../../MOD-Frontend/dist', import.meta.url));
  if (isProduction && existsSync(web)) {
    app.use(express.static(web, { index: false, maxAge: '1h' }));
    app.get(/^(?!\/api\/).*/, (_req, res) => res.sendFile('index.html', { root: web }));
  }

  app.use(errorHandler);
  return app;
}
