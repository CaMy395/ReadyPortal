import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateExperienceChoices, cocktailNames, hasHookah } from '../../frontend/src/experienceChoices.mjs';

const choices = cocktailNames.slice(0,3);
test('exact count and distinct known selections; no guessed drinks', () => {
  assert.deepEqual(validateExperienceChoices({cocktails: choices},3).cocktails,choices);
  assert.deepEqual(validateExperienceChoices({cocktails: choices.slice(0,1)},1).cocktails,choices.slice(0,1));
  for (const cocktails of [[], choices.slice(0,2), [...choices,'Mojito'], [choices[0],choices[0],choices[2]], ['Unknown',...choices.slice(1)]]) {
    assert.throws(() => validateExperienceChoices({cocktails},3), /exactly 3/);
  }
  assert.throws(() => validateExperienceChoices({cocktails: choices},1), /exactly 1/);
});
test('hookah flavor only if selected, and virtual sessions cannot add hookah', () => {
  const addons=[{name:'Hookah with Refills'}];
  assert.throws(() => validateExperienceChoices({cocktails:choices,addons},3), /flavor/);
  assert.throws(() => validateExperienceChoices({cocktails:choices,addons,hookahFlavor:'Unknown'},3), /flavor/);
  assert.equal(validateExperienceChoices({cocktails:choices,addons,hookahFlavor:'Love 66'},3).hookahFlavor,'Love 66');
  assert.throws(() => validateExperienceChoices({cocktails:choices,addons,hookahFlavor:'Love 66',sessionMode:'virtual'},3), /virtual/);
  assert.equal(validateExperienceChoices({cocktails:choices,hookahFlavor:'Love 66'},3).hookahFlavor,null);
  assert.equal(validateExperienceChoices({addons:[{key:'hookah',name:'Hookah'}],hookahFlavor:'Love 66'}).hookahFlavor,'Love 66');
});
test('actual inquiry endpoints reject incomplete selections before DB and preserve valid choices in notes and email', async () => {
  const source=readFileSync(new URL('../app.js',import.meta.url),'utf8');
  const start=source.indexOf('// Route to handle Craft Cocktails form submission');
  const end=source.indexOf('// =========================================================\n// PUBLIC TRAINING COURSE INQUIRY',start);
  assert.ok(start>=0 && end>start);
  const handlers={}, inserted=[], emails=[];
  const db={query:async(sql,params)=>{
    if(sql.includes('INSERT INTO')) inserted.push(params);
    return {rows:[{id:1}],rowCount:sql.includes('SELECT * FROM mix_n_sip')?0:1};
  },release(){}};
  const app={post:(path,fn)=>handlers[path]=fn};
  new Function('app','validateExperienceChoices','requestedSlot','requiresVenueConfirmation','pool','upsertClient','marketingAttribution','sendCraftsFormEmail','sendMixNSipFormEmail',source.slice(start,end))(
    app,validateExperienceChoices,()=>null,()=>false,{query:db.query,connect:async()=>db},async()=>{},()=>null,
    async(data)=>emails.push(data),async(data)=>emails.push(data));
  const base={fullName:'Test',email:'test@example.invalid',phone:'5550100',guestCount:'3',addons:[{name:'Hookah with Refills'}],hookahFlavor:'Love 66'};
  for(const [route,count] of [['/api/craft-cocktails',1],['/api/mix-n-sip',3]]){
    for(const good of [false,true]){
      const response={statusCode:0,status(s){this.statusCode=s;return this},json(d){this.data=d;return this}};
      const old=inserted.length;
      await handlers[route]({body:{...base,cocktails:good?choices.slice(0,count):[]}},response);
      assert.equal(response.statusCode,good?201:400);
      if(good){
        assert.ok(inserted[old].some(v=>typeof v==='string'&&v.includes('Cocktails selected: '+choices.slice(0,count).join(', '))&&v.includes('Hookah flavor: Love 66')));
        assert.equal(emails.at(-1).hookahFlavor,'Love 66');
        assert.deepEqual(emails.at(-1).cocktails,choices.slice(0,count));
      } else assert.equal(inserted.length,old);
    }
  }
});

test('actual general intake stores hookah flavor on an add-on label and does not require flavor without hookah', async () => {
  const source=readFileSync(new URL('../app.js',import.meta.url),'utf8');
  const start=source.indexOf("app.post('/api/intake-form'");
  const end=source.indexOf('// Route to handle Craft Cocktails form submission',start);
  let handler;
  const saved=[],emails=[];
  const db={query:async(sql,params)=>{
    if(sql.includes('INSERT INTO intake_forms')) saved.push(params);
    return {rows:[{id:1}],rowCount:1};
  },release(){}};
  // Additional mocks allow this test to run after the proposed auto-quote PR.
  const intakeAutoQuoter={process:async()=>({status:'Review',reason:'Test only'})};
  new Function('app','validateExperienceChoices','hasHookah','pool','upsertClient','marketingAttribution','sendIntakeFormEmail','validQuoteEmail','intakeAutoQuoter','quoteReviewPush',source.slice(start,end))(
    {post:(path,fn)=>handler=fn},validateExperienceChoices,hasHookah,{connect:async()=>db},async()=>({id:1}),()=>null,
    async(data)=>emails.push(data),()=>true,intakeAutoQuoter,{notify:async()=>{}});
  const base={fullName:'Test',email:'test@example.invalid',phone:'5550100',date:'2027-02-02',time:'12:00',eventType:'Birthday',addressTbd:true,budget:'500',guestCount:'3',addons:[{key:'hookah',name:'Hookah',qty:1}]};
  for(const [payload,code] of [[base,400],[{...base,hookahFlavor:'Love 66'},201],[{...base,addons:[],hookahFlavor:''},201]]){
    const response={statusCode:0,status(s){this.statusCode=s;return this},json(d){this.data=d;return this}};
    await handler({body:payload},response);
    assert.equal(response.statusCode,code);
  }
  assert.equal(saved.length,2);
  assert.deepEqual(saved[0][31],['Hookah x1 — flavor: Love 66']);
  assert.deepEqual(saved[1][31],[]);
});

test('verified signature drinks are valid choices', () => {
  assert.equal(cocktailNames.length,36);
  const cocktails=['Purple Flower','Golden Orchid','Henny Gyal'];
  assert.deepEqual(validateExperienceChoices({cocktails},3).cocktails,cocktails);
});
