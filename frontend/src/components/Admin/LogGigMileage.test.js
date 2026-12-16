import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import LogGigMileage from './LogGigMileage';

test('logs only selected gigs and keeps failed routes available for retry', async () => {
  const onLogged = jest.fn();
  const originalFetch = global.fetch;
  global.fetch = jest.fn()
    .mockResolvedValueOnce({ ok: true, json: async () => [
      { id: 1, date: '2026-05-09', client: 'LaToya', location: 'First Venue' },
      { id: 2, date: '2026-05-10', client: 'Second client', location: 'Second Venue' },
      { id: 3, date: '2026-05-11', client: 'Third client', location: 'Third Venue' },
    ] })
    .mockResolvedValueOnce({ ok: true, json: async () => [
      { id: 1, status: 'logged', miles: 12 }, { id: 2, status: 'failed' },
    ] });
  try {
    render(<LogGigMileage apiUrl="" year={2026} onLogged={onLogged} />);
    fireEvent.click(screen.getByRole('button', { name: 'Log missing gig mileage' }));
    fireEvent.click(await screen.findByRole('checkbox', { name: /LaToya/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Second client/ }));
    fireEvent.change(screen.getByLabelText('Destination address for LaToya'), { target: { value: 'Corrected venue address' } });
    fireEvent.change(screen.getByLabelText('Starting address'), { target: { value: 'Trip origin' } });
    fireEvent.click(screen.getByRole('button', { name: 'Log 2 round trips' }));

    await waitFor(() => expect(onLogged).toHaveBeenCalledTimes(1));
    expect(JSON.parse(global.fetch.mock.calls[1][1].body)).toEqual({ gigIds: [1, 2], startAddress: 'Trip origin', destinations: { 1: 'Corrected venue address' } });
    expect(screen.queryByRole('checkbox', { name: /LaToya/ })).toBeNull();
    expect(screen.getByRole('checkbox', { name: /Second client/ }).checked).toBe(true);
    expect(screen.getByRole('checkbox', { name: /Third client/ }).checked).toBe(false);
  } finally {
    global.fetch = originalFetch;
  }
});
