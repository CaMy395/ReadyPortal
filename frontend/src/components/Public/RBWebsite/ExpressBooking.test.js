import React from 'react';
import { render,screen,fireEvent } from '@testing-library/react';
import ExpressBooking from './ExpressBooking';
import { draftFor } from '../../Admin/ExpressAdmin';

const services=[{name:'Bartender',qty:2}];
test('completed staffing starts a new request without reusing the original date',()=>{
  const client={phone:'5551234567',express:{business:'Venue',address:'Main St',requests:[],previous:[{date:'2026-01-01',start:'17:00',services}]}};
  render(<ExpressBooking token="test" client={client} past={[]} />);
  fireEvent.click(screen.getByText(/2026-01-01/));
  expect(screen.getByLabelText('Event address').value).toBe('Main St');
  expect(screen.getByLabelText('Event date').value).toBe('');
  expect(screen.getByLabelText('Start (ET)').value).toBe('17:00');
  expect(screen.getByLabelText('Bartender quantity').value).toBe('2');
});

test('only approved Elegance drafts apply the staffing rates',()=>{
  const row={details:{guests:80,start:'20:00',end:'01:00',services}};
  expect(draftFor(row).items.map(i=>i.amount)).toEqual([400,110]);
  expect(draftFor({...row,elegance:true}).items.map(i=>i.amount)).toEqual([340,70]);
});
