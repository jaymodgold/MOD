import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DateInput } from '@/components/date-input';
import { isoToText, textToIso } from '@/lib/date-text';
import { dateTime, longDate, shortDate } from '@/lib/format';

describe('date helpers', () => {
  it('turns ISO into day/month/year and back, refusing dates that do not exist', () => {
    expect(isoToText('2026-12-19')).toBe('19/12/2026');
    expect(isoToText('2026-12-19T14:30', true)).toBe('19/12/2026 14:30');
    expect(isoToText('')).toBe('');
    expect(textToIso('19/12/2026')).toBe('2026-12-19');
    expect(textToIso('19/12/2026 14:30', true)).toBe('2026-12-19T14:30');
    expect(textToIso('31/02/2026')).toBeNull();
    expect(textToIso('19/12/26')).toBeNull();
    expect(textToIso('19/12/2026 24:00', true)).toBeNull();
  });

  it('shows dates day/month/year everywhere', () => {
    expect(shortDate('2026-12-05T10:00:00')).toBe('05/12/2026');
    expect(dateTime('2026-12-05T09:07:00')).toBe('05/12/2026 09:07');
    expect(longDate('2026-12-19T12:00:00')).toMatch(/19 December 2026/);
  });
});

function Box({ time, start = '' }) {
  const [v, setV] = useState(start);
  return (
    <>
      <DateInput aria-label="when" time={time} value={v} onChange={(e) => setV(e.target.value)} />
      <output data-testid="iso">{v}</output>
    </>
  );
}

describe('DateInput', () => {
  it('writes the slashes itself and gives the ISO value once the date is complete', async () => {
    render(<Box />);
    const box = screen.getByLabelText('when');
    await userEvent.type(box, '19122026');
    expect(box).toHaveValue('19/12/2026');
    expect(screen.getByTestId('iso')).toHaveTextContent('2026-12-19');
    await userEvent.clear(box);
    expect(screen.getByTestId('iso')).toHaveTextContent('');
    await userEvent.type(box, '3102');
    expect(box).toHaveValue('31/02');
    expect(screen.getByTestId('iso')).toHaveTextContent('');
  });

  it('starts from a given value and handles the time', async () => {
    render(<Box time start="2026-12-19T14:30" />);
    const box = screen.getByLabelText('when');
    expect(box).toHaveValue('19/12/2026 14:30');
    await userEvent.clear(box);
    await userEvent.type(box, '050120260905');
    expect(box).toHaveValue('05/01/2026 09:05');
    expect(screen.getByTestId('iso')).toHaveTextContent('2026-01-05T09:05');
  });
});
