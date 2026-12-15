import { describe, expect, it } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderApp } from './render';

// Top-bar search (Stitch "Search…"): looks up the module's records and opens the one picked.

const me = {
  id: 1, username: 'a', firstName: 'Ada', lastName: 'Admin', mustChangePassword: false, location: null,
  roles: [{ code: 'ADMIN', module: 'all' }], modules: ['bullion'],
  access: { bullion: { roles: ['ADMIN'], permissions: ['dashboard.view', 'bullion.reception.view', 'parties.view'], scope: { type: 'all' } } },
};

describe('global search', () => {
  it('finds a reception by number and opens it', async () => {
    const fetchMock = mockApi({
      'GET /auth/me': () => [200, { user: me }],
      'GET /approvals/counts': () => [200, { data: { inbox: 0, returned: 0 } }],
      'GET /dashboard/overview?module=bullion': () => [200, { data: { date: '2026-12-14', rates: null, unfixed: null, payments_due: null, cash: null, approvals: null, stock: null } }],
      'GET /bullion/receptions?search=RC-2026&page_size=5': () => [200, { total: 1, data: [{ id: 7, reception_no: 'BKO-RC-2026-00007', party: { name: 'Diallo & Fils' } }] }],
      'GET /parties?search=RC-2026&page_size=5': () => [200, { total: 0, data: [] }],
      'GET /bullion/receptions/7': () => [404, { error: { code: 'NOT_FOUND', message: 'x' } }],
    });
    renderApp('/bullion/dashboard');
    await userEvent.type(await screen.findByRole('combobox', { name: 'Search' }), 'RC-2026');
    const hit = await screen.findByRole('option', { name: /BKO-RC-2026-00007/ });
    expect(hit).toHaveTextContent('Diallo & Fils');
    expect(hit).toHaveTextContent('Reception');
    await userEvent.keyboard('{Enter}');
    // the reception page opens and asks for reception 7
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => url === '/api/bullion/receptions/7')).toBe(true));
  });
});
