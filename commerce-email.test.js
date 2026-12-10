import test from 'node:test';
import assert from 'node:assert/strict';
import handler from './api/send-access-email.js';
const id='11111111-1111-4111-8111-111111111111';
const realFetch=globalThis.fetch;
async function invoke({method='POST',token='jwt',body={orderId:id},role='admin',paid=true,key=true,sender=true,duplicate=false,sendOk=true,items=[{title:'Premium'}],provider='resend',scriptUrl='https://script.google.com/macros/s/test-deployment/exec'}={}) {
 process.env.NEXT_PUBLIC_SUPABASE_URL='https://lioiufvcrjgkuqzqxhhb.supabase.co';
 process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY='test-anon';
 if(key) process.env.RESEND_API_KEY='test-resend'; else delete process.env.RESEND_API_KEY;
 if(key) process.env.BREVO_API_KEY='test-brevo'; else delete process.env.BREVO_API_KEY;
 if(sender) process.env.EMAIL_FROM='AwareMind Growth Space <access@example.test>'; else delete process.env.EMAIL_FROM;
 process.env.AGS_MAIL_PROVIDER=provider;
 process.env.AGS_APPS_SCRIPT_URL=scriptUrl;
 process.env.AGS_APPS_SCRIPT_SECRET='a-long-random-secret-for-testing-only-123456';
 const calls=[];
 globalThis.fetch=async(url,options={})=>{
  calls.push({url,options});
  if(url.endsWith('/auth/v1/user')) return Response.json({id:'admin-id'});
  if(url.includes('/profiles?')) return Response.json([{role}]);
  if(url.includes('/orders?') && options.method!=='PATCH') return Response.json([{id,user_id:'buyer-id',status:paid?'paid':'pending',buyer_email:'database-buyer@example.test',buyer_name:'<img src=x onerror=alert(1)>',items,fulfilled_product_ids:['safe-id'],fulfillment_version:1,email_sent:duplicate}]);
  if(url.includes('/claim_ags_order_email')) return Response.json(!duplicate);
  if(url.includes('/user_library?')) return Response.json([{product_title:'<script>evil()</script>'}]);
  if(url==='https://api.resend.com/emails') return Response.json(sendOk?{id:'email-id'}:{error:'upstream failure'},{status:sendOk?200:400});
  if(url==='https://api.brevo.com/v3/smtp/email') return Response.json(sendOk?{messageId:'brevo-message-id'}:{error:'upstream failure'},{status:sendOk?201:400});
  if(url===scriptUrl) {const payload=JSON.parse(options.body);return Response.json(sendOk?{ok:true,orderId:payload.orderId}:{ok:false,error:'send_failed'});}
  if(options.method==='PATCH') return new Response(null,{status:204});
  throw new Error('Unexpected URL '+url);
 };
 const res={statusCode:200,setHeader(){},status(code){this.statusCode=code;return this;},json(data){this.data=data;return this;}};
 try {await handler({method,headers:{authorization:token?`Bearer ${token}`:''},body},res);return {res,calls};} finally {globalThis.fetch=realFetch;}
}
test('rejects unsupported methods before any external call',async()=>{const {res,calls}=await invoke({method:'GET'});assert.equal(res.statusCode,405);assert.equal(calls.length,0);});
test('requires authentication',async()=>{const {res,calls}=await invoke({token:''});assert.equal(res.statusCode,401);assert.equal(calls.length,0);});
test('rejects normal customers',async()=>{const {res,calls}=await invoke({role:'member'});assert.equal(res.statusCode,403);assert.equal(calls.length,2);});
test('rejects creators',async()=>{const {res}=await invoke({role:'creator'});assert.equal(res.statusCode,403);});
test('rejects arbitrary recipient payload',async()=>{const {res,calls}=await invoke({body:{buyerEmail:'attacker@example.test',items:[]}});assert.equal(res.statusCode,400);assert.equal(calls.length,2);});
test('fails closed without email credentials',async()=>{const {res,calls}=await invoke({key:false});assert.equal(res.statusCode,503);assert.ok(!calls.some(c=>c.url.includes('resend.com')));});
test('requires a paid order',async()=>{const {res,calls}=await invoke({paid:false});assert.equal(res.statusCode,409);assert.ok(!calls.some(c=>c.url.includes('resend.com')));});
test('does not resend an already sent order',async()=>{const {res,calls}=await invoke({duplicate:true});assert.equal(res.data.alreadySent,true);assert.ok(!calls.some(c=>c.url.includes('resend.com')));});
test('uses database recipient, expands fulfilled products, escapes HTML and marks success after Resend accepts',async()=>{
 const {res,calls}=await invoke({body:{orderId:id,buyerEmail:'attacker@example.test'}});
 assert.equal(res.statusCode,200);
 const sendIndex=calls.findIndex(c=>c.url.includes('resend.com')); const mail=JSON.parse(calls[sendIndex].options.body);
 assert.deepEqual(mail.to,['database-buyer@example.test']);assert.ok(!mail.html.includes('<script>'));assert.ok(mail.html.includes('&lt;script&gt;'));assert.ok(!mail.html.includes('<img'));
 assert.equal(calls[sendIndex].options.headers['Idempotency-Key'],`ags-access-${id}`);
 assert.ok(calls.findIndex(c=>c.options.method==='PATCH')>sendIndex);
});
test('does not mark failed sends as sent',async()=>{const {res,calls}=await invoke({sendOk:false});assert.equal(res.statusCode,502);assert.ok(!calls.some(c=>c.options.method==='PATCH'));});

test('mixed orders include purchased mentoring in email and explain pending scheduling',async()=>{const {res,calls}=await invoke({items:[{title:'Money Wise Mentoring',kind:'mentoring'}]});assert.equal(res.statusCode,200);const mail=JSON.parse(calls.find(c=>c.url==='https://api.resend.com/emails').options.body);assert.ok(mail.html.includes('Money Wise Mentoring'));assert.ok(mail.html.includes('Jadwal Sesi Saya'));assert.ok(mail.html.includes('&lt;script&gt;'));});

test('admin can inspect missing email configuration without sending any email',async()=>{const {res,calls}=await invoke({key:false,sender:false,body:{checkStatus:true}});assert.equal(res.statusCode,200);assert.equal(res.data.configured,false);assert.deepEqual(res.data.missing,['RESEND_API_KEY','EMAIL_FROM']);assert.ok(!calls.some(c=>c.url.includes('resend.com')));});
test('a key alone never enables customer email without a sender domain',async()=>{const {res,calls}=await invoke({sender:false});assert.equal(res.statusCode,503);assert.ok(!calls.some(c=>c.url.includes('resend.com')));assert.ok(!calls.some(c=>c.url.includes('/claim_ags_order_email')));});
test('ordinary buyer cannot inspect email configuration',async()=>{const {res}=await invoke({role:'member',body:{checkStatus:true}});assert.equal(res.statusCode,403);});
test('Apps Script status is separate from Resend and never exposes secret',async()=>{const {res}=await invoke({provider:'apps_script',key:false,sender:false,body:{checkStatus:true}});assert.equal(res.statusCode,200);assert.equal(res.data.provider,'apps_script');assert.equal(res.data.configured,true);assert.ok(!JSON.stringify(res.data).includes('random-secret'));});
test('Apps Script receives only database buyer and purchased products after paid order',async()=>{const {res,calls}=await invoke({provider:'apps_script',key:false,sender:false,body:{orderId:id,buyerEmail:'attacker@example.test'}});assert.equal(res.statusCode,200);const call=calls.find(c=>c.url.includes('script.google.com'));const mail=JSON.parse(call.options.body);assert.equal(mail.to,'database-buyer@example.test');assert.ok(mail.html.includes('&lt;script&gt;'));assert.ok(!mail.html.includes('<script>'));assert.equal(call.options.headers['Content-Type'],'text/plain;charset=utf-8');assert.ok(calls.findIndex(c=>c.options.method==='PATCH')>calls.indexOf(call));});
test('Apps Script failed acknowledgement keeps email unsent',async()=>{const {res,calls}=await invoke({provider:'apps_script',sendOk:false});assert.equal(res.statusCode,502);assert.ok(!calls.some(c=>c.options.method==='PATCH'));});
test('Apps Script URL cannot redirect the mail secret to an untrusted host',async()=>{const {res,calls}=await invoke({provider:'apps_script',scriptUrl:'https://attacker.example/collect'});assert.equal(res.statusCode,503);assert.ok(!calls.some(c=>c.url.includes('attacker.example')));});
test('Brevo uses the database buyer and does not mark failed sends as sent',async()=>{const {res,calls}=await invoke({provider:'brevo'});assert.equal(res.statusCode,200);const send=calls.find(c=>c.url==='https://api.brevo.com/v3/smtp/email');const mail=JSON.parse(send.options.body);assert.equal(mail.to[0].email,'database-buyer@example.test');assert.equal(mail.headers.IdempotencyKey,`ags-access-${id}`);assert.ok(mail.htmlContent.includes('&lt;script&gt;'));const failure=await invoke({provider:'brevo',sendOk:false});assert.equal(failure.res.statusCode,502);assert.ok(!failure.calls.some(c=>c.options.method==='PATCH'));});
