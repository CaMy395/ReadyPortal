import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import { planIntakeQuote, validQuoteEmail, contactMatches, createIntakeAutoQuoter, awaitsAvailability } from './intakeAutoQuotes.js';
import publicPackages from '../../frontend/src/data/eventPackagePrices.json' with {type:'json'};
import quoteCatalog from '../../frontend/src/data/predefinedItems.json' with {type:'json'};

const basic='The Bare Necessities (50 Guests) (5 hours)';
const premium='The Ready Experience (50 Guests) (5 hours)';
const now=new Date('2026-12-29T05:00:00Z');
const input={autoQuoteVersion:1,service:'Event Staffing',eventType:'Event Staffing - Birthday',
  fullName:'Test Customer',email:'test@example.invalid',confirmEmail:'test@example.invalid',phone:'3055550100',
  date:'2027-01-23',time:'19:00',eventStreet:'100 Main Street',eventCity:'Miami',eventState:'FL',
  eventZip:'33169',eventLocation:'100 Main Street, Miami, FL 33169',addressTbd:false,
  guestCount:'50',eventDuration:'4',ageRange:'21+',openBar:'yes',locationFeatures:['Built-in Bar'],
  staffAttire:'formal',genderMatters:'no',onSiteParking:'yes',additionalPrepTime:false,ndaRequired:false,
  foodCatering:false,bartendingLicenseRequired:false,insuranceRequired:false,liquorLicenseRequired:false,
  indoorsEvent:true,homeOrVenue:'home',additionalComments:'',separateBarTransport:'no',
  addons:[{key:'bartender',name:'Bartender',qty:1}]};
const run=(patch={},miles=15)=>planIntakeQuote({...input,...patch},{publicPackages,quoteCatalog,now,roundTripMiles:miles});
test('standard staffing uses server catalog and service hours, not supplied prices',()=>{
  const result=run({eventDuration:'6',addons:[{key:'bartender',name:'Bartender',qty:2,price:0},{key:'server',name:'Server',qty:1}]});
  assert.equal(result.status,'Eligible');
  assert.equal(result.total, 400+220+160+90);
  assert.equal(result.lines.reduce((sum,l)=>sum+l.amount,0),result.total);
});
test('staffing plus Quick Bar and fixed Dry Ice',()=>{
  const result=run({addons:[{key:'bartender',name:'Bartender',qty:1},{key:'quick_bar',name:'Quick Bar',qty:1},{key:'dry_ice',name:'Dry Ice',qty:2}]});
  assert.equal(result.status,'Eligible');
  assert.equal(result.total,360);
});
test('package and independently priced drink toppers',()=>{
  const result=run({service:basic,eventType:basic,addons:[{key:'drink_toppers',name:'Drink Toppers',qty:1}]});
  assert.equal(result.status,'Eligible');assert.equal(result.total,975);
});
test('premium includes bar; separate transport only when requested',()=>{
  const base=run({service:premium,eventType:premium,addons:[]});
  assert.equal(base.total,1345);
  const separate=run({service:premium,eventType:premium,separateBarTransport:'yes',addons:[]});
  assert.equal(separate.total,1495);
});
test('absolute capacity, duration, staff minimum, mobile bar double counting, unclear age and special requirements need review',()=>{
  for(const patch of [{service:basic,eventType:basic,guestCount:'51'},{service:basic,eventType:basic,eventDuration:'5'},
    {guestCount:'200'},{service:premium,eventType:premium,ageRange:'18-50'},
    {service:premium,eventType:premium,addons:[{key:'quick_bar',name:'Quick Bar',qty:1}]},
    {insuranceRequired:true},{additionalComments:'Need custom cocktails'},{onSiteParking:'no'},{date:'2027-02-14'},{date:'2027-01-01'},
    {service:'Custom Package',eventType:'Custom Package'},{service:basic,eventType:basic,locationFeatures:['None of the above']},
    {eventDuration:'4.5'},{eventDuration:'6',addons:[{key:'quick_bar',qty:1},{key:'bartender',qty:1}]},{separateBarTransport:'unsure',addons:[{key:'quick_bar',name:'Quick Bar',qty:1},{key:'bartender',name:'Bartender',qty:1}]}]) {
    assert.equal(run(patch).status,'Review',JSON.stringify(patch));
  }
});
test('unknown, duplicate, malicious, invalid and unconfirmed intake never produce a quote',()=>{
  const b={key:'bartender',name:'Bartender',qty:1};
  for(const patch of [{autoQuoteVersion:undefined},{eventType:'Event Staffing bespoke requirements'},{confirmEmail:'other@example.invalid'},
    {email:'a@example.invalid,b@example.invalid',confirmEmail:'a@example.invalid,b@example.invalid'},
    {addons:[b,b]},{addons:[{...b,qty:1.5}]},{addons:[{...b,qty:-1}]},{addons:[{...b,qty:100000}]},
    {addons:[b,{key:'hookah',name:'Hookah',qty:1}]},{addons:[{...b,name:'Server'}]},{date:'2027-02-30'},{addressTbd:true}]) {
    assert.equal(run(patch).status,'Review',JSON.stringify(patch));
  }
  assert.equal(validQuoteEmail('x@example.invalid\r\nbcc:y@example.invalid'),false);
  assert.equal(validQuoteEmail('x@example.invalid'),true);
});
test('travel unknown or over included mileage does not create quote',()=>{
  assert.equal(run({},null).status,'Review');assert.equal(run({},25.01).status,'Review');assert.equal(run({},25).total,200);
  assert.equal(planIntakeQuote(input,{publicPackages,quoteCatalog,now}).status,'Verify travel');
});
test('existing client identity mismatch requires review',()=>{
  assert.equal(contactMatches({id:1,email:input.email,full_name:input.fullName,phone:input.phone},input),true);
  assert.equal(contactMatches({id:1,email:input.email,full_name:'Different Customer',phone:input.phone},input),false);
});

// Exercise the service entry point with a fake transaction/SMTP boundary.
// Date chosen relative to current day so the service's live clock stays future.
const future = new Date(Date.now()+30*86400000).toISOString().slice(0,10);
const liveForm={...input,date:future};
function fake({existing=false,failMail=false,failInsert=false,existingIntake=false}={}) {
  const log=[]; let mailCount=0;
  const client={id:11,email:input.email,full_name:input.fullName,phone:input.phone};
  const db={
    query:async(sql,params)=>{log.push({sql,params});
      if(sql.startsWith('SELECT auto_quote_id')) return {rowCount:1,rows:[{auto_quote_id:null}]};
      if(sql.startsWith('SELECT id FROM quotes')) return existing?{rowCount:1,rows:[{id:22}]}:{rowCount:0,rows:[]};
      if(sql.startsWith('INSERT INTO quotes')) { if(failInsert) throw Error('Failed'); return {rowCount:1,rows:[{id:99}]};}
      return {rowCount:1,rows:[]};
    },release:()=>{}
  };
  const pool={query:async(sql,params)=>{log.push({sql,params});if(existingIntake && sql.startsWith('SELECT auto_quote_id'))return {rowCount:1,rows:[{auto_quote_id:99,auto_quote_status:'Sent',auto_quote_reason:'Quote already emailed'}]};return {rowCount:1,rows:[]};},connect:async()=>db};
  const service=createIntakeAutoQuoter(pool,{publicPackages,quoteCatalog,drivingMiles:async()=>5,
    sendQuoteEmail:async(email,quote)=>{mailCount++;log.push({sql:'SMTP',email,quote});if(failMail) throw Error('SMTP uncertain');}});
  return {log,client,service,count:()=>mailCount};
}
// Use a future weekday not a special date; the runner may execute on any day.
function ordinaryFutureDate() {
  for(let i=20;i<60;i++) {
    const d=new Date(Date.now()+i*86400000).toISOString().slice(0,10);
    if(planIntakeQuote({...liveForm,date:d},{publicPackages,quoteCatalog,roundTripMiles:5}).status==='Eligible')return d;
  }
  throw Error('No ordinary future date');
}
test('intake service creates pending zero-paid quote, commits before one email',async()=>{
  const f=fake(),form={...liveForm,date:ordinaryFutureDate()};
  const result=await f.service.process({intakeId:42,client:f.client,form});
  assert.equal(result.status,'Sent');assert.equal(f.count(),1);
  const saved=f.log.find(x=>x.sql.startsWith('INSERT INTO quotes')), sent=f.log.find(x=>x.sql==='SMTP');
  assert.match(saved.sql,/'Pending'/);assert.match(saved.sql,/0,false/);
  assert.equal(saved.params[2],200);assert.equal(sent.quote.balance_due,200);assert.equal(sent.quote.deposit_amount,0);
  assert.ok(f.log.findIndex(x=>x.sql==='COMMIT')<f.log.findIndex(x=>x.sql==='SMTP'));
});
test('existing quote or failed persistence does not send; uncertain SMTP is not retried',async()=>{
  for(const options of [{existing:true},{failInsert:true},{failMail:true}]){
    const f=fake(options);
    const result=await f.service.process({intakeId:42,client:f.client,form:{...liveForm,date:ordinaryFutureDate()}});
    assert.equal(f.count(),options.failMail?1:0);
    assert.equal(result.status,options.failMail?'Delivery unconfirmed':'Review');
  }
});

// Exercise the actual intake route callback with database/email boundaries
// mocked, not a live lead. Extract this monolithic route so importing the app
// does not start the server or execute unrelated provider integrations.
// Exercise the actual intake route callback for all quote outcomes, including
// a rejected push. Database, quote SMTP and notifier boundaries are mocked.
test('intake submission commits first; only review-needed results invoke independent push and email',async()=>{
  const source=readFileSync(new URL('../app.js',import.meta.url),'utf8');
  const start=source.indexOf("app.post('/api/intake-form', async (req, res) => {");
  const end=source.indexOf('// Route to handle Craft Cocktails form submission',start);
  assert.ok(start>=0 && end>start);
  for (const scenario of [
    {name:'standard',expected:'Sent',mail:1,push:0},
    {name:'custom',expected:'Review',mail:0,push:1,patch:{additionalComments:'Please customize'}},
    {name:'SMTP uncertain',expected:'Delivery unconfirmed',mail:1,push:1,failMail:true},
    {name:'push unavailable',expected:'Review',mail:0,push:1,patch:{additionalComments:'Please customize'},failPush:true},
    {name:'pricing unavailable',expected:'Review',mail:0,push:1,failPricing:true}
  ]) {
    const f=fake({failMail:scenario.failMail});
    let route,committed=false,ack;
    const pushed=[];
    let ackDone;
    const acknowledged=new Promise(resolve=>{ackDone=resolve;});
    const db={query:async(sql)=>{
      if(sql==='COMMIT') committed=true;
      if(sql.includes('INSERT INTO intake_forms'))return {rows:[{id:42}],rowCount:1};
      return {rows:[],rowCount:1};
    },release:()=>{}};
    const app={post:(path,handler)=>{assert.equal(path,'/api/intake-form');route=handler;}};
    const quoter={process:async args=>{assert.ok(committed);assert.equal(args.intakeId,42);if(scenario.failPricing)throw Error('Pricing failed');return f.service.process(args);}};
    const notifier={notify:async args=>{assert.ok(committed);pushed.push(args);if(scenario.failPush)throw Error('Push unavailable');}};
    new Function('app','pool','validQuoteEmail','upsertClient','normalizePhone','marketingAttribution',
      'ensureCampaignConsent','subscribers','intakeAutoQuoter','sendIntakeFormEmail','quoteReviewPush','validateExperienceChoices','hasHookah',source.slice(start,end))(
        app,{connect:async()=>db},validQuoteEmail,async()=>f.client,v=>v,()=>null,async()=>{},
        {request:async()=>{}},quoter,async data=>{ack=data;ackDone();},notifier,()=>({cocktails:[],hookahFlavor:null}),()=>false);
    const response={statusCode:0,data:null,status(n){this.statusCode=n;return this;},json(d){this.data=d;return this;}};
    await route({body:{...liveForm,date:ordinaryFutureDate(),budget:'1000',...scenario.patch}},response);
    assert.equal(response.statusCode,201,scenario.name);assert.ok(committed);
    let timer;
    try { await Promise.race([acknowledged,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('No acknowledgment')),1500);})]); }
    finally {clearTimeout(timer);}
    await Promise.resolve();
    assert.equal(ack.autoQuoteResult.status,scenario.expected,scenario.name);assert.equal(f.count(),scenario.mail,scenario.name);
    assert.equal(pushed.length,scenario.push,scenario.name);
    if(scenario.push) {
      assert.equal(pushed[0].intakeId,42);
      assert.equal(pushed[0].quoteResult.status,scenario.expected);
    }
  }
});

test('automatic quote releases payment instructions only after accepted or actual payment; manual quotes unchanged',()=>{
  assert.equal(awaitsAvailability({quoteNumber:'AQ-42',status:'Pending',amount_paid:0}),true);
  assert.equal(awaitsAvailability({quoteNumber:'AQ-42',status:'Accepted',amount_paid:0}),false);
  assert.equal(awaitsAvailability({quoteNumber:'AQ-42',status:'Confirmed',amount_paid:0}),true);
  assert.equal(awaitsAvailability({quoteNumber:'AQ-42',status:'Deposit Paid',amount_paid:100}),false);
  assert.equal(awaitsAvailability({quoteNumber:'Q-42',status:'Pending',amount_paid:0}),false);
});

test('already-linked intake stays sent and does not trigger another email or price check',async()=>{
  const f=fake({existingIntake:true});
  const result=await f.service.process({intakeId:42,client:f.client,form:{...liveForm,date:ordinaryFutureDate()}});
  assert.equal(result.status,'Sent');assert.equal(result.quoteNumber,'AQ-42');assert.equal(f.count(),0);
  assert.equal(f.log.some(x=>x.sql.startsWith('INSERT INTO quotes')||x.sql.includes("SET auto_quote_status='Checking pricing'")),false);
});
