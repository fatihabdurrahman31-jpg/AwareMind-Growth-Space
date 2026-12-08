import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
let db;
const uid={admin:'10000000-0000-4000-8000-000000000001',creator:'20000000-0000-4000-8000-000000000002',other:'30000000-0000-4000-8000-000000000003',buyer:'40000000-0000-4000-8000-000000000004',stranger:'50000000-0000-4000-8000-000000000005'};
const cart=[{id:'test-product',kind:'product'}];
const query=(sql,args=[])=>db.query(sql,args);
async function as(role,user,fn){
 await db.exec(`begin; set local role ${role};`);
 await query("select set_config('request.jwt.claim.sub',$1,true)",[user||'']);
 try {return await fn();} finally {await db.exec('rollback');}
}
async function insertOrder({items=cart,total=8000,subtotal=8000,discount=0,status='pending',referral=null,proof=`storage:payment-proofs/${uid.buyer}/proof.png`,user=uid.buyer}={}) {
 return query(`insert into orders(user_id,buyer_email,buyer_name,items,subtotal,discount_amount,total_amount,pay_method,proof_url,status,referral_code) values($1,'spoof@example.test','Spoof',$2,$3,$4,$5,'QRIS',$6,$7,$8) returning id,items,buyer_email,ambassador_id`,[user,JSON.stringify(items),subtotal,discount,total,proof,status,referral]);
}
before(async()=>{
 db=new PGlite();
 await db.exec(`create role anon; create role authenticated; create schema auth; create schema storage;
 create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}');
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create function auth.role() returns text language sql stable as $$select case when auth.uid() is null then 'anon' else 'authenticated' end$$;
 create table storage.buckets(id text primary key,name text,public boolean);
 create table storage.objects(id uuid default gen_random_uuid(),bucket_id text,name text);
 alter table storage.objects enable row level security;
 create function storage.foldername(name text) returns text[] language sql immutable as $$select (string_to_array(name,'/'))[1:array_length(string_to_array(name,'/'),1)-1]$$;
 grant usage on schema public,auth,storage to anon,authenticated;
 grant select,insert,update,delete on storage.objects to anon,authenticated;`);
 const base=(await readFile(new URL('./supabase_schema.sql',import.meta.url),'utf8')).replace('create extension if not exists "pgcrypto";','');
 await db.exec(base);
 await db.exec(await readFile(new URL('./ags_security_patch.sql',import.meta.url),'utf8'));
 for (const [name,id] of Object.entries(uid)) {
  await query('insert into auth.users(id,email) values($1,$2)',[id,`${name}@example.test`]);
  await query('update profiles set role=$1 where id=$2',[name==='admin'?'admin':['creator','other'].includes(name)?'creator':'member',id]);
 }
 for(const [id,owner,url] of [['test-product',uid.creator,`storage:product-files/${uid.creator}/file.pdf`],['other-product',uid.other,`storage:product-files/${uid.other}/file.pdf`],...['ss-1','mw-1','mw-2','bb-1','fr-2','fr-1','bb-2','cr-1','cr-2'].map(id=>[id,uid.creator,'https://example.test/'+id])])
  await query("insert into products(id,space,title,price,access_url,owner_id) values($1,'Self Space',$1,8000,$2,$3)",[id,url,owner]);
 for(const id of [uid.buyer,uid.stranger]) await query("insert into storage.objects(bucket_id,name) values('payment-proofs',$1)",[`${id}/proof.png`]);
 for(const id of [uid.creator,uid.other]) await query("insert into storage.objects(bucket_id,name) values('product-files',$1)",[`${id}/file.pdf`]);
 await query("insert into ags_private.ambassadors(code,user_id) values('TESTCREATOR',$1)",[uid.creator]);
});
after(async()=>{await db?.close();});
test('anonymous catalog is readable without paid access_url',()=>as('anon',null,async()=>{const {rows}=await query('select id,title,price from products');assert.ok(rows.length>0);await assert.rejects(query('select access_url from products'),/permission denied/);}));
test('authenticated catalog also cannot request the secret column',()=>as('authenticated',uid.buyer,async()=>{await assert.rejects(query('select access_url from products'),/permission denied/);}));
test('creator RPC returns only own products, including their secret links',()=>as('authenticated',uid.creator,async()=>{const {rows}=await query('select * from get_managed_products()');assert.ok(rows.length>0);assert.ok(rows.every(p=>p.owner_id===uid.creator));assert.ok(!rows.some(p=>p.id==='other-product'));}));
test('normal member cannot use creator RPC to obtain links',()=>as('authenticated',uid.buyer,async()=>assert.equal((await query('select * from get_managed_products()')).rows.length,0)));
test('creator can add a draft and edit own product',()=>as('authenticated',uid.creator,async()=>{await query("insert into products(id,space,title,price,is_active) values('creator-draft','Create','Draft',5000,false)");assert.equal((await query("update products set title='Updated' where id='test-product' returning title")).rows[0].title,'Updated');}));
test('creator cannot edit another creator product',()=>as('authenticated',uid.creator,async()=>assert.equal((await query("update products set title='Hijack' where id='other-product' returning id")).rows.length,0)));
test('creator cannot change role or Premium',()=>as('authenticated',uid.creator,async()=>{await assert.rejects(query("update profiles set role='admin',is_premium=true where id=$1",[uid.creator]),/hanya dapat diubah admin/);}));
test('creator cannot view buyers orders',()=>as('authenticated',uid.creator,async()=>assert.equal((await query('select * from orders')).rows.length,0)));
test('creator cannot change payment settings',()=>as('authenticated',uid.creator,async()=>assert.equal((await query("update app_settings set value='hijack' where key='dana_number' returning key")).rows.length,0)));
test('creator cannot attach a different creators private file',()=>as('authenticated',uid.creator,async()=>{await assert.rejects(query('update products set access_url=$1 where id=\'test-product\'',[`storage:product-files/${uid.other}/file.pdf`]),/folder creator sendiri/);}));
test('unentitled member cannot read product files or others payment proofs',()=>as('authenticated',uid.buyer,async()=>{const {rows}=await query('select bucket_id,name from storage.objects');assert.equal(rows.length,1);assert.equal(rows[0].name,`${uid.buyer}/proof.png`);}));
test('creator can read own product file but not another creators file',()=>as('authenticated',uid.creator,async()=>{const {rows}=await query("select name from storage.objects where bucket_id='product-files'");assert.deepEqual(rows.map(r=>r.name),[`${uid.creator}/file.pdf`]);}));
test('quote ignores client prices and access links',()=>as('authenticated',uid.buyer,async()=>{const {rows}=await query('select quote_ags_order($1::jsonb) q',[JSON.stringify([{...cart[0],price:1,access_url:'https://attacker.test'}])]);assert.equal(rows[0].q.total_amount,8000);assert.ok(!JSON.stringify(rows[0].q).includes('attacker'));}));
test('rejects unknown referral code',()=>as('authenticated',uid.buyer,async()=>{await assert.rejects(query('select quote_ags_order($1::jsonb,$2)',[JSON.stringify(cart),'FAKECODE']),/tidak terdaftar/);}));
test('rejects self referral',()=>as('authenticated',uid.creator,async()=>{await assert.rejects(query('select quote_ags_order($1::jsonb,$2)',[JSON.stringify(cart),'TESTCREATOR']),/Self-referral/);}));
test('valid referral gives 5% discount and records owner',()=>as('authenticated',uid.buyer,async()=>{const {rows}=await insertOrder({referral:'TESTCREATOR',total:7600,discount:400});assert.equal(rows[0].ambassador_id,uid.creator);assert.equal(rows[0].buyer_email,'buyer@example.test');}));
test('rejects forged amount',()=>as('authenticated',uid.buyer,async()=>{await assert.rejects(insertOrder({total:1}),/Harga berubah/);}));
test('rejects paid status on new customer order',()=>as('authenticated',uid.buyer,async()=>{await assert.rejects(insertOrder({status:'paid'}),/Status awal/);}));
test('rejects another customer proof',()=>as('authenticated',uid.buyer,async()=>{await assert.rejects(insertOrder({proof:`storage:payment-proofs/${uid.stranger}/proof.png`}),/Bukti pembayaran/);}));
test('rejects creator approval',()=>as('authenticated',uid.creator,async()=>{await assert.rejects(query("select approve_ags_order('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')"),/Admin diperlukan/);}));
test('admin approval grants all bundle components exactly once',()=>as('authenticated',uid.buyer,async()=>{
 const {rows}=await insertOrder({items:[{id:'bnd-1',kind:'bundling'}],total:11000,subtotal:11000});const id=rows[0].id;
 await query("select set_config('request.jwt.claim.sub',$1,true)",[uid.admin]);
 await query('select approve_ags_order($1)',[id]);await query('select approve_ags_order($1)',[id]);
 assert.equal((await query('select count(*)::int n from user_library where user_id=$1',[uid.buyer])).rows[0].n,3);
 assert.equal((await query('select status from orders where id=$1',[id])).rows[0].status,'paid');
}));
test('failed bundle fulfillment rolls back all component grants and keeps order pending',()=>as('authenticated',uid.buyer,async()=>{
 const {rows}=await insertOrder({items:[{id:'bnd-1',kind:'bundling'}],total:11000,subtotal:11000});const id=rows[0].id;
 await query("select set_config('request.jwt.claim.sub',$1,true)",[uid.admin]);
 await query("update products set is_active=false,access_url='' where id='mw-2'");
 await db.exec('savepoint approval');await assert.rejects(query('select approve_ags_order($1)',[id]),/belum memiliki akses/);await db.exec('rollback to savepoint approval');
 assert.equal((await query('select count(*)::int n from user_library where user_id=$1',[uid.buyer])).rows[0].n,0);
 assert.equal((await query('select status from orders where id=$1',[id])).rows[0].status,'pending');
}));
test('purchased private file becomes readable only by its buyer',()=>as('authenticated',uid.buyer,async()=>{
 const {rows}=await insertOrder();await query("select set_config('request.jwt.claim.sub',$1,true)",[uid.admin]);await query('select approve_ags_order($1)',[rows[0].id]);
 await query("select set_config('request.jwt.claim.sub',$1,true)",[uid.buyer]);assert.equal((await query("select name from storage.objects where bucket_id='product-files'")).rows.length,1);
 await query("select set_config('request.jwt.claim.sub',$1,true)",[uid.stranger]);assert.equal((await query("select name from storage.objects where bucket_id='product-files'")).rows.length,0);
}));
test('email claim rejects rapid duplicates',()=>as('authenticated',uid.buyer,async()=>{
 const {rows}=await insertOrder();await query("select set_config('request.jwt.claim.sub',$1,true)",[uid.admin]);await query('select approve_ags_order($1)',[rows[0].id]);
 assert.equal((await query('select claim_ags_email($1) claimed',[rows[0].id])).rows[0].claimed,true);
 await assert.rejects(query('select claim_ags_email($1)',[rows[0].id]),/60 detik/);
}));
test('private buckets and structural privileges are locked',async()=>{
 assert.deepEqual((await query("select public from storage.buckets where id in ('product-files','payment-proofs')")).rows,[{public:false},{public:false}]);
 for(const role of ['anon','authenticated']) assert.equal((await query("select has_table_privilege($1,'public.orders','TRUNCATE') permitted",[role])).rows[0].permitted,false);
});
