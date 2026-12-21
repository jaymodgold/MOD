import {
  LayoutDashboard, BadgeCheck, ScanLine, FlaskConical, ReceiptText, Scale, Banknote, Landmark, BookOpen,
  ArrowLeftRight, Archive, Truck, Flame, TrendingUp, Users, Headset, UserCog, Building2, Coins,
  ShoppingCart, PenTool, Wrench, Recycle, Undo2, ShoppingBag, Package, ClipboardCheck, Tags, Network, Ruler, Microscope, FileBarChart, DatabaseBackup } from 'lucide-react';

// Sidebar menus per module, as in the Stitch dashboards. `perm` hides an item from users
// without that permission in the module. Paths are /<module>/<key>.
const top = [
  { key: 'dashboard', icon: LayoutDashboard, perm: 'dashboard.view' },
  { key: 'approvals', icon: BadgeCheck, perm: 'approvals.view', badge: 'approvals' },
];

const setup = (rates) => ({
  group: 'setup',
  items: [
    { key: 'metal-rates', icon: TrendingUp, perm: rates },
    ...(rates === 'jewellery.rates.view' ? [{ key: 'categories', icon: Tags, perm: 'jewellery.category.view' }] : []),
    { key: 'parties', icon: Users, perm: 'parties.view' },
    { key: 'agents', icon: Headset, perm: 'agents.view' },
    { key: 'users', icon: UserCog, perm: 'users.manage' },
    { key: 'offices', icon: Building2, perm: 'setup.view' },
    { key: 'departments', icon: Network, perm: 'setup.view' },
    ...(rates === 'bullion.rates.view' ? [{ key: 'labs', icon: Microscope, perm: 'labs.view' }, { key: 'weight-types', icon: Ruler, perm: 'weight_types.view' }, { key: 'shipping-rates', icon: Package, perm: 'bullion.party_rate.view' }, { key: 'delivery-parties', icon: Truck, perm: 'bullion.stock.view' }, { key: 'ledger-import', icon: DatabaseBackup, perm: 'users.manage', admin: true }] : []),
    { key: 'currencies', icon: Coins, perm: 'setup.view' },
  ],
});

export const MENUS = {
  bullion: [
    { items: top },
    {
      group: 'operations',
      items: [
        { key: 'reception', icon: ScanLine, perm: 'bullion.reception.view' },
        { key: 'lab', icon: FlaskConical, perm: 'bullion.reception.view' },
        { key: 'invoices', icon: ReceiptText, perm: 'bullion.invoice.view' },
        { key: 'fixing', icon: Scale, perm: 'bullion.fixing.view' },
      ],
    },
    {
      group: 'money',
      items: [
        { key: 'payments', icon: Banknote, perm: 'bullion.payment.view' },
        { key: 'cash-bank', icon: Landmark, perm: 'bullion.accounts.view' },
        { key: 'ledger', icon: BookOpen, perm: 'bullion.ledger.view' },
        { key: 'swap', icon: ArrowLeftRight, perm: 'bullion.swap.view' },
      ],
    },
    {
      group: 'stock',
      items: [
        { key: 'inventory', icon: Archive, perm: 'bullion.stock.view' },
        { key: 'transfers', icon: Truck, perm: 'bullion.stock.view' },
        { key: 'refining', icon: Flame, perm: 'bullion.process.view' },
      ],
    },
    {
      group: 'reports',
      items: [{ key: 'reports', icon: FileBarChart, perm: ['bullion.invoice.view', 'bullion.stock.view', 'bullion.accounts.view'] }],
    },
    setup('bullion.rates.view'),
  ],
  jewellery: [
    { items: top },
    {
      group: 'sales',
      items: [
        { key: 'sales', icon: ShoppingCart, perm: 'jewellery.sale.view' },
        { key: 'orders', icon: PenTool, perm: 'jewellery.order.view' },
        { key: 'repairs', icon: Wrench, perm: 'jewellery.sale.view' },
        { key: 'old-gold', icon: Recycle, perm: 'jewellery.old_gold.view' },
        { key: 'returns', icon: Undo2, perm: 'jewellery.sale.view' },
      ],
    },
    {
      group: 'purchaseStock',
      items: [
        { key: 'purchases', icon: ShoppingBag, perm: 'jewellery.purchase.view' },
        { key: 'stock', icon: Package, perm: 'jewellery.stock.view' },
        { key: 'stock-counts', icon: ClipboardCheck, perm: 'jewellery.stock.view' },
        { key: 'transfers', icon: Truck, perm: 'jewellery.stock.view' },
      ],
    },
    {
      group: 'money',
      items: [
        { key: 'fixing', icon: Scale, perm: 'jewellery.fixing.view' },
        { key: 'payments', icon: Banknote, perm: 'jewellery.payment.view' },
        { key: 'cash-bank', icon: Landmark, perm: 'jewellery.accounts.view' },
        { key: 'ledger', icon: BookOpen, perm: 'jewellery.ledger.view' },
      ],
    },
    setup('jewellery.rates.view'),
  ],
};

export const MODULES = ['bullion', 'jewellery'];

// `perm` may be a list: any one of them is enough (e.g. Reports, which mixes several areas).
export function can(user, module, perm) {
  if (!perm) return true;
  const mine = user?.access?.[module]?.permissions ?? [];
  return Array.isArray(perm) ? perm.some((p) => mine.includes(p)) : mine.includes(perm);
}

// The menu for one module, with items the user may not see removed (and empty groups dropped).
export function menuFor(user, module) {
  return (MENUS[module] ?? [])
    .map((g) => ({ ...g, items: g.items.filter((i) => can(user, module, i.perm) && (!i.admin || adminIn(user, module))) }))
    .filter((g) => g.items.length);
}

export function findItem(module, key) {
  for (const g of MENUS[module] ?? []) for (const i of g.items) if (i.key === key) return i;
  return null;
}

// First screen after sign-in: the last module used, if still allowed.
export function homePath(user) {
  const last = localStorage.getItem('mod-module');
  const module = user.modules.includes(last) ? last : user.modules[0];
  return module ? `/${module}/dashboard` : '/no-access';
}

// Items marked `admin` (e.g. Ledger import) are for the Admin role only.
export const adminIn = (user, module) => (user?.access?.[module]?.roles ?? []).includes('ADMIN');
