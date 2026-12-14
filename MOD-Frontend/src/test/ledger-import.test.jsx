import { describe, expect, it } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderApp } from './render';
import { readBackup } from '@/pages/setup/ledger-import-data.js';
import { menuFor } from '@/nav/menus';

// B17: the Ledger import screen — Admin only, file check, preview with problems, import.

const admin = {
  id: 1, username: 'a', firstName: 'Ada', lastName: 'Admin', mustChangePassword: false,
  location: null, roles: [{ code: 'ADMIN', module: 'all' }], modules: ['bullion'],
  access: { bullion: { roles: ['ADMIN'], permissions: ['dashboard.view', 'users.manage', 'bullion.stock.view', 'bullion.rates.view', 'labs.view'], scope: { type: 'all' } } },
};
const other = { ...admin, roles: [{ code: 'ACCOUNTS', module: 'bullion' }], access: { bullion: { ...admin.access.bullion, roles: ['ACCOUNTS'] } } };
const backup = { app: 'Gold Settlement Ledger', version: 1, at: '2026-12-10T09:00:00Z', data: { suppliers: [{ id: 's1', name: 'Kone Or' }], receptions: [] } };
const counts = (n) => Object.fromEntries(['suppliers', 'receptions', 'lots', 'invoices', 'payments', 'purity_reports', 'deliveries'].map((a) => [a, { in_file: n, imported: n, already: 0, failed: 0 }]));
const result = (extra) => ({ counts: counts(1), created: { suppliers: ['Kone Or'], labs: [], delivery_parties: [] }, changed: [], problems: [], groups: ['General'], locations: [], imported: false, ...extra });

function setup(previews) {
  const calls = [];
  mockApi({
    'GET /auth/me': () => [200, { user: admin }],
    'GET /approvals/counts': () => [200, { data: { inbox: 0, returned: 0 } }],
    'GET /locations?status=active': () => [200, { data: [{ id: 3, code: 'BKO', name: 'Bamako' }] }],
    'GET /bullion/accounts?page_size=200&status=active': () => [200, { data: [{ id: 9, name: 'BKO cash', account_type: 'cash', currency_code: 'XOF', location: { id: 3 } }] }],
    'POST /ledger-import/preview': (b) => (calls.push(['preview', b]), [200, { data: previews.shift() }]),
    'POST /ledger-import': (b) => (calls.push(['import', b]), [200, { data: result({ imported: true }) }]),
  });
  return calls;
}

async function choose(label, option) {
  await userEvent.click(screen.getByRole('combobox', { name: label }));
  await userEvent.click(await screen.findByRole('option', { name: option }));
}

describe('ledger import', () => {
  it('reads only ledger backups', () => {
    expect(readBackup(JSON.stringify(backup))).toMatchObject({ at: backup.at });
    expect(readBackup('{"data":{"x":1}}')).toBeNull();
    expect(readBackup('not json')).toBeNull();
  });

  it('is in the Setup menu for Admin only', () => {
    const keys = (u) => menuFor(u, 'bullion').flatMap((g) => g.items.map((i) => i.key));
    expect(keys(admin)).toContain('ledger-import');
    expect(keys(other)).not.toContain('ledger-import');
  });

  it('previews, shows problems, then imports once they are fixed', async () => {
    const calls = setup([
      result({ problems: [{ area: 'payments', ref: 'F0001 provisional 1000', message: 'Choose the cash account for imported payments.' }] }),
      result(),
    ]);
    renderApp('/bullion/ledger-import');
    const input = await screen.findByLabelText('Ledger backup file');
    await userEvent.upload(input, new File([JSON.stringify(backup)], 'gold-ledger-backup-2026-12-10.json', { type: 'application/json' }));
    expect(await screen.findByText(/made 2026-12-10/)).toBeInTheDocument();
    await choose('Office', 'BKO · Bamako');

    await userEvent.click(screen.getByRole('button', { name: 'Check (preview)' }));
    expect(await screen.findByText('Choose the cash account for imported payments.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Import' })).toBeDisabled();
    expect(calls[0][1]).toMatchObject({ location_id: 3, accounts: { cash: null }, backup: { at: backup.at } });

    await choose('Cash account', 'BKO cash · XOF');
    await userEvent.click(screen.getByRole('button', { name: 'Check (preview)' }));
    expect(await screen.findByText(/No problem found/)).toBeInTheDocument();
    expect(screen.getByText('Kone Or')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Import' }));
    await waitFor(() => expect(calls.at(-1)).toMatchObject(['import', { location_id: 3, accounts: { cash: 9 } }]));
    expect(await screen.findByText(/^Imported\./)).toBeInTheDocument();
  });
});
