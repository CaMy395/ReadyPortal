import React from 'react';
import {render,screen,fireEvent,waitFor} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import Connect from './Connect';

const originalFetch=global.fetch;
afterEach(()=>{global.fetch=originalFetch;});
function mock(tips){
  global.fetch=jest.fn((url)=>Promise.resolve({ok:true,json:async()=>String(url).includes('/staff-tips/public')?{tips}:{}}));
}
test('the existing staff QR offers correct private recipient links while keeping company and booking links',async()=>{
  mock({ref:'sample',cashApp:{handle:'$SampleTip',url:'https://cash.app/$SampleTip'},venmo:{handle:'@sample',url:'https://venmo.com/u/sample'}});
  render(<MemoryRouter initialEntries={['/connect?ref=sample']}><Connect/></MemoryRouter>);
  const cash=await screen.findByRole('link',{name:'Cash App · $SampleTip'});
  expect(cash.getAttribute('href')).toBe('https://cash.app/$SampleTip');
  expect(screen.getByRole('link',{name:'Venmo · @sample'}).getAttribute('href')).toBe('https://venmo.com/u/sample');
  expect(screen.getByRole('link',{name:'Tip Ready Bartending (company)'}).getAttribute('href')).toBe('https://cash.app/$readybartending');
  expect(screen.getByRole('link',{name:/Get a Quote/})).toBeTruthy();
  fireEvent.click(cash);
  expect(global.fetch.mock.calls.some(([url,opts])=>url.includes('track-connect-click')&&JSON.parse(opts.body).ref==='sample'&&JSON.parse(opts.body).button_name==='staff_cashapp_tip')).toBe(true);
  expect(global.fetch.mock.calls.some(([url,opts])=>url.includes('track-connect-scan')&&JSON.parse(opts.body).ref==='sample')).toBe(true);
});
test('unapproved/unknown staff QR has no personal payment links', async()=>{
  mock(null);render(<MemoryRouter initialEntries={['/connect?ref=unknown-person']}><Connect/></MemoryRouter>);
  await waitFor(()=>expect(global.fetch.mock.calls.some(([url])=>url.includes('/staff-tips/public'))).toBe(true));
  expect(screen.queryByRole('region',{name:'Tip your bartender'})).toBeNull();
  expect(screen.getByRole('link',{name:'Tip Ready Bartending (company)'})).toBeTruthy();
});
test('truck and direct QR keep the old links without attempting a staff match',()=>{
  mock(null);render(<MemoryRouter initialEntries={['/rb/connect']}><Connect/></MemoryRouter>);
  expect(global.fetch.mock.calls.some(([url])=>url.includes('/staff-tips/public'))).toBe(false);
  expect(global.fetch.mock.calls.some(([url,o])=>url.includes('track-connect-scan')&&JSON.parse(o.body).ref==='truck')).toBe(true);
});

test('Zelle-only QR offers a copy action, bank instructions and no payment tracking detail', async()=>{
  const writeText=jest.fn().mockResolvedValue();
  Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText}});
  mock({ref:'sample',cashApp:null,venmo:null,zelle:{contact:'staff@example.test'}});
  render(<MemoryRouter initialEntries={['/connect?ref=sample']}><Connect/></MemoryRouter>);
  expect(await screen.findByText('staff@example.test')).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Copy Zelle contact'}));
  await screen.findByText(/Copied! Open Zelle/);
  expect(writeText).toHaveBeenCalledWith('staff@example.test');
  expect(global.fetch.mock.calls.some(([url,opts])=>url.includes('track-connect-click')&&JSON.parse(opts.body).button_name==='staff_zelle_tip'&&!opts.body.includes('staff@example.test'))).toBe(true);
  delete navigator.clipboard;
});
