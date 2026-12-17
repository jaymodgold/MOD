import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@/i18n';
import { SearchSelect, filterOptions, partyOptionsOf, NONE } from '@/components/search-select';

const parties = [
  { id: 1, name: 'Alpha Gold Trading', party_code: 'S-001', phone: '+223 70 11 22 33', city: 'Bamako' },
  { id: 2, name: 'Société Dubaï Métaux', party_code: 'C-002', phone: '+971 50 123 4567', city: 'Dubai' },
  { id: 3, name: 'Kayes Bijoux', party_code: 'C-003' },
];

function Harness({ onPick }) {
  const [v, setV] = useState('');
  return <SearchSelect id="p" value={v} onChange={(x) => (setV(x), onPick?.(x))} options={[{ value: NONE, label: 'Direct' }, ...partyOptionsOf(parties)]} placeholder="Pick a party" />;
}

describe('filterOptions', () => {
  const opts = partyOptionsOf(parties);
  it('matches name, code, phone and city, in any word order, ignoring case and accents', () => {
    expect(filterOptions(opts, 'gold alpha').map((o) => o.value)).toEqual(['1']);
    expect(filterOptions(opts, 'c-002').map((o) => o.value)).toEqual(['2']);
    expect(filterOptions(opts, '4567').map((o) => o.value)).toEqual(['2']);
    expect(filterOptions(opts, 'bamako').map((o) => o.value)).toEqual(['1']);
    expect(filterOptions(opts, 'societe dubai').map((o) => o.value)).toEqual(['2']);
  });
  it('returns everything for an empty search and nothing for no match', () => {
    expect(filterOptions(opts, '  ')).toHaveLength(3);
    expect(filterOptions(opts, 'zzz')).toHaveLength(0);
  });
});

describe('SearchSelect', () => {
  it('narrows the list as you type and picks with a click', async () => {
    const picked = [];
    render(<Harness onPick={(x) => picked.push(x)} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('combobox'));
    expect(screen.getAllByRole('option')).toHaveLength(4);
    await user.type(screen.getByLabelText('Search…'), 'kayes');
    expect(screen.getAllByRole('option')).toHaveLength(1);
    await user.click(screen.getByRole('option'));
    expect(picked).toEqual(['3']);
    expect(screen.getByRole('combobox')).toHaveTextContent('Kayes Bijoux (C-003)');
  });

  it('picks the first match with Enter and moves with the arrow keys', async () => {
    const picked = [];
    render(<Harness onPick={(x) => picked.push(x)} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('combobox'));
    await user.type(screen.getByLabelText('Search…'), 'c-00{ArrowDown}{Enter}');
    expect(picked).toEqual(['3']);
  });

  it('reports the "no choice" row as an empty value, and says when nothing matches', async () => {
    const picked = [];
    render(<Harness onPick={(x) => picked.push(x)} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('combobox'));
    await user.type(screen.getByLabelText('Search…'), 'qqq');
    expect(screen.getByText('Nothing found')).toBeInTheDocument();
    await user.clear(screen.getByLabelText('Search…'));
    await user.click(screen.getByRole('option', { name: 'Direct' }));
    expect(picked).toEqual(['']);
  });
});
