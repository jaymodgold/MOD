import { Navigate, Route, Routes } from 'react-router';
import { Loader2 } from 'lucide-react';
import { useAuth } from '@/auth/use-auth';
import { homePath } from '@/nav/menus';
import { AppShell } from '@/layout/app-shell';
import SignIn from '@/pages/sign-in';
import ChangePassword from '@/pages/change-password';
import Placeholder from '@/pages/placeholder';
import Dashboard from '@/pages/dashboard';
import Approvals from '@/pages/approvals';
import { Guard } from '@/nav/guard';
import Users from '@/pages/setup/users';
import Offices from '@/pages/setup/offices';
import Departments from '@/pages/setup/departments';
import Currencies from '@/pages/setup/currencies';
import Labs from '@/pages/setup/labs';
import Invoices from '@/pages/invoices';
import InvoiceFormPage from '@/pages/invoices/form';
import InvoiceView from '@/pages/invoices/view';
import LabLot from '@/pages/lab/lot';
import Payments from '@/pages/payments';
import PaymentFormPage from '@/pages/payments/form';
import PaymentView from '@/pages/payments/view';
import PaymentReceipt from '@/pages/payments/print';
import Fixings from '@/pages/fixing';
import FixingFormPage from '@/pages/fixing/form';
import FixingView from '@/pages/fixing/view';
import FixingConfirmation from '@/pages/fixing/print';
import Swap from '@/pages/swap';
import SwapStatement from '@/pages/swap/statement';
import CashBank from '@/pages/cash-bank';
import CashBookPrint from '@/pages/cash-bank/print';
import PartyLedger from '@/pages/ledger';
import LedgerStatementPrint from '@/pages/ledger/print';
import Inventory from '@/pages/inventory';
import StockPiece from '@/pages/inventory/view';
import JewelleryStock from '@/pages/jstock';
import JewelleryPiece from '@/pages/jstock/view';
import AddManyPieces from '@/pages/jstock/add-many';
import TagsPrint from '@/pages/jstock/tags-print';
import StockCounts from '@/pages/jcounts';
import StockCount from '@/pages/jcounts/count';
import CountSheetPrint from '@/pages/jcounts/print';
import NewDelivery from '@/pages/deliveries/new';
import DeliveryView from '@/pages/deliveries/view';
import DeliveryNotePrint from '@/pages/deliveries/print';
import DeliveryParties from '@/pages/setup/delivery-parties';
import Lots from '@/pages/lots/list';
import LotForm from '@/pages/lots/form';
import LotView from '@/pages/lots/view';
import LedgerImport from '@/pages/setup/ledger-import';
import Transfers from '@/pages/transfers';
import NewTransfer from '@/pages/transfers/new';
import TransferPage from '@/pages/transfers/view';
import TransferNote from '@/pages/transfers/print';
import Refining from '@/pages/refining';
import NewJob from '@/pages/refining/new';
import RefiningJob from '@/pages/refining/view';
import ReportCentre from '@/pages/reports';
import Report from '@/pages/reports/report';
import ReportPrint from '@/pages/reports/print';
import MetalRates from '@/pages/rates';
import Parties from '@/pages/parties';
import PartyProfile from '@/pages/parties/profile';
import { PartyFormPage } from '@/pages/parties/form';
import Agents from '@/pages/agents';
import AgentProfile from '@/pages/agents/profile';
import Categories from '@/pages/categories';
import Receptions from '@/pages/reception';
import ReceptionView from '@/pages/reception/view';
import ReceptionFormPage from '@/pages/reception/form';
import ReceptionSlip from '@/pages/reception/print';
import Lab from '@/pages/lab';
import LabReport from '@/pages/lab/report';
import LabReportPrint from '@/pages/lab/print';
import PurityForm from '@/pages/purity/form';
import PurityView from '@/pages/purity/view';
import PurityPrint from '@/pages/purity/print';
import NoAccess from '@/pages/no-access';

// Routes by session state: signed out → sign-in; forced change → password; else the app.
export default function App() {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="flex min-h-svh items-center justify-center">
        <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading" />
      </div>
    );
  }
  if (!user) {
    return (
      <Routes>
        <Route path="/sign-in" element={<SignIn />} />
        <Route path="*" element={<Navigate to="/sign-in" replace />} />
      </Routes>
    );
  }
  if (user.mustChangePassword) {
    return (
      <Routes>
        <Route path="/change-password" element={<ChangePassword />} />
        <Route path="*" element={<Navigate to="/change-password" replace />} />
      </Routes>
    );
  }
  return (
    <Routes>
      <Route path="/no-access" element={user.modules.length ? <Navigate to="/" replace /> : <NoAccess />} />
      <Route path="/print/:module/reception/:id" element={<Guard page="reception"><ReceptionSlip /></Guard>} />
      <Route path="/print/:module/lab/:id" element={<Guard page="lab"><LabReportPrint /></Guard>} />
      <Route path="/print/:module/delivery-note/:id" element={<Guard page="inventory"><DeliveryNotePrint /></Guard>} />
      <Route path="/print/:module/tags" element={<Guard page="stock"><TagsPrint /></Guard>} />
      <Route path="/print/:module/stock-count/:id" element={<Guard page="stock-counts"><CountSheetPrint /></Guard>} />
      <Route path="/print/:module/purity-report/:id" element={<Guard page="lab"><PurityPrint /></Guard>} />
      <Route path="/print/:module/payment/:id" element={<Guard page="payments"><PaymentReceipt /></Guard>} />
      <Route path="/print/:module/fixing/:id" element={<Guard page="fixing"><FixingConfirmation /></Guard>} />
      <Route path="/print/:module/ledger/:kind/:id" element={<Guard page="ledger"><LedgerStatementPrint /></Guard>} />
      <Route path="/print/:module/cash-book/:id" element={<Guard page="cash-bank"><CashBookPrint /></Guard>} />
      <Route path="/print/:module/swap-statement" element={<Guard page="swap"><SwapStatement /></Guard>} />
      <Route path="/print/:module/transfer-note" element={<Guard page="transfers"><TransferNote /></Guard>} />
      <Route path="/print/:module/report/:name" element={<Guard page="reports"><ReportPrint /></Guard>} />
      <Route path="/:module" element={<AppShell />}>
        <Route index element={<Navigate to="dashboard" replace />} />
        <Route path="dashboard" element={<Dashboard />} />
        <Route path="approvals" element={<Approvals />} />
        <Route path="users/:id?" element={<Guard page="users"><Users /></Guard>} />
        <Route path="offices/:id?" element={<Guard page="offices"><Offices /></Guard>} />
        <Route path="departments" element={<Guard page="departments"><Departments /></Guard>} />
        <Route path="currencies" element={<Guard page="currencies"><Currencies /></Guard>} />
        <Route path="labs" element={<Guard page="labs"><Labs /></Guard>} />
        <Route path="metal-rates" element={<Guard page="metal-rates"><MetalRates /></Guard>} />
        <Route path="parties" element={<Guard page="parties"><Parties /></Guard>} />
        <Route path="parties/new" element={<Guard page="parties"><Parties /></Guard>} />
        <Route path="parties/:id/edit" element={<Guard page="parties"><PartyFormPage /></Guard>} />
        <Route path="parties/:id" element={<Guard page="parties"><PartyProfile /></Guard>} />
        <Route path="agents" element={<Guard page="agents"><Agents /></Guard>} />
        <Route path="agents/:id" element={<Guard page="agents"><AgentProfile /></Guard>} />
        <Route path="categories" element={<Guard page="categories"><Categories /></Guard>} />
        <Route path="reception" element={<Guard page="reception"><Receptions /></Guard>} />
        <Route path="reception/new" element={<Guard page="reception"><ReceptionFormPage /></Guard>} />
        <Route path="reception/:id" element={<Guard page="reception"><ReceptionView /></Guard>} />
        <Route path="reception/:id/edit" element={<Guard page="reception"><ReceptionFormPage /></Guard>} />
        <Route path="lab" element={<Guard page="lab"><Lab /></Guard>} />
        <Route path="lab/reports/:id" element={<Guard page="lab"><LabReport /></Guard>} />
        <Route path="invoices" element={<Guard page="invoices"><Invoices /></Guard>} />
        <Route path="invoices/new" element={<Guard page="invoices"><InvoiceFormPage /></Guard>} />
        <Route path="invoices/:id" element={<Guard page="invoices"><InvoiceView /></Guard>} />
        <Route path="invoices/:id/edit" element={<Guard page="invoices"><InvoiceFormPage /></Guard>} />
        <Route path="payments" element={<Guard page="payments"><Payments /></Guard>} />
        <Route path="payments/new" element={<Guard page="payments"><PaymentFormPage /></Guard>} />
        <Route path="payments/:id" element={<Guard page="payments"><PaymentView /></Guard>} />
        <Route path="ledger" element={<Guard page="ledger"><PartyLedger /></Guard>} />
        <Route path="cash-bank" element={<Guard page="cash-bank"><CashBank /></Guard>} />
        <Route path="inventory" element={<Guard page="inventory"><Inventory /></Guard>} />
        <Route path="inventory/:id" element={<Guard page="inventory"><StockPiece /></Guard>} />
        <Route path="stock" element={<Guard page="stock"><JewelleryStock /></Guard>} />
        <Route path="stock/new" element={<Guard page="stock"><AddManyPieces /></Guard>} />
        <Route path="stock/:id" element={<Guard page="stock"><JewelleryPiece /></Guard>} />
        <Route path="stock-counts" element={<Guard page="stock-counts"><StockCounts /></Guard>} />
        <Route path="stock-counts/:id" element={<Guard page="stock-counts"><StockCount /></Guard>} />
        <Route path="metal-lots" element={<Guard page="metal-lots"><Lots /></Guard>} />
        <Route path="metal-lots/new" element={<Guard page="metal-lots"><LotForm /></Guard>} />
        <Route path="metal-lots/:id" element={<Guard page="metal-lots"><LotView /></Guard>} />
        <Route path="metal-lots/:id/edit" element={<Guard page="metal-lots"><LotForm /></Guard>} />
        <Route path="deliveries/new" element={<Guard page="inventory"><NewDelivery /></Guard>} />
        <Route path="deliveries/:id" element={<Guard page="inventory"><DeliveryView /></Guard>} />
        <Route path="delivery-parties" element={<Guard page="delivery-parties"><DeliveryParties /></Guard>} />
        <Route path="ledger-import" element={<Guard page="ledger-import"><LedgerImport /></Guard>} />
        <Route path="transfers" element={<Guard page="transfers"><Transfers /></Guard>} />
        <Route path="transfers/new" element={<Guard page="transfers"><NewTransfer /></Guard>} />
        <Route path="transfers/:id" element={<Guard page="transfers"><TransferPage /></Guard>} />
        <Route path="refining" element={<Guard page="refining"><Refining /></Guard>} />
        <Route path="refining/new" element={<Guard page="refining"><NewJob /></Guard>} />
        <Route path="refining/:id" element={<Guard page="refining"><RefiningJob /></Guard>} />
        <Route path="reports" element={<Guard page="reports"><ReportCentre /></Guard>} />
        <Route path="reports/:name" element={<Guard page="reports"><Report /></Guard>} />
        <Route path="swap" element={<Guard page="swap"><Swap /></Guard>} />
        <Route path="fixing" element={<Guard page="fixing"><Fixings /></Guard>} />
        <Route path="fixing/new" element={<Guard page="fixing"><FixingFormPage /></Guard>} />
        <Route path="fixing/:id" element={<Guard page="fixing"><FixingView /></Guard>} />
        <Route path="lab/lots/:id" element={<Guard page="lab"><LabLot /></Guard>} />
        <Route path="lab/purity/new" element={<Guard page="lab"><PurityForm /></Guard>} />
        <Route path="lab/purity/:id" element={<Guard page="lab"><PurityView /></Guard>} />
        <Route path="lab/purity/:id/edit" element={<Guard page="lab"><PurityForm /></Guard>} />
        <Route path=":page" element={<Placeholder />} />
      </Route>
      <Route path="*" element={<Navigate to={homePath(user)} replace />} />
    </Routes>
  );
}
