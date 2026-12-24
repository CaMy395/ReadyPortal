import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StaffRequests, AdminStaffRequests } from './StaffRequests';

const row = { id: 17, category: 'uniform', subject: 'Replacement shirt', details: 'Need a size large shirt.', priority: 'normal', status: 'submitted', response: '', requester_name: 'Test Staff', created_at: '2026-12-24T17:00:00Z' };
const response = data => Promise.resolve({ ok: true, json: async () => data });
afterEach(() => { jest.restoreAllMocks(); delete window.fetch; });

test('staff can submit and track a request without entering identity', async () => {
  window.fetch = jest.fn().mockImplementation((url, options) => options?.method === 'POST' ? response({ request: row }) : response({ requests: [] }));
  render(<StaffRequests />);
  await screen.findByText('No requests yet.');
  fireEvent.change(screen.getByLabelText('Request type'), { target: { value: 'uniform' } });
  fireEvent.change(screen.getByLabelText('Subject'), { target: { value: row.subject } });
  fireEvent.change(screen.getByLabelText('Details'), { target: { value: row.details } });
  fireEvent.click(screen.getByRole('button', { name: 'Submit request' }));
  await screen.findByText('Request #17 submitted. You can track its status below.');
  expect(screen.getByRole('heading',{name: row.subject})).toBeInTheDocument();
  const payload = JSON.parse(window.fetch.mock.calls.find(([,opts]) => opts?.method === 'POST')[1].body);
  expect(payload).toEqual({ category: 'uniform', subject: row.subject, details: row.details, priority: 'normal', needed_by: '' });
});

test('management can resolve a request and find it in history', async () => {
  window.fetch = jest.fn().mockImplementation((url, options) => options?.method === 'PATCH' ? response({ request: { ...row, status: 'resolved', response: 'Ready to collect.' } }) : response({ requests: [row] }));
  render(<AdminStaffRequests />);
  await screen.findByRole('heading', { name: row.subject });
  fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'resolved' } });
  fireEvent.change(screen.getByLabelText('Response visible to staff'), { target: { value: 'Ready to collect.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save update' }));
  await screen.findByText('0 open requests');
  expect(screen.queryByRole('heading', { name: row.subject })).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Filter'), { target: { value: 'all' } });
  await screen.findByRole('heading', { name: row.subject });
  expect(screen.getByLabelText('Response visible to staff')).toHaveValue('Ready to collect.');
  await waitFor(() => expect(window.fetch).toHaveBeenCalledWith(expect.stringContaining('/admin/17'), expect.objectContaining({ method: 'PATCH' })));
});
