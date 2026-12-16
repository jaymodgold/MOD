import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '../i18n';
import { parseSlip } from '../pages/reception/paste';
import { BarsEditor } from '../pages/reception/bars';
import { parseResults, toResults } from '../pages/lab/import';
import { mockApi, renderApp } from './render';

// B14: weigh-slip paste on reception bars, and lab results imported into a sent lot.

describe('parseSlip', () => {
  it('reads weight and carat from tabs, semicolons or spaces, with comma decimals', () => {
    const { rows } = parseSlip('Weight\tCarat\n1000,50\t22\n999.8;21,6\n  1001,2 g  \n\n', '22');
    expect(rows).toEqual([
      { line: 2, weight: '1000.50', karat: '22' },
      { line: 3, weight: '999.8', karat: '21.6' },
      { line: 4, weight: '1001.2', karat: '22' },
    ]);
  });

  it('with one carat for the reception, a carat on the line is ignored', () => {
    const { rows } = parseSlip('1000,5\t21.6\n500', '22', true);
    expect(rows).toEqual([
      { line: 1, weight: '1000.5', karat: '22' },
      { line: 2, weight: '500', karat: '22' },
    ]);
  });

  it('flags bad weights and carats, and a missing carat without an agreed one', () => {
    const { rows } = parseSlip('12.3456\t22\n500\t25\n500');
    expect(rows.map((r) => r.error)).toEqual(['weight', 'karat', 'karat']);
  });
});

describe('parseResults', () => {
  const item = (id, extra = {}) => ({ id: 100 + id, line_no: id, piece: { line_no: id }, reception: { reception_no: 'BKO-RC-2026-00001' }, stock: null, report: null, ...extra });
  const items = [item(1), item(2), item(3, { report: { id: 1 } }), { id: 104, line_no: 4, piece: null, reception: null, stock: { stock_code: 'STK-9' }, report: null }];

  it('matches by line no, reception no/bar or stock code, and reports problems', () => {
    const rows = parseResults('Bar\tLab ref\tPurity\nBKO-RC-2026-00001/2\tL-2\t916,5\t1\n1\tL-1\t995\n3\tL-3\t990\nstk-9\tL-9\t1000.5\n9\tL-0\t900\n2\tL-2b\t900', items);
    expect(rows.map((r) => r.error ?? r.item.id)).toEqual([102, 101, 'hasResult', 'ppt', 'unmatched', 'duplicate']);
    expect(toResults(rows)).toEqual([
      { item_id: 102, lab_ref: 'L-2', purity_ppt: '916.5', certificate_page: 1 },
      { item_id: 101, lab_ref: 'L-1', purity_ppt: '995', certificate_page: null },
    ]);
  });

  it('fills the bars without a result in order', () => {
    const rows = parseResults('L-1 995\nL-2 990 2\nL-4 999\nL-5 999', items, { byOrder: true });
    expect(rows.map((r) => r.error ?? r.item.id)).toEqual([101, 102, 104, 'tooMany']);
  });
});

function Bars() {
  const [rows, setRows] = useState([{ key: 'a', weight: '', karat: '22' }]);
  return (
    <>
      <BarsEditor rows={rows} onChange={setRows} defaultKarat="22" />
      <output data-testid="rows">{JSON.stringify(rows.map((r) => [r.weight, r.karat]))}</output>
    </>
  );
}

describe('weigh-slip paste', () => {
  it('previews pasted rows and adds the good ones in place of the blank bar', async () => {
    render(<Bars />);
    await userEvent.click(screen.getByRole('button', { name: 'Paste rows' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'Add 0 bars' })).toBeDisabled();
    await userEvent.click(within(dialog).getByLabelText('Rows'));
    // The reception has one carat (22 K): a carat on a line is ignored, only the weight is read.
    await userEvent.paste('1000,5\t21.6\n500\n12.3456');
    expect(within(dialog).getByText('3 lines read')).toBeInTheDocument();
    expect(within(dialog).getByText(/1 with a problem/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add 2 bars' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByTestId('rows')).toHaveTextContent('[["1000.5","22"],["500","22"]]');
  });
});

describe('lab results import', () => {
  const me = {
    id: 1, username: 'u', firstName: 'Ada', lastName: 'Admin', mustChangePassword: false,
    location: { id: 3, code: 'BKO', name: 'Bamako', bullion_inventory_only: false },
    roles: [{ code: 'INVENTORY_MANAGER', module: 'all' }], modules: ['bullion'],
    access: { bullion: { roles: ['INVENTORY_MANAGER'], permissions: ['dashboard.view', 'bullion.reception.view', 'bullion.reception.manage'], scope: { type: 'location' } } },
  };
  const lotItem = (id, extra = {}) => ({
    id: 100 + id, line_no: id, reception_item_id: id, inventory_id: null, lab_report_id: null,
    piece: { id, line_no: id, item_type: 'bar', status: 'in_lab', declared_gross_weight_g: '500', declared_karat: '22' },
    reception: { id: 7, reception_no: 'BKO-RC-2026-00001', party: { id: 5, party_code: 'P-00005', name: 'Emirates Bullion' } }, stock: null, report: null, ...extra,
  });
  const lot = (items) => ({
    id: 9, lot_no: 'BKO-LOT-2026-00001', lot_type: 'lot', metal: 'gold', status: 'sent', sent_at: '2026-12-11T10:00:00Z', created_at: '2026-12-11T09:30:00Z',
    remarks: null, cancel_reason: null, location: { id: 3, code: 'BKO', name: 'Bamako' }, lab: { id: 1, code: 'SGS', name: 'SGS Bamako' }, items,
  });
  const report = (id, ref) => ({ report: { id, report_no: `BKO-LAB-2026-0000${id}`, lab_ref: ref, purity_ppt: '995', purity_pct: '99.5', fine_weight_g: '497.5', certificate_attachment_id: 55, certificate_page: 1 } });

  it('matches pasted rows to bars, blocks errors, then saves all in one call', async () => {
    const calls = [];
    mockApi({
      'GET /auth/me': () => [200, { user: me }],
      'GET /approvals/counts': () => [200, { data: { inbox: 0, returned: 0 } }],
      'GET /bullion/lab/lots/9': () => [200, { data: lot([lotItem(1), lotItem(2)]) }],
      'GET /attachments?table_name=bullion_lab_lot&record_id=9': () => [200, { data: [{ id: 55, file_name: 'sgs-certificate.pdf', mime_type: 'application/pdf', size_bytes: 1000, uploaded_at: '2026-12-11T11:00:00Z', uploaded_by: null }] }],
      'POST /bullion/lab/lots/9/results': (b) => (calls.push(b), [201, { data: { lot: lot([lotItem(1, report(1, 'L-1')), lotItem(2, report(2, 'L-2'))]), report_ids: [1, 2] } }]),
    });
    renderApp('/bullion/lab/lots/9');
    await screen.findByRole('heading', { name: 'BKO-LOT-2026-00001' });
    await userEvent.click(screen.getByLabelText('Certificate file'));
    await userEvent.click(await screen.findByRole('option', { name: 'sgs-certificate.pdf' }));
    await userEvent.click(screen.getByRole('button', { name: 'Import results' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/sgs-certificate\.pdf/)).toBeInTheDocument();
    const box = within(dialog).getByLabelText('Rows');
    await userEvent.click(box);
    await userEvent.paste('1\tL-1\t995\t1\n5\tL-5\t995');
    expect(within(dialog).getByText(/no such bar/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Save 1 result' })).toBeDisabled();
    await userEvent.clear(box);
    await userEvent.click(within(dialog).getByLabelText('Rows are in lot order (no bar column)'));
    await userEvent.click(box);
    await userEvent.paste('L-1\t995\t1\nL-2\t995\t1');
    expect(within(dialog).getByText('2 bars matched')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save 2 results' }));
    await waitFor(() =>
      expect(calls).toEqual([
        {
          test_method: 'fire_assay', certificate_attachment_id: 55,
          results: [
            { item_id: 101, lab_ref: 'L-1', purity_ppt: '995', certificate_page: 1 },
            { item_id: 102, lab_ref: 'L-2', purity_ppt: '995', certificate_page: 1 },
          ],
        },
      ]),
    );
    expect(await screen.findByText('L-2')).toBeInTheDocument();
  });
});
