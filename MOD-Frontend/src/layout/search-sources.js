// What the top-bar search looks in, per module: list url (with ?search=), permission, how a row
// shows and where it opens. Only records whose screens exist.

const party = (module) => ({
  key: 'parties', perm: 'parties.view', url: '/parties',
  row: (r) => ({ title: r.name, sub: r.party_code }), to: (r) => `/${module}/parties/${r.id}`,
});

export function searchSources(module) {
  if (module === 'jewellery') {
    return [
      { key: 'stock', perm: 'jewellery.stock.view', url: '/jewellery/stock', row: (r) => ({ title: r.tag_no ?? `${r.jewellery_category?.name} ${r.purity_name}`, sub: `${r.jewellery_category?.name ?? ''} · ${r.purity_name}` }), to: (r) => `/jewellery/stock/${r.id}` },
      party('jewellery'),
    ];
  }
  return [
    { key: 'receptions', perm: 'bullion.reception.view', url: '/bullion/receptions', row: (r) => ({ title: r.reception_no, sub: r.party?.name }), to: (r) => `/bullion/reception/${r.id}` },
    { key: 'invoices', perm: 'bullion.invoice.view', url: '/bullion/invoices', row: (r) => ({ title: r.invoice_no, sub: r.party?.name }), to: (r) => `/bullion/invoices/${r.id}` },
    { key: 'payments', perm: 'bullion.payment.view', url: '/bullion/payments', row: (r) => ({ title: r.payment_no, sub: r.party?.name ?? r.agent?.name }), to: (r) => `/bullion/payments/${r.id}` },
    { key: 'fixings', perm: 'bullion.fixing.view', url: '/bullion/fixings', row: (r) => ({ title: r.fixing_no, sub: r.party?.name }), to: (r) => `/bullion/fixing/${r.id}` },
    { key: 'stock', perm: 'bullion.stock.view', url: '/bullion/stock', row: (r) => ({ title: r.stock_code, sub: r.serial_no }), to: (r) => `/bullion/inventory/${r.id}` },
    party('bullion'),
  ];
}
