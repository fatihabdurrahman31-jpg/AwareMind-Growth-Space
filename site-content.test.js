import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {PGlite} from '@electric-sql/pglite';
const source=await readFile(new URL('./site-content.js',import.meta.url),'utf8');
const context={window:{},TextEncoder};vm.runInNewContext(source,context);const api=context.window.AGSWebsiteCopy;
const key='copy_11111111111111111111',placeholder='placeholder_22222222222222222222';
const manifest={fields:[{key,default:'Teks bawaan'},{key:placeholder,default:'Tulis di sini'}]};
test('published text is rendered as text, never HTML',()=>{
 const node={dataset:{agsCopy:key},style:{},textContent:'Teks bawaan',innerHTML:'untouched'};
 const document={querySelectorAll:selector=>selector==='[data-ags-copy]'?[node]:[],querySelector:()=>null};
 api.applyValues(document,{[key]:'<img src=x onerror=alert(1)>'},manifest);
 assert.equal(node.textContent,'<img src=x onerror=alert(1)>');assert.equal(node.innerHTML,'untouched');
});
test('placeholder update preserves the visitors typed input',()=>{
 const node={dataset:{agsPlaceholder:placeholder},value:'Jurnal pribadi',setAttribute(name,value){this[name]=value;}};
 const document={querySelectorAll:selector=>selector==='[data-ags-placeholder]'?[node]:[],querySelector:()=>null};
 api.applyValues(document,{[placeholder]:'Petunjuk baru'},manifest);assert.equal(node.placeholder,'Petunjuk baru');assert.equal(node.value,'Jurnal pribadi');
});
test('unknown fields cannot target arbitrary DOM content',()=>{
 const node={dataset:{agsCopy:'copy_33333333333333333333'},style:{},textContent:'Tetap'};
 const document={querySelectorAll:selector=>selector==='[data-ags-copy]'?[node]:[],querySelector:()=>null};
 api.applyValues(document,{copy_33333333333333333333:'Berubah'},manifest);assert.equal(node.textContent,'Tetap');
});
test('resetting a field removes its override and preserves other fields',()=>{
 const entries=api.collectEntries(manifest.fields,{[key]:'Teks bawaan',[placeholder]:'Tulis di sini'},{[key]:'Override',copy_44444444444444444444:'Versi lain'});
 assert.ok(!Object.hasOwn(entries,key));assert.equal(entries.copy_44444444444444444444,'Versi lain');
});
test('preview contains only changed fields',()=>{
 const changes=api.changesBetween(manifest.fields,{[key]:'Sebelum'},{[key]:'Sesudah'});assert.equal(changes.length,1);assert.equal(changes[0].before,'Sebelum');assert.equal(changes[0].after,'Sesudah');
});
test('rejects malformed entries and documents',()=>{
 for(const entries of [null,[],{anything:'x'},{[key]:{html:'x'}},{[key]:'x'.repeat(3001)}])assert.throws(()=>api.validateEntries(entries));
 assert.throws(()=>api.validateDocument({revision:'wrong',entries:{}}));assert.throws(()=>api.validateDocument({revision:null,entries:null}));
});
test('all manifest fields have exactly one stable definition and an actual target',async()=>{
 const doc=JSON.parse(await readFile(new URL('./site-content-manifest.json',import.meta.url),'utf8'));
 const html=await readFile(new URL('./index.html',import.meta.url),'utf8');
 assert.equal(new Set(doc.fields.map(f=>f.key)).size,doc.fields.length);
 for(const field of doc.fields) {
  if(field.kind==='text')assert.ok(html.includes(`data-ags-copy="${field.key}"`));
  if(field.kind==='placeholder')assert.ok(html.includes(`data-ags-placeholder="${field.key}"`));
 }
});
let db;
const admin='10000000-0000-4000-8000-000000000001',member='20000000-0000-4000-8000-000000000002',creator='30000000-0000-4000-8000-000000000003';
const editor='a'.repeat(24);
async function asUser(id,fn){await db.exec('begin;set local role authenticated');await db.query("select set_config('request.jwt.claim.sub',$1,true)",[id]);try{return await fn();}finally{await db.exec('rollback');}}
const save=(revision,entries,restore=false)=>db.query('select save_ags_site_content($1,$2::jsonb,$3,$4) doc',[revision,JSON.stringify(entries),editor,restore]);
before(async()=>{
 db=new PGlite();await db.exec(`create role anon;create role authenticated;create schema auth;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create table profiles(id uuid primary key,role text);
 create table app_settings(key text primary key,value text not null,updated_at timestamptz default now());
 alter table profiles enable row level security;alter table app_settings enable row level security;
 create function public.is_admin() returns boolean language sql security definer set search_path='' as $$select exists(select 1 from public.profiles where id=auth.uid() and role='admin')$$;
 create policy own_profile on profiles for select using(id=auth.uid() or is_admin());
 create policy public_settings on app_settings for select using(key<>'wa_group_url' or is_admin());
 create policy admin_settings on app_settings for all using(is_admin()) with check(is_admin());
 grant usage on schema public,auth to anon,authenticated;grant select on app_settings to anon,authenticated;grant select on profiles to authenticated;
 insert into profiles values('${admin}','admin'),('${member}','member'),('${creator}','creator');
 insert into app_settings(key,value) values('dana_number','unchanged'),('wa_group_url','https://example.test/private');`);
 await db.exec(await readFile(new URL('./site_content_schema.sql',import.meta.url),'utf8'));
});
after(async()=>{await db?.close();});
test('ordinary users cannot publish website copy',()=>asUser(member,async()=>assert.rejects(save(null,{[key]:'Hijack'}),/Hanya admin/)));
test('creators cannot publish global website copy',()=>asUser(creator,async()=>assert.rejects(save(null,{[key]:'Hijack'}),/Hanya admin/)));
test('anonymous role cannot execute the publisher',async()=>{
 await db.exec('begin;set local role anon');try{await assert.rejects(save(null,{}),/permission denied/);}finally{await db.exec('rollback');}
});
test('admin can publish without changing payment or WA settings',()=>asUser(admin,async()=>{
 const {rows}=await save(null,{[key]:'Isi baru'});assert.ok(rows[0].doc.revision);assert.equal(rows[0].doc.entries[key],'Isi baru');
 const unchanged=await db.query("select value from app_settings where key='dana_number'");assert.equal(unchanged.rows[0].value,'unchanged');
 const wa=await db.query("select value from app_settings where key='wa_group_url'");assert.equal(wa.rows[0].value,'https://example.test/private');
}));
test('stale admin revision cannot overwrite another publication',()=>asUser(admin,async()=>{
 await save(null,{[key]:'Versi pertama'});await assert.rejects(save(null,{[key]:'Overwrite'}),/diubah admin lain/);
}));
test('admin can restore the prior published copy',()=>asUser(admin,async()=>{
 const first=(await save(null,{[key]:'Pertama'})).rows[0].doc;
 const second=(await save(first.revision,{[key]:'Kedua'})).rows[0].doc;
 const restored=(await save(second.revision,{},true)).rows[0].doc;
 assert.equal(restored.entries[key],'Pertama');assert.equal(restored.previous.entries[key],'Kedua');assert.notEqual(restored.revision,first.revision);
}));
test('server rejects malformed field keys',()=>asUser(admin,async()=>assert.rejects(save(null,{role:'admin'}),/Bagian teks tidak valid/)));
test('server rejects nested HTML objects',()=>asUser(admin,async()=>assert.rejects(save(null,{[key]:{html:'x'}}),/Bagian teks tidak valid/)));
test('server rejects oversized copy',()=>asUser(admin,async()=>assert.rejects(save(null,{[key]:'x'.repeat(3001)}),/3.000 karakter/)));
