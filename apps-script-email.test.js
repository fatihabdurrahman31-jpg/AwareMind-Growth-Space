import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

test('Apps Script accepts one authorized order, rejects wrong secret and prevents duplicate delivery',()=>{
  const records=new Map([['AGS_MAIL_SECRET','a-long-random-secret-for-testing-only-123456']]);
  const sent=[];
  const lock={tryLock:()=>true,releaseLock:()=>{}};
  const context={
    LockService:{getScriptLock:()=>lock},
    PropertiesService:{getScriptProperties:()=>({getProperty:key=>records.get(key),setProperty:(key,value)=>records.set(key,value)})},
    MailApp:{getRemainingDailyQuota:()=>10,sendEmail:mail=>sent.push(mail)},
    ContentService:{MimeType:{JSON:'json'},createTextOutput:text=>({text,setMimeType(){return this;}})},
    console
  };
  runInNewContext(readFileSync(new URL('./apps-script/access-email.gs',import.meta.url),'utf8'),context);
  const body={secret:records.get('AGS_MAIL_SECRET'),orderId:'11111111-1111-4111-8111-111111111111',to:'buyer@example.test',subject:'Pembayaranmu Terverifikasi — AwareMind Growth Space',html:'<p>Library</p>'};
  const invoke=value=>JSON.parse(context.doPost({postData:{contents:JSON.stringify(value)}}).text);
  assert.equal(invoke({...body,secret:'wrong'}).error,'unauthorized');
  assert.equal(sent.length,0);
  assert.equal(invoke(body).ok,true);
  assert.equal(invoke(body).alreadySent,true);
  assert.equal(sent.length,1);
  assert.equal(sent[0].to,'buyer@example.test');
});
