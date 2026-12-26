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
  expect(global.fetch.mock.calls[1][1].body).toBe(JSON.stringify({ref:'sample',cashApp:'$SampleTip',venmo:'',zelleContact:'',zelleConsent:false,publicConsent:true}));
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

test('Zelle requires separate opt-in and can be the only tip method after pairing',async()=>{
  global.fetch=jest.fn().mockResolvedValueOnce(response({profile:{status:'approved',ref:'sample',cash_app:'',venmo:'',revision:1}}))
    .mockResolvedValueOnce(response({profile:{status:'approved',ref:'sample',cash_app:'',venmo:'',zelle_contact:'staff@example.test',revision:2}}));
  render(<StaffTipSettings/>);
  const input=await screen.findByLabelText('Zelle email or US mobile number (optional)');
  expect(input.value).toBe('');
  fireEvent.change(input,{target:{value:'staff@example.test'}});
  const button=screen.getByRole('button',{name:'Save tip links'});
  const publicConsent=screen.getByRole('checkbox',{name:/I own these accounts/});
  const zelleConsent=screen.getByRole('checkbox',{name:/I explicitly agree/});
  fireEvent.click(publicConsent);
  expect(button.disabled).toBe(true);
  fireEvent.click(zelleConsent);
  expect(button.disabled).toBe(false);
  fireEvent.click(button);
  expect(await screen.findByText('Status: Live')).toBeTruthy();
  expect(JSON.parse(global.fetch.mock.calls[1][1].body)).toEqual({ref:'sample',cashApp:'',venmo:'',zelleContact:'staff@example.test',zelleConsent:true,publicConsent:true});
});
