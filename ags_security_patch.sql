-- AGS only: production project lioiufvcrjgkuqzqxhhb.
-- Apply with matching frontend update. Existing purchases and product links are preserved.
create schema if not exists ags_private;
revoke all on schema ags_private from public, anon, authenticated;
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('member','creator','admin'));
alter table public.products add column if not exists owner_id uuid references public.profiles(id) default auth.uid();
alter table public.orders add column if not exists fulfilled_product_ids text[];
alter table public.orders add column if not exists email_attempted_at timestamptz;

create or replace function ags_private.guard_profile() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is not null and not public.is_admin() and (new.role is distinct from old.role or new.is_premium is distinct from old.is_premium or new.email is distinct from old.email or new.id is distinct from old.id) then
  raise exception 'Role, email dan lisensi hanya dapat diubah admin';
 end if;
 return new;
end $$;
create trigger ags_guard_profile before update on public.profiles for each row execute function ags_private.guard_profile();
drop policy if exists "Users update own safe fields" on public.profiles;
create policy "Users update own safe fields" on public.profiles for update to authenticated using ((select auth.uid())=id) with check ((select auth.uid())=id);

-- Table-level SELECT must be revoked before column-level grants can protect access_url.
revoke select on public.products from public, anon, authenticated;
grant select(id,space,tag,title,format,format_label,price,description,contents,banner_url,is_featured,is_active,created_at,owner_id) on public.products to anon,authenticated;
drop policy if exists "Public read active products" on public.products;
create policy "Public read active products" on public.products for select using (is_active or public.is_admin() or owner_id=(select auth.uid()));
create policy "Creators insert own products" on public.products for insert to authenticated with check (owner_id=(select auth.uid()) and exists(select 1 from public.profiles where id=(select auth.uid()) and role='creator'));
create policy "Creators update own products" on public.products for update to authenticated using (owner_id=(select auth.uid()) and exists(select 1 from public.profiles where id=(select auth.uid()) and role='creator')) with check (owner_id=(select auth.uid()) and exists(select 1 from public.profiles where id=(select auth.uid()) and role='creator'));
create or replace function public.get_managed_products() returns setof public.products language sql security definer set search_path='' as $$
 select p.* from public.products p where auth.uid() is not null and (public.is_admin() or (p.owner_id=auth.uid() and exists(select 1 from public.profiles u where u.id=auth.uid() and u.role='creator'))) order by p.created_at desc;
$$;
revoke all on function public.get_managed_products() from public,anon;
grant execute on function public.get_managed_products() to authenticated;

-- A payment can only be approved atomically; product links come from the database.
create or replace function public.approve_ags_order(order_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare o public.orders; it jsonb; p public.products; ids text[]='{}'; bid text; components text[];
begin
 if auth.uid() is null or not public.is_admin() then raise exception 'Admin diperlukan'; end if;
 select * into o from public.orders where id=order_id for update;
 if not found then raise exception 'Pesanan tidak ditemukan'; end if;
 if o.status='paid' then return jsonb_build_object('ok',true,'already_paid',true); end if;
 if o.status<>'pending' or o.user_id is null then raise exception 'Pesanan tidak dapat disetujui'; end if;
 for it in select value from jsonb_array_elements(o.items) loop
  if it->>'kind'='premium' and it->>'id'='premium-tier' then
   update public.profiles set is_premium=true where id=o.user_id;
  else
   if it->>'kind'='bundling' then
    components=case it->>'id' when 'bnd-1' then array['ss-1','mw-1','mw-2'] when 'bnd-2' then array['bb-1','fr-2','fr-1'] when 'bnd-3' then array['bb-2','cr-1','cr-2'] else null end;
    if components is null then raise exception 'Paket tidak valid'; end if;
   elsif it->>'kind'='product' then components=array[it->>'id'];
   else raise exception 'Jenis produk belum didukung verifikasi otomatis'; end if;
   foreach bid in array components loop
    select * into p from public.products where id=bid;
    if not found or p.access_url='' then raise exception 'Produk % belum memiliki akses. Lengkapi sebelum ACC.',bid; end if;
    insert into public.user_library(user_id,product_id,product_title,product_meta,access_url)
      values(o.user_id,p.id,p.title,p.space||' · '||p.format_label,p.access_url)
      on conflict(user_id,product_id) do update set access_url=excluded.access_url,product_title=excluded.product_title,product_meta=excluded.product_meta;
    ids=array_append(ids,p.id);
   end loop;
  end if;
 end loop;
 update public.orders set status='paid',paid_at=now(),fulfilled_product_ids=ids,email_sent=false where id=o.id;
 return jsonb_build_object('ok',true,'products',ids);
end $$;
revoke all on function public.approve_ags_order(uuid) from public,anon;
grant execute on function public.approve_ags_order(uuid) to authenticated;

-- Validate and normalize every new order, including direct REST calls.
-- Referral campaigns stay closed until real ambassador codes have been provisioned.
create table ags_private.ambassadors(code text primary key check(code ~ '^[A-Z0-9_-]{4,40}$'), user_id uuid not null references public.profiles(id), active boolean not null default true);
alter table ags_private.ambassadors enable row level security;
create or replace function public.quote_ags_order(cart jsonb, referral text default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare it jsonb; p public.products; price int; subtotal int=0; normalized jsonb='[]'; seen text[]='{}'; aid uuid; components text[]; pid text;
begin
 if auth.uid() is null then raise exception 'Login diperlukan'; end if;
 if jsonb_typeof(cart)<>'array' or jsonb_array_length(cart) not between 1 and 30 then raise exception 'Keranjang tidak valid'; end if;
 for it in select value from jsonb_array_elements(cart) loop
  pid=it->>'id';
  if pid is null or pid=any(seen) then raise exception 'Produk kosong atau duplikat'; end if;
  seen=array_append(seen,pid);
  if pid='premium-tier' and it->>'kind'='premium' then
   price=15000; normalized=normalized||jsonb_build_array(jsonb_build_object('id',pid,'title','Premium Lifetime','kind','premium','price',price));
  elsif it->>'kind'='bundling' then
   components=case pid when 'bnd-1' then array['ss-1','mw-1','mw-2'] when 'bnd-2' then array['bb-1','fr-2','fr-1'] when 'bnd-3' then array['bb-2','cr-1','cr-2'] else null end;
   if components is null or (select count(*) from public.products where id=any(components) and is_active and access_url<>'')<>3 then raise exception 'Paket belum tersedia: produk penyusun belum lengkap'; end if;
   price=case pid when 'bnd-1' then 11000 when 'bnd-2' then 12000 else 10000 end;
   normalized=normalized||jsonb_build_array(jsonb_build_object('id',pid,'title',case pid when 'bnd-1' then 'Paket Anti-Stres & Rapi Uang' when 'bnd-2' then 'Paket Sukses Kuliah & Karier' else 'Paket Fokus & Berani Berkarya' end,'kind','bundling','price',price));
  elsif it->>'kind'='product' then
   select * into p from public.products where id=pid and is_active and access_url<>'';
   if not found then raise exception 'Produk % belum tersedia untuk dibeli',pid; end if;
   price=p.price;
   normalized=normalized||jsonb_build_array(jsonb_build_object('id',p.id,'title',p.title,'kind','product','price',price,'meta',p.space||' · '||p.format_label));
  else raise exception 'Jenis produk tidak tersedia'; end if;
  subtotal=subtotal+price;
 end loop;
 if nullif(trim(referral),'') is not null then
  select user_id into aid from ags_private.ambassadors where code=upper(trim(referral)) and active;
  if aid is null then raise exception 'Kode referral tidak terdaftar'; end if;
  if aid=auth.uid() then raise exception 'Self-referral tidak diperbolehkan'; end if;
 end if;
 return jsonb_build_object('items',normalized,'subtotal',subtotal,'discount_amount',case when aid is null then 0 else round(subtotal*.05)::int end,'total_amount',subtotal-case when aid is null then 0 else round(subtotal*.05)::int end,'ambassador_id',aid);
end $$;
revoke all on function public.quote_ags_order(jsonb,text) from public,anon;
grant execute on function public.quote_ags_order(jsonb,text) to authenticated;
alter table public.orders add column if not exists ambassador_id uuid references public.profiles(id);
create or replace function ags_private.validate_order() returns trigger language plpgsql security definer set search_path='' as $$
declare q jsonb; proof_path text;
begin
 if auth.uid() is null or new.user_id is distinct from auth.uid() then raise exception 'Pemilik pesanan tidak valid'; end if;
 if new.status<>'pending' or new.email_sent or new.paid_at is not null then raise exception 'Status awal pesanan tidak valid'; end if;
 q=public.quote_ags_order(new.items,new.referral_code);
 if new.total_amount<>(q->>'total_amount')::int or new.subtotal<>(q->>'subtotal')::int or new.discount_amount<>(q->>'discount_amount')::int then raise exception 'Harga berubah atau tidak valid. Periksa ulang keranjang sebelum membayar.'; end if;
 proof_path=split_part(new.proof_url,'/payment-proofs/',2);
 if proof_path='' then proof_path=replace(new.proof_url,'storage:payment-proofs/',''); end if;
 if split_part(proof_path,'/',1)<>auth.uid()::text or not exists(select 1 from storage.objects where bucket_id='payment-proofs' and name=proof_path) then raise exception 'Bukti pembayaran tidak valid'; end if;
 new.items=q->'items'; new.ambassador_id=(q->>'ambassador_id')::uuid;
 new.fulfilled_product_ids=null; new.email_attempted_at=null;
 select email,full_name into new.buyer_email,new.buyer_name from public.profiles where id=auth.uid();
 return new;
end $$;
create trigger ags_validate_order before insert on public.orders for each row execute function ags_private.validate_order();

-- Private files: only entitled customers, responsible creators and admins may read.
update storage.buckets set public=false where id in ('payment-proofs','product-files');
drop policy if exists "Public read storage" on storage.objects;
create policy "AGS read banners" on storage.objects for select using(bucket_id='product-banners');
create policy "AGS read own payment proof" on storage.objects for select to authenticated using(bucket_id='payment-proofs' and (public.is_admin() or (storage.foldername(name))[1]=(select auth.uid())::text));
drop policy if exists "Auth upload payment proofs" on storage.objects;
create policy "AGS upload own proof" on storage.objects for insert to authenticated with check(bucket_id='payment-proofs' and (storage.foldername(name))[1]=(select auth.uid())::text);
create or replace function ags_private.can_read_product_file(path text) returns boolean language sql security definer set search_path='' as $$
 select auth.uid() is not null and (public.is_admin() or exists(select 1 from public.products p where p.owner_id=auth.uid() and p.access_url='storage:product-files/'||path) or exists(select 1 from public.user_library l where l.user_id=auth.uid() and (l.access_url='storage:product-files/'||path or l.access_url='https://lioiufvcrjgkuqzqxhhb.supabase.co/storage/v1/object/public/product-files/'||path)));
$$;
grant usage on schema ags_private to authenticated;
grant execute on function ags_private.can_read_product_file(text) to authenticated;
revoke all on function ags_private.can_read_product_file(text) from public,anon;
create policy "AGS read purchased files" on storage.objects for select to authenticated using(bucket_id='product-files' and ags_private.can_read_product_file(name));
create policy "AGS creators upload own assets" on storage.objects for insert to authenticated with check(bucket_id in ('product-files','product-banners') and (storage.foldername(name))[1]=(select auth.uid())::text and exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='creator'));
revoke truncate,references,trigger on all tables in schema public from public,anon,authenticated;
revoke all on function public.handle_new_user() from public,anon,authenticated;

create or replace function public.claim_ags_email(order_id uuid) returns boolean language plpgsql security definer set search_path='' as $$
declare o public.orders;
begin
 if auth.uid() is null or not public.is_admin() then raise exception 'Admin diperlukan'; end if;
 select * into o from public.orders where id=order_id for update;
 if not found or o.status<>'paid' then raise exception 'Pesanan belum terverifikasi'; end if;
 if o.email_sent then return false; end if;
 if o.email_attempted_at>now()-interval '60 seconds' then raise exception 'Tunggu 60 detik sebelum mencoba kembali'; end if;
 update public.orders set email_attempted_at=now() where id=o.id;
 return true;
end $$;
revoke all on function public.claim_ags_email(uuid) from public,anon;
grant execute on function public.claim_ags_email(uuid) to authenticated;

create or replace function ags_private.guard_product() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is not null and not public.is_admin() then
  if new.owner_id is distinct from auth.uid() or (tg_op='UPDATE' and old.owner_id is distinct from auth.uid()) then raise exception 'Produk bukan tanggung jawab creator'; end if;
  if new.access_url like 'storage:%' and new.access_url not like 'storage:product-files/'||auth.uid()::text||'/%' then raise exception 'File harus berasal dari folder creator sendiri'; end if;
  if new.access_url like '%lioiufvcrjgkuqzqxhhb.supabase.co/storage/%' then raise exception 'Gunakan upload file di panel untuk file AGS'; end if;
 end if;
 if new.id !~ '^[A-Za-z0-9_-]{1,80}$' then raise exception 'Kode produk tidak valid'; end if;
 if new.access_url<>'' and new.access_url !~ '^https://' and new.access_url !~ '^storage:product-files/' then raise exception 'Link akses tidak valid'; end if;
 if new.is_active and new.access_url='' then raise exception 'Lengkapi link/file sebelum menayangkan produk'; end if;
 return new;
end $$;
create trigger ags_guard_product before insert or update on public.products for each row execute function ags_private.guard_product();
