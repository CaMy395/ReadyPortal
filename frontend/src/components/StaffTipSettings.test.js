import React from 'react';
import {render,screen,fireEvent,waitFor} from '@testing-library/react';
import StaffTipSettings from './StaffTipSettings';

const response=data=>({ok:true,json:async()=>data});
const originalFetch=global.fetch;
beforeEach(()=>{localStorage.setItem('internalAuthToken','mock-token');});
afterEach(()=>{global.fetch=originalFetch;localStorage.clear();});
test('staff consent is optional and a submitted tip account awaits approval',async()=>{
  global.fetch=jest.fn().mockResolvedValueOnce(response({profile:null})).mockResolvedValueOnce(response({profile:{status:'pending',ref:'sample',cash_app:'SampleTip',venmo:'',revision:1}}));
  render(<StaffTipSettings/>);
  const ref=await screen.findByLabelText('My QR referral name or link');
  fireEvent.change(ref,{target:{value:'sample'}});
  fireEvent.change(screen.getByLabelText('Cash App $Cashtag (optional)'),{target:{value:'$SampleTip'}});
  const button=screen.getByRole('button',{name:'Connect my QR & tip links'});
  expect(button.disabled).toBe(true);
  const check=screen.getByRole('checkbox');
  expect(check.checked).toBe(false);fireEvent.click(check);fireEvent.click(button);
  await waitFor(()=>expect(screen.getByText('Status: Awaiting QR pairing')).toBeTruthy());
  expect(global.fetch.mock.calls[1][1].body).toBe(JSON.stringify({ref:'sample',cashApp:'$SampleTip',venmo:'',publicConsent:true}));
  expect(global.fetch.mock.calls[1][1].headers.Authorization).toBe('Bearer mock-token');
});
test('a staff member can immediately remove public tip links',async()=>{
  global.fetch=jest.fn().mockResolvedValueOnce(response({profile:{status:'approved',ref:'sample',cash_app:'SampleTip',venmo:'',revision:1}}))
    .mockResolvedValueOnce(response({profile:{status:'approved',ref:'sample',cash_app:'',venmo:'',revision:2}}));
  render(<StaffTipSettings/>);
  expect(await screen.findByText('Status: Live')).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Disable personal tips'}));
  expect(await screen.findByText('Status: QR linked · tips off')).toBeTruthy();
  expect(global.fetch.mock.calls[1][1].method).toBe('DELETE');
});
