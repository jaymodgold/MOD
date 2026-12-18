import { describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderApp } from './render';

// B24: create a reception from an image. Only the bars (weight and carat) are read and filled; nothing is saved
// until Save.

const user = (perms) => ({
  id: 1, username: 'u', firstName: 'Ada', lastName: 'Admin', mustChangePassword: false,
  location: { id: 3, code: 'BKO', name: 'Bamako', bullion_inventory_only: false },
  roles: [{ code: 'INVENTORY_MANAGER', module: 'all' }], modules: ['bullion'],
  access: { bullion: { roles: ['INVENTORY_MANAGER'], permissions: ['dashboard.view', 'parties.view', ...perms], scope: { type: 'location' } } },
});
const manager = user(['bullion.reception.view', 'bullion.reception.manage']);
const parties = [{ id: 5, party_code: 'P-00005', name: 'Emirates Bullion', approval_status: 'approved' }];
const draft = (over = {}) => ({
  pieces: [
    { weight: '568.04', karat: '22.5', uncertain: false },
    { weight: '203.77', karat: '22.6', uncertain: true },
  ],
  stated_total_weight_g: '771.81',
  warnings: [{ code: 'TOTAL_MISMATCH', message: 'The bars add up to 771.81 g but the paper states 770 g. Check the weights.' }],
  ...over,
});

function setup(over = {}) {
  const calls = [];
  mockApi({
    'GET /auth/me': () => [200, { user: manager }],
    'GET /approvals/counts': () => [200, { data: { inbox: 0, returned: 0 } }],
    'GET /parties?status=active&page_size=200': () => [200, { data: parties }],
    'GET /agents?status=active&page_size=200': () => [200, { data: [] }],
    'POST /bullion/receptions/read-image': (b) => (calls.push(['read', b.getAll('files').map((f) => f.name)]), [200, { data: draft() }]),
    'POST /bullion/receptions': (b) => (calls.push(['create', b]), [201, { data: { id: 8, reception_no: 'BKO-RC-2026-00009', items: [] } }]),
    'GET /bullion/receptions/8': () => [200, { data: { id: 8, reception_no: 'BKO-RC-2026-00009', metal: 'gold', entry_type: 'purchase', status: 'received', received_at: '2026-12-09T12:00:00Z', location: { id: 3, code: 'BKO', name: 'Bamako' }, party: parties[0], agent: null, received_by: { id: 1, first_name: 'Ada', last_name: 'Admin' }, approval_request: null, items: [] } }],
    'GET /attachments?table_name=bullion_reception&record_id=8': () => [200, { data: [] }],
    'POST /attachments': (b) => (calls.push(['upload', b.get('file').name]), [201, { data: {} }]),
    ...over,
  });
  return calls;
}
const picture = (name = 'invoice.png') => new File([new Uint8Array(50)], name, { type: 'image/png' });

describe('create a reception from an image', () => {
  it('reads the picture, shows only the bars, fills only the bars and saves them with the image attached', async () => {
    const calls = setup();
    renderApp('/bullion/reception/new');
    const ue = userEvent.setup();
    await ue.click(await screen.findByRole('button', { name: /Create from image/ }));
    await ue.upload(await screen.findByLabelText('Choose images'), picture());
    await ue.click(screen.getByRole('button', { name: 'Read the images' }));
    await waitFor(() => expect(calls[0]).toEqual(['read', ['invoice.png']]));

    // the review: the bars and the doubts, nothing else
    expect(await screen.findByText('Check what was read')).toBeInTheDocument();
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Ref', 'Weight (g)', 'Carat']);
    expect(within(dialog).queryByText('Density')).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('combobox')).not.toBeInTheDocument(); // no supplier to pick
    expect(within(dialog).getByText(/paper states 770 g/)).toBeInTheDocument();
    await ue.click(within(dialog).getByRole('button', { name: 'Fill the bars' }));

    // only the bars are filled; the unsure one is marked; nothing is saved yet
    expect(await screen.findByText(/Filled from the image/)).toBeInTheDocument();
    expect(screen.getByLabelText('Weight (g) Barre 1')).toHaveValue('568.04');
    expect(screen.getByLabelText('Carat Barre 2')).toHaveValue('22.6');
    expect(screen.getAllByRole('img', { name: 'Check this bar' })).toHaveLength(1);
    expect(screen.getByLabelText('Remarks')).toHaveValue('');
    expect(screen.getByRole('combobox', { name: 'Supplier/customer' })).toHaveTextContent('Choose');
    expect(calls.some((c) => c[0] === 'create')).toBe(false);

    // the user picks the supplier and saves: the items carry only weight and carat
    await ue.click(screen.getByRole('combobox', { name: 'Supplier/customer' }));
    await ue.click(await screen.findByRole('option', { name: /Emirates Bullion/ }));
    await ue.click(screen.getByRole('button', { name: 'Save reception' }));
    await waitFor(() => expect(calls.find((c) => c[0] === 'create')).toBeTruthy());
    const body = calls.find((c) => c[0] === 'create')[1];
    expect(body.party_id).toBe(5);
    expect(body.items).toEqual([
      { item_type: 'bar', declared_gross_weight_g: '568.04', declared_karat: '22.5' },
      { item_type: 'bar', declared_gross_weight_g: '203.77', declared_karat: '22.6' },
    ]);
    await waitFor(() => expect(calls).toContainEqual(['upload', 'invoice.png']));
  });

  it('a missing carat takes the agreed carat if one is typed; editing a weight clears the mark', async () => {
    const calls = setup({ 'POST /bullion/receptions/read-image': () => [200, { data: draft({ pieces: [{ weight: '100', karat: null, uncertain: false }, { weight: '203.77', karat: '22.6', uncertain: true }], warnings: [] }) }] });
    renderApp('/bullion/reception/new');
    const ue = userEvent.setup();
    await ue.type(await screen.findByLabelText('Agreed carat'), '22');
    await ue.click(await screen.findByRole('button', { name: /Create from image/ }));
    await ue.upload(await screen.findByLabelText('Choose images'), picture());
    await ue.click(screen.getByRole('button', { name: 'Read the images' }));
    await ue.click(await screen.findByRole('button', { name: 'Fill the bars' }));
    expect(await screen.findByLabelText('Carat Barre 1')).toHaveValue('22');
    const w2 = screen.getByLabelText('Weight (g) Barre 2');
    await ue.clear(w2);
    await ue.type(w2, '203.8');
    expect(screen.queryByRole('img', { name: 'Check this bar' })).not.toBeInTheDocument();
    expect(calls.some((c) => c[0] === 'create')).toBe(false);
  });

  it('shows the plain message when reading is not switched on, and lets the user go back', async () => {
    setup({ 'POST /bullion/receptions/read-image': () => [503, { error: { code: 'AI_NOT_CONFIGURED', message: 'Reading images is not switched on yet: the Claude API key is missing on the server.' } }] });
    renderApp('/bullion/reception/new');
    const ue = userEvent.setup();
    await ue.click(await screen.findByRole('button', { name: /Create from image/ }));
    await ue.upload(await screen.findByLabelText('Choose images'), picture());
    await ue.click(screen.getByRole('button', { name: 'Read the images' }));
    expect(await screen.findByText(/not switched on yet/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Read the images' })).toBeInTheDocument();
  });
});

describe('pasting a picture', () => {
  const clip = (...files) => ({ clipboardData: { files, items: [], getData: () => '' } });

  it('Ctrl+V of a screenshot on a new reception opens Create from image with it', async () => {
    const calls = setup();
    renderApp('/bullion/reception/new');
    await screen.findByRole('heading', { name: 'New reception' });
    fireEvent.paste(document, clip(picture('image.png')));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/^pasted-.*\.png$/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Ctrl\+V/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Read the images' }));
    await waitFor(() => expect(calls[0][0]).toBe('read'));
    expect(calls[0][1]).toHaveLength(1);
    expect(calls[0][1][0]).toMatch(/^pasted-.*\.png$/);
  });

  it('pasting inside the dialog adds more pictures; text, other files and a paste after the reading are ignored', async () => {
    setup();
    renderApp('/bullion/reception/new');
    const ue = userEvent.setup();
    await ue.click(await screen.findByRole('button', { name: /Create from image/ }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.paste(document, clip(picture('a.png')));
    fireEvent.paste(document, clip(picture('b.png')));
    fireEvent.paste(document, clip(new File(['x'], 'notes.txt', { type: 'text/plain' })));
    fireEvent.paste(document, { clipboardData: { files: [], items: [], getData: () => 'just some text' } });
    await waitFor(() => expect(within(dialog).getAllByText(/^pasted-/)).toHaveLength(2));
    await ue.click(within(dialog).getByRole('button', { name: 'Read the images' }));
    await screen.findByText('Check what was read');
    fireEvent.paste(document, clip(picture('late.png')));
    expect(screen.queryByText(/pasted-.*\.png/)).not.toBeInTheDocument();
  });

  it('reads a picture offered as a clipboard item when the files list is empty', async () => {
    const calls = setup();
    renderApp('/bullion/reception/new');
    await screen.findByRole('heading', { name: 'New reception' });
    const f = picture('x.png');
    fireEvent.paste(document, { clipboardData: { files: [], items: [{ kind: 'file', type: 'image/png', getAsFile: () => f }], getData: () => '' } });
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Read the images' }));
    await waitFor(() => expect(calls[0][0]).toBe('read'));
  });
});
