import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import i18n from '@/i18n';
import { mockApi, renderApp } from './render';

// The search and hint wording of the Stitch designs ("Search receptions by number, supplier...").

const user = (perms) => ({
  id: 1, username: 'u', firstName: 'Ada', lastName: 'Admin', mustChangePassword: false,
  location: { id: 3, code: 'BKO', name: 'Bamako', bullion_inventory_only: false },
  roles: [{ code: 'ADMIN', module: 'all' }], modules: ['bullion'],
  access: { bullion: { roles: ['ADMIN'], permissions: ['dashboard.view', 'parties.view', 'users.manage', 'setup.view', ...perms], scope: { type: 'all' } } },
});

describe('Stitch wording (search boxes, labels and column headings)', () => {
  const en = [
    ['users.search', 'Search by name, username, or email...'],
    ['offices.search', 'Search offices by code, name, city...'],
    ['parties.search', 'Search by code, name, phone...'],
    ['agents.search', 'Search agents by code, name, or phone...'],
    ['reception.search', 'Search receptions by number, supplier...'],
    ['invoices.search', 'Search invoices by number, party...'],
    ['jcount.search', 'Filter by count number or staff...'],
    ['jcount.scan', 'Scan tag or barcode...'],
    ['transfer.search', 'Filter stock code...'],
    ['lab.remarksHint', 'Enter assay observations or sample notes...'],
    ['swap.emptyDefault', 'Leave empty to use default'],
    ['invoices.pricingMode', 'Pricing mode'],
    ['swap.ratePerG', 'AM/PM rate per g'],
    ['swap.ratePerGram', 'Rate per g'],
    ['slip.invoiceNumber', 'Invoice number'],
    ['payments.balanceRemaining', 'Balance remaining'],
    ['fixing.invoicesAllocated', 'Invoices allocated'],
    ['swap.pctYear', 'Swap % yearly'],
    ['swap.longPct', 'Long % p.a.'],
    ['swap.shortPct', 'Short % p.a.'],
    ['swap.effective', 'Effective date'],
    ['transfer.col.sent', 'Sent weight g'],
    ['transfer.col.received', 'Received weight g'],
    ['transfer.col.date', 'Date'],
    ['transfer.col.state', 'Status'],
    ['refining.col.silver', 'Silver recovered g'],
    ['lab.dropFiles', 'Click to upload or drag and drop PDF, PNG or JPG up to 10 MB'],
  ];
  it.each(en)('%s reads as in Stitch', (key, text) => {
    expect(i18n.t(key, { lng: 'en' })).toBe(text);
  });

  it('every one of them has a French text too', () => {
    for (const [key] of en) {
      const fr = i18n.t(key, { lng: 'fr' });
      expect(fr).not.toBe(key);
      if (key !== 'transfer.col.date') expect(fr).not.toBe(i18n.t(key, { lng: 'en' })); // "Date" is the same word in French
    }
  });

  it('the receptions list shows it in the search box', async () => {
    mockApi({
      'GET /auth/me': () => [200, { user: user(['bullion.reception.view']) }],
      'GET /approvals/counts': () => [200, { data: { inbox: 0, returned: 0 } }],
      'GET /bullion/receptions?page=1&page_size=50': () => [200, { total: 0, data: [] }],
    });
    renderApp('/bullion/reception');
    expect(await screen.findByPlaceholderText('Search receptions by number, supplier...')).toBeInTheDocument();
  });
});
