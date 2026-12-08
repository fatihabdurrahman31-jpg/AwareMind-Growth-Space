import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {PGlite} from '@electric-sql/pglite';
let db;
const uid={admin:'10000000-0000-4000-8000-000000000001',buyer:'20000000-0000-4000-8000-000000000002',other:'30000000-0000-4000-8000-000000000003'};
const q=(sql,args=[])=>db.query(sql,args);
const claim=id=>q("select set_config('request.jwt.claim.sub',$1,true)",[id||'']);
async function as(id,fn){await db.exec('begin;set local role authenticated');await claim(id);try{return await fn();}finally{await db.exec('rollback');}}
async function draft(ids=['p-1','p-2','p-3'],active=true){const r=(await q("select revision from ags_bundles where id='bnd-1'")).rows[0].revision;return q("select save_ags_bundle('bnd-1','Test Bundle','Unchanged products',10000,$1,$2,$3)",[ids,active,r]);}
const quote=cart=>q('select quote_ags_checkout($1::jsonb) doc',[JSON.stringify(cart)]).then(r=>r.rows[0].doc);
async function order(cart=[{id:'bnd-1',kind:'bundling'}],extra={}){const doc=await quote(cart);const payload={subtotal:doc.subtotal,total:doc.total_amount,proof:`https://lioiufvcrjgkuqzqxhhb.supabase.co/storage/v1/object/public/payment-proofs/${uid.buyer}/proof.png`,status:'pending',method:'DANA',...extra};return (await q(`insert into orders(user_id,buyer_email,items,subtotal,total_amount,discount_amount,proof_url,status,pay_method,checkout_request_id) values($1,'spoof@example.test',$2,$3,$4,0,$5,$6,$7,$8) returning *`,[uid.buyer,JSON.stringify(doc.items),payload.subtotal,payload.total,payload.proof,payload.status,payload.method,payload.request||null])).rows[0];}
async function publishAndBuy(extra={}){await draft();await claim(uid.buyer);return order(undefined,extra);}
before(async()=>{
 db=new PGlite();await db.exec(`create role anon;create role authenticated;create schema auth;create schema storage;
 create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}');
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create function auth.role() returns text language sql stable as $$select case when auth.uid() is null then 'anon' else 'authenticated' end$$;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(id uuid default gen_random_uuid(),bucket_id text,name text);
 create function storage.foldername(name text) returns text[] language sql immutable as $$select (string_to_array(name,'/'))[1:array_length(string_to_array(name,'/'),1)-1]$$;
 alter table storage.objects enable row level security;
 grant usage on schema public,auth,storage to anon,authenticated;
 grant select,insert,update,delete on storage.objects to anon,authenticated;`);
 await db.exec((await readFile(new URL('./supabase_schema.sql',import.meta.url),'utf8')).replace('create extension if not exists "pgcrypto";',''));
 await db.exec('grant select,insert,update,delete on all tables in schema public to authenticated;grant select on products,app_settings to anon;');
 await db.exec(await readFile(new URL('./commerce_schema.sql',import.meta.url),'utf8'));
 await db.exec(await readFile(new URL('./coming_soon_schema.sql',import.meta.url),'utf8'));
 for(const [name,id] of Object.entries(uid))await q('insert into auth.users(id,email) values($1,$2)',[id,`${name}@example.test`]);
 await q("update profiles set role='admin' where id=$1",[uid.admin]);
 for(let i=1;i<=4;i++)await q("insert into products(id,space,title,price,access_url) values($1,'Brain Boost',$1,5000,$2)",['p-'+i,'https://example.test/'+i]);
 await q("insert into storage.objects(bucket_id,name) values('payment-proofs',$1),('payment-proofs',$2),('payment-assets','qris/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.png')",[uid.buyer+'/proof.png',uid.other+'/proof.png']);
});
after(async()=>db?.close());
test('non-admin cannot manage bundle, QRIS or approve',()=>as(uid.buyer,async()=>{
 for(const sql of ["select save_ags_bundle('new','x','',1,array['p-1','p-2','p-3'],true,null)","select save_ags_qris('qris/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.png','')","select approve_ags_checkout('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')"]){await db.exec('savepoint deny');await assert.rejects(q(sql),/admin/i);await db.exec('rollback to deny');}
}));
test('drafts are hidden from buyers',()=>as(uid.buyer,async()=>assert.deepEqual((await q('select list_ags_bundles() doc')).rows[0].doc,[])));
test('coming soon metadata is public but cannot be checked out, while drafts stay hidden',()=>as(uid.admin,async()=>{
 await q("insert into products(id,space,title,price,access_url,is_active,coming_soon) values('teaser-1','Interpersonal','Upcoming Guide',7000,'',false,true),('draft-1','Interpersonal','Private Draft',7000,'',false,false)");
 await claim(uid.buyer);
 assert.deepEqual((await q("select id from products where id in ('teaser-1','draft-1') order by id")).rows.map(row=>row.id),['teaser-1']);
 await db.exec('savepoint blocked_checkout');
 await assert.rejects(quote([{id:'teaser-1',kind:'product'}]),/belum siap dibeli/i);
 await db.exec('rollback to blocked_checkout');
 await claim(uid.admin);
 await db.exec('savepoint invalid_teaser');
 await assert.rejects(q("update products set access_url='https://example.test/early' where id='teaser-1'"),/ags_coming_soon_without_access/);
 await db.exec('rollback to invalid_teaser');
}));
test('three real products publish without exposing access URLs',()=>as(uid.admin,async()=>{await draft();await claim(uid.buyer);const list=(await q('select list_ags_bundles() doc')).rows[0].doc;assert.equal(list.length,1);assert.equal(list[0].products.length,3);assert.equal(list[0].ready,true);assert.ok(!JSON.stringify(list).includes('example.test'));}));
test('cannot publish missing or duplicate components',()=>as(uid.admin,async()=>{await assert.rejects(draft(['p-1','p-1','p-3']),/berbeda/);}));
test('cannot publish fewer than three components',()=>as(uid.admin,async()=>assert.rejects(draft(['p-1']),/tiga/)));
test('stale bundle revision cannot overwrite another admin',()=>as(uid.admin,async()=>{const rev=(await q("select revision from ags_bundles where id='bnd-1'")).rows[0].revision;await draft();await assert.rejects(q("select save_ags_bundle('bnd-1','bad','',10000,array['p-1','p-2','p-3'],true,$1)",[rev]),/admin lain/);}));
test('quote validates price and ignores injected links and component IDs',()=>as(uid.admin,async()=>{await draft();await claim(uid.buyer);const doc=await quote([{id:'bnd-1',kind:'bundling',price:1,access_url:'evil',product_ids:['p-4']}]);assert.equal(doc.total_amount,10000);assert.deepEqual(doc.items[0].product_ids,['p-1','p-2','p-3']);assert.ok(!JSON.stringify(doc).includes('evil'));}));
test('unknown referral cannot produce a fake discount',()=>as(uid.buyer,async()=>assert.rejects(q("select quote_ags_checkout('[{\"id\":\"p-1\",\"kind\":\"product\"}]','FAKE')"),/belum diaktifkan/)));
test('forged price is rejected by direct table insert',()=>as(uid.admin,async()=>{await draft();await claim(uid.buyer);await assert.rejects(order(undefined,{total:1}),/Harga berubah/);}));
test('customer cannot insert paid order',()=>as(uid.admin,async()=>{await draft();await claim(uid.buyer);await assert.rejects(order(undefined,{status:'paid'}),/pending/);}));
test('another users proof is rejected',()=>as(uid.admin,async()=>{await draft();await claim(uid.buyer);await assert.rejects(order(undefined,{proof:`https://lioiufvcrjgkuqzqxhhb.supabase.co/storage/v1/object/public/payment-proofs/${uid.other}/proof.png`}),/bukan milik/);}));
test('external proof host is rejected',()=>as(uid.admin,async()=>{await draft();await claim(uid.buyer);await assert.rejects(order(undefined,{proof:`https://evil.test/storage/v1/object/public/payment-proofs/${uid.buyer}/proof.png`}),/tidak valid/);}));
test('QRIS checkout fails until real QRIS is configured',()=>as(uid.admin,async()=>{await draft();await claim(uid.buyer);await assert.rejects(order(undefined,{method:'QRIS'}),/belum dipasang/);}));
test('DANA checkout snapshots all bundle IDs and account email',()=>as(uid.admin,async()=>{const o=await publishAndBuy();assert.equal(o.buyer_email,'buyer@example.test');assert.equal(o.fulfillment_version,1);assert.deepEqual(o.items[0].product_ids,['p-1','p-2','p-3']);assert.equal(o.status,'pending');}));
test('ACC grants three real products, repeat ACC does not duplicate',()=>as(uid.admin,async()=>{const o=await publishAndBuy();await claim(uid.admin);await q('select approve_ags_checkout($1)',[o.id]);const again=(await q('select approve_ags_checkout($1) doc',[o.id])).rows[0].doc;assert.equal(again.already_paid,true);const rows=(await q('select product_id,access_url from user_library where user_id=$1 order by product_id',[uid.buyer])).rows;assert.deepEqual(rows.map(x=>x.product_id),['p-1','p-2','p-3']);assert.ok(rows.every(x=>x.access_url.startsWith('https://example.test/')));}));
test('changing future bundle contents preserves the purchased snapshot',()=>as(uid.admin,async()=>{const o=await publishAndBuy();await claim(uid.admin);await draft(['p-1','p-2','p-4']);await q('select approve_ags_checkout($1)',[o.id]);assert.deepEqual((await q('select product_id from user_library order by product_id')).rows.map(x=>x.product_id),['p-1','p-2','p-3']);}));
test('one inaccessible component rolls back all fulfillment and keeps pending',()=>as(uid.admin,async()=>{const o=await publishAndBuy();await claim(uid.admin);await q("update products set access_url='' where id='p-3'");await db.exec('savepoint acc');await assert.rejects(q('select approve_ags_checkout($1)',[o.id]),/ACC dibatalkan/);await db.exec('rollback to acc');assert.equal((await q('select count(*)::int n from user_library')).rows[0].n,0);assert.equal((await q('select status from orders where id=$1',[o.id])).rows[0].status,'pending');}));
test('overlap between bundle and product creates one entitlement per product',()=>as(uid.admin,async()=>{await draft();await claim(uid.buyer);const o=await order([{id:'bnd-1',kind:'bundling'},{id:'p-1',kind:'product'}]);await claim(uid.admin);await q('select approve_ags_checkout($1)',[o.id]);assert.equal((await q('select count(*)::int n from user_library')).rows[0].n,3);}));
test('new checkout requests are idempotent by user request UUID',()=>as(uid.admin,async()=>{await publishAndBuy({request:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'});await assert.rejects(order(undefined,{request:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'}),/duplicate key/);}));
test('only owning buyer can read fulfilled library',()=>as(uid.admin,async()=>{const o=await publishAndBuy();await claim(uid.admin);await q('select approve_ags_checkout($1)',[o.id]);await claim(uid.other);assert.equal((await q('select count(*)::int n from user_library')).rows[0].n,0);}));
test('QRIS validates storage existence and rejects stale overwrites',()=>as(uid.admin,async()=>{const url=(await q("select save_ags_qris('qris/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.png','') url")).rows[0].url;assert.ok(url.endsWith('.png'));await db.exec('savepoint stale');await assert.rejects(q("select save_ags_qris('qris/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.png','')"),/admin lain/);await db.exec('rollback to stale');await assert.rejects(q("select save_ags_qris('qris/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.png',$1)",[url]),/tidak ditemukan/);}));
test('regular member cannot upload a QRIS image',()=>as(uid.buyer,async()=>assert.rejects(q("insert into storage.objects(bucket_id,name) values('payment-assets','qris/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.png')"),/row-level security/)));
test('email claim is limited to one concurrent attempt',()=>as(uid.admin,async()=>{const o=await publishAndBuy();await claim(uid.admin);await q('select approve_ags_checkout($1)',[o.id]);assert.equal((await q('select claim_ags_order_email($1) yes',[o.id])).rows[0].yes,true);assert.equal((await q('select claim_ags_order_email($1) yes',[o.id])).rows[0].yes,false);}));
test('HTML inline scripts remain syntactically valid',async()=>{for(const name of ['index.html','admin.html']){const html=await readFile(new URL(name,import.meta.url),'utf8');for(const m of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g))if(m[1].trim())new vm.Script(m[1]);}});
test('coming soon cards expose a preview but no purchase action',async()=>{
 const html=await readFile(new URL('./index.html',import.meta.url),'utf8');
 const start=html.indexOf('    function buildProductCard(');
 const end=html.indexOf('    function renderFeatured(',start);
 const context={state:{library:[]},buildProductVisual:()=>'',formatRp:n=>String(n)};
 vm.createContext(context);vm.runInContext(html.slice(start,end)+'; globalThis.card=buildProductCard;',context);
 const teaser=context.card({id:'teaser-1',title:'Upcoming Guide',tag:'Guide',desc:'Draft preview',price:7000,comingSoon:true});
 assert.match(teaser,/Coming Soon/);assert.match(teaser,/Segera Hadir/);assert.match(teaser,/disabled aria-disabled="true"/);assert.doesNotMatch(teaser,/addToCart\('teaser-1'\)/);
 const live=context.card({id:'live-1',title:'Ready Guide',tag:'Guide',desc:'Ready',price:7000});
 assert.match(live,/addToCart\('live-1'\)/);
});
test('new upcoming products get a unique GS code that can stay after publishing',async()=>{
 const html=await readFile(new URL('./admin.html',import.meta.url),'utf8');
 const start=html.indexOf('    const SPACE_PREFIX =');
 const end=html.indexOf('    function autoSuggestId(',start);
 const context={demoProducts:[{id:'gs-001'},{id:'GS-002'},{id:'ss-1'}]};
 vm.createContext(context);vm.runInContext(html.slice(start,end)+';globalThis.nextId=nextProductId;',context);
 assert.equal(context.nextId('Self Space','coming_soon'),'gs-003');
 assert.equal(context.nextId('Self Space','live'),'ss-2');
});
