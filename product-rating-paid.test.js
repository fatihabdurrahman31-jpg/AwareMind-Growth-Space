import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

test('free access cannot rate, but paid direct and bundle components can', async () => {
  const db = new PGlite();
  const buyer='20000000-0000-4000-8000-000000000002';
  try {
    await db.exec(`create role anon; create role authenticated;
      create schema auth;
      create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable
        as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      create table public.profiles(id uuid primary key);
      create table public.products(id text primary key,is_active boolean default true);
      create table public.orders(user_id uuid,status text,items jsonb,fulfilled_product_ids text[],total_amount integer);
      create table public.user_library(user_id uuid,product_id text);
      grant usage on schema public,auth to authenticated;
      grant select on public.user_library,public.orders,public.products to authenticated;
      alter table public.user_library enable row level security;
      create policy own_library on public.user_library for select to authenticated using(user_id=auth.uid());
      alter table public.orders enable row level security;
      create policy own_orders on public.orders for select to authenticated using(user_id=auth.uid());`);
    await db.exec(await readFile(new URL('./community_rating_20261212.sql',import.meta.url),'utf8'));
    await db.exec(await readFile(new URL('./product_rating_paid_only_20261213.sql',import.meta.url),'utf8'));
    await db.query('insert into auth.users(id) values($1)',[buyer]);
    await db.query("insert into products(id) values('p-1'),('p-2'),('p-free')");
    await db.query("insert into user_library(user_id,product_id) values($1,'p-1'),($1,'p-2'),($1,'p-free')",[buyer]);
    await db.query("insert into orders(user_id,status,items,fulfilled_product_ids,total_amount) values($1,'paid','[{\"kind\":\"product\",\"id\":\"p-1\"}]',null,5000),($1,'paid','[{\"kind\":\"bundling\",\"id\":\"bundle-1\",\"product_ids\":[\"p-2\"]}]',array['p-2'],8000)",[buyer]);
    await db.exec('begin; set local role authenticated');
    await db.query("select set_config('request.jwt.claim.sub',$1,true)",[buyer]);
    await db.exec('savepoint free_rating');
    await assert.rejects(db.query("insert into product_ratings(user_id,product_id,rating) values($1,'p-free',5)",[buyer]), /row-level security/);
    await db.exec('rollback to free_rating');
    await db.query("insert into product_ratings(user_id,product_id,rating) values($1,'p-1',4),($1,'p-2',5)",[buyer]);
    await db.query("update product_ratings set rating=3 where user_id=$1 and product_id='p-1'",[buyer]);
    const rows=(await db.query("select product_id,rating from product_ratings order by product_id")).rows;
    assert.deepEqual(rows,[{product_id:'p-1',rating:3},{product_id:'p-2',rating:5}]);
    await db.exec('rollback');
  } finally { await db.close(); }
});
