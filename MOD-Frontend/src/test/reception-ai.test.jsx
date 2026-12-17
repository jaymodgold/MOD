import { describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderApp } from './render';

// B24: create a reception from an image — the reading fills the form; nothing is saved until Save.

const user = (perms) => ({
  id: 1, username: 'u', firstName: 'Ada', lastName: 'Admin', mustChangePassword: false,
  location: { id: 3, code: 'BKO', name: 'Bamako', bullion_inventory_only: false },
  roles: [{ code: 'INVENTORY_MANAGER', module: 'all' }], modules: ['bullion'],
  access: { bullion: { roles: ['INVENTORY_MANAGER'], permissions: ['dashboard.view', 'parties.view', ...perms], scope: { type: 'location' } } },
});
const manager = user(['bullion.reception.view', 'bullion.reception.manage']);
const parties = [
  { id: 5, party_code: 'P-00005', name: 'Emirates Bullion', approval_status: 'approved' },
  { id: 6, party_code: 'P-00006', name: 'Dansoko Malle', approval_status: 'approved' },
];
const draft = (over = {}) => ({
  document_kind: 'supplier_invoice', document_date: '2026-12-09', document_number: '00-2026 1050', transaction_label: 'VENTE', issuer_name: 'DJANKIMBA GOLD',
  source_reference: 'DJANKIMBA GOLD VENTE 00-2026 1050', party_name: 'dansoko malle', party_phone: null, party_matches: [{ id: 6, name: 'Dansoko Malle', party_code: 'P-00006', score: 1 }],
  delivered_by_name: null, metal: 'gold', agreed_karat: null, agreed_purity_ppt: null, stated_bar_count: 2, stated_total_weight_g: '771.81', stated_total_pure_weight_g: null, stated_total_eaux_g: '41.77',
  pieces: [
    { ref: 'Barre 1', weight: '568.04', karat: '22.5', pure_weight_g: null, eaux_g: '30.76', water_weight_g: '537.28', density: '18.4668', uncertain: false, note: null },
    { ref: 'Barre 2', weight: '203.77', karat: '22.6', pure_weight_g: null, eaux_g: '11.01', water_weight_g: '192.76', density: '18.5077', uncertain: true, note: 'second digit unclear' },
  ],
  notes: 'Base 73 600; Montant total 53 317 379,71', warnings: [{ code: 'TOTAL_MISMATCH', message: 'The bars add up to 771.81 g but the paper states 770 g. Check the figures.' }], ...over,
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
    'GET /bullion/receptions/8': () => [200, { data: { id: 8, reception_no: 'BKO-RC-2026-00009', metal: 'gold', entry_type: 'purchase', status: 'received', received_at: '2026-12-09T12:00:00Z', location: { id: 3, code: 'BKO', name: 'Bamako' }, party: parties[1], agent: null, received_by: { id: 1, first_name: 'Ada', last_name: 'Admin' }, approval_request: null, items: [] } }],
    'GET /attachments?table_name=bullion_reception&record_id=8': () => [200, { data: [] }],
    'POST /attachments': (b) => (calls.push(['upload', b.get('file').name]), [201, { data: {} }]),
    ...over,
  });
  return calls;
}
const picture = (name = 'invoice.png') => new File([new Uint8Array(50)], name, { type: 'image/png' });

describe('create a reception from an image', () => {
  it('reads the picture, fills the form for checking, and saves bars with water weight and density, with the image attached', async () => {
    const calls = setup();
    renderApp('/bullion/reception/new');
    const ue = userEvent.setup();
    await ue.click(await screen.findByRole('button', { name: /Create from image/ }));
    await ue.upload(await screen.findByLabelText('Choose images'), picture());
    await ue.click(screen.getByRole('button', { name: 'Read the images' }));
    await waitFor(() => expect(calls[0]).toEqual(['read', ['invoice.png']]));

    // the review: the matched supplier is already picked, doubts are shown
    expect(await screen.findByText('Check what was read')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: /Supplier|Dansoko/ })).toBeInTheDocument();
    expect(screen.getByText(/paper states 770 g/)).toBeInTheDocument();
    await ue.click(screen.getByRole('button', { name: 'Fill the reception' }));

    // the form is filled, the unsure bar is marked, nothing is saved yet
    expect(await screen.findByText(/Filled from the image/)).toBeInTheDocument();
    expect(screen.getByLabelText('Weight (g) Barre 1')).toHaveValue('568.04');
    expect(screen.getByLabelText('Carat Barre 2')).toHaveValue('22.6');
    expect(screen.getAllByRole('img', { name: 'Check this bar' })).toHaveLength(1);
    expect(screen.getByLabelText('Remarks')).toHaveValue('Read from: DJANKIMBA GOLD VENTE 00-2026 1050');
    expect(screen.getByLabelText('Received date & time')).toHaveValue('2026-12-09T12:00');
    expect(calls.some((c) => c[0] === 'create')).toBe(false);

    await ue.click(screen.getByRole('button', { name: 'Save reception' }));
    await waitFor(() => expect(calls.find((c) => c[0] === 'create')).toBeTruthy());
    const body = calls.find((c) => c[0] === 'create')[1];
    expect(body.party_id).toBe(6);
    expect(body.items).toEqual([
      { item_type: 'bar', declared_gross_weight_g: '568.04', declared_karat: '22.5', declared_water_weight_g: '537.28', declared_density: '18.4668' },
      { item_type: 'bar', declared_gross_weight_g: '203.77', declared_karat: '22.6', declared_water_weight_g: '192.76', declared_density: '18.5077' },
    ]);
    await waitFor(() => expect(calls).toContainEqual(['upload', 'invoice.png']));
  });

  it('editing a weight by hand drops the water weight and density read for the old weight and clears the mark', async () => {
    const calls = setup();
    renderApp('/bullion/reception/new');
    const ue = userEvent.setup();
    await ue.click(await screen.findByRole('button', { name: /Create from image/ }));
    await ue.upload(await screen.findByLabelText('Choose images'), picture());
    await ue.click(screen.getByRole('button', { name: 'Read the images' }));
    await ue.click(await screen.findByRole('button', { name: 'Fill the reception' }));
    const w2 = await screen.findByLabelText('Weight (g) Barre 2');
    await ue.clear(w2);
    await ue.type(w2, '203.8');
    expect(screen.queryByRole('img', { name: 'Check this bar' })).not.toBeInTheDocument();
    await ue.click(screen.getByRole('button', { name: 'Save reception' }));
    await waitFor(() => expect(calls.find((c) => c[0] === 'create')).toBeTruthy());
    const items = calls.find((c) => c[0] === 'create')[1].items;
    expect(items[1]).toEqual({ item_type: 'bar', declared_gross_weight_g: '203.8', declared_karat: '22.6' });
    expect(items[0].declared_density).toBe('18.4668');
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

  it('with no matching supplier the user picks one from the list', async () => {
    setup({ 'POST /bullion/receptions/read-image': () => [200, { data: draft({ party_matches: [], warnings: [] }) }] });
    renderApp('/bullion/reception/new');
    const ue = userEvent.setup();
    await ue.click(await screen.findByRole('button', { name: /Create from image/ }));
    await ue.upload(await screen.findByLabelText('Choose images'), picture());
    await ue.click(screen.getByRole('button', { name: 'Read the images' }));
    expect(await screen.findByText(/No match found/)).toBeInTheDocument();
    const dialog = screen.getByRole('dialog');
    await ue.click(within(dialog).getByRole('combobox'));
    await ue.click(await screen.findByRole('option', { name: /Emirates Bullion/ }));
    await ue.click(screen.getByRole('button', { name: 'Fill the reception' }));
    await screen.findByText(/Filled from the image/);
    expect(screen.getByRole('combobox', { name: 'Supplier/customer' })).toHaveTextContent('Emirates Bullion');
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
