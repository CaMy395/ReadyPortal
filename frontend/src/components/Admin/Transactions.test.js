import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { Transactions } from './Transactions';

beforeEach(() => {
  window.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => [] });
});

test('Plaid remains discoverable before any bank is linked', async () => {
  render(<Transactions />);
  expect(screen.getByRole('heading', { name: 'Plaid Bank Connections' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Connect bank with Plaid' })).toBeTruthy();
  expect(await screen.findByText('No bank is connected yet.')).toBeTruthy();
});

test('failed bank requests show a retry instead of claiming there are no connections', async () => {
  window.fetch.mockImplementation(async url => ({
    ok: !url.includes('/api/plaid/'), json: async () => [],
  }));
  jest.spyOn(console, 'error').mockImplementation(() => {});
  render(<Transactions />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Failed to load connected bank data');
  expect(screen.queryByText('No bank is connected yet.')).toBeNull();
  window.fetch.mockResolvedValue({ ok: true, json: async () => [] });
  fireEvent.click(screen.getByRole('button', { name: 'Retry bank connections' }));
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  expect(await screen.findByText('No bank is connected yet.')).toBeTruthy();
  console.error.mockRestore();
});

test('exports matching credits from the full synced history', async () => {
  const credits = [
    { transaction_id: 'credit', transaction_date: '2025-12-30', account_id: 'checking', amount: -37.44 },
    { transaction_id: 'debit', transaction_date: '2025-12-30', account_id: 'checking', amount: 12 },
    { transaction_id: 'older', transaction_date: '2025-12-29', account_id: 'checking', amount: -20 },
    { transaction_id: 'other-account', transaction_date: '2025-12-30', account_id: 'savings', amount: -30 },
  ];
  window.fetch.mockImplementation(async url => ({
    ok: true,
    json: async () => url.includes('export=true') ? credits : url.endsWith('/items')
      ? [{ item_id: 'bank', institution_name: 'Bank', accounts: [{ account_id: 'checking', name: 'Checking' }] }]
      : [],
  }));
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  URL.createObjectURL = jest.fn(() => 'blob:test');
  URL.revokeObjectURL = jest.fn();
  const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  try {
    render(<Transactions />);
    await screen.findByRole('option', { name: 'Bank · Checking' });
    fireEvent.change(screen.getByLabelText('Account'), { target: { value: 'checking' } });
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2025-12-30' } });
    fireEvent.change(screen.getByLabelText('Show transactions'), { target: { value: 'in' } });
    fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
    expect(await screen.findByText('Exported 1 transactions.')).toBeTruthy();
    const csv = await new Promise(resolve => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.readAsText(URL.createObjectURL.mock.calls[0][0]);
    });
    expect(csv).toContain(',-37.44,');
    expect(csv).toMatch(/,credit$/);
    expect(click).toHaveBeenCalledTimes(1);
  } finally {
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
    click.mockRestore();
  }
});
