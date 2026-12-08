-- AGS only: bundles, server-validated manual checkout, atomic fulfillment, QRIS.
-- Existing product content, roles and historical orders are not rewritten.
create schema if not exists ags_commerce;
revoke all on schema ags_commerce from public,anon,authenticated;
create table public.ags_bundles (
 id text primary key check (id ~ '^[a-z0-9-]{3,60}$'),
 title text not null check(length(title) between 1 and 160),
 description text not null default '' check(length(description)<=1500),
 price integer not null check(price between 1 and 10000000),
 is_active boolean not null default false,
 revision uuid not null default gen_random_uuid(),
 updated_at timestamptz not null default now()
);
create table public.ags_bundle_items (
 bundle_id text not null references public.ags_bundles(id),
 product_id text not null references public.products(id),
 position integer not null check(position between 1 and 3),
 primary key(bundle_id,product_id), unique(bundle_id,position)
);
alter table public.ags_bundles enable row level security;
alter table public.ags_bundle_items enable row level security;
revoke all on public.ags_bundles,public.ags_bundle_items from public,anon,authenticated;
grant select on public.ags_bundles,public.ags_bundle_items to anon,authenticated;
create policy "Read published bundles or admin drafts" on public.ags_bundles for select to anon,authenticated using(is_active or public.is_admin());
create policy "Read published bundle components or admin drafts" on public.ags_bundle_items for select to anon,authenticated using(exists(select 1 from public.ags_bundles b where b.id=bundle_id and (b.is_active or public.is_admin())));
-- Keep the three existing package identities, but require explicit product selection.
insert into public.ags_bundles(id,title,price) values
 ('bnd-1','Paket Anti-Stres & Rapi Uang',11000),
 ('bnd-2','Paket Sukses Kuliah & Karier',12000),
 ('bnd-3','Paket Fokus & Berani Berkarya',10000);
alter table public.orders add column fulfilled_product_ids text[];
alter table public.orders add column fulfillment_version integer;
alter table public.orders add column checkout_request_id uuid;
alter table public.orders add column email_attempted_at timestamptz;
create unique index ags_checkout_request_unique on public.orders(user_id,checkout_request_id) where checkout_request_id is not null;

create function public.list_ags_bundles() returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object(
 'id',b.id,'title',b.title,'description',b.description,'price',b.price,'is_active',b.is_active,'revision',b.revision,
 'ready',(select count(*)=3 and bool_and(p.is_active and p.access_url ~ '^https?://') from public.ags_bundle_items i join public.products p on p.id=i.product_id where i.bundle_id=b.id),
 'normal_price',(select coalesce(sum(p.price),0) from public.ags_bundle_items i join public.products p on p.id=i.product_id where i.bundle_id=b.id),
 'products',(select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'title',p.title,'space',p.space) order by i.position),'[]'::jsonb) from public.ags_bundle_items i join public.products p on p.id=i.product_id where i.bundle_id=b.id)
 ) order by b.id),'[]'::jsonb) from public.ags_bundles b where b.is_active or (auth.uid() is not null and public.is_admin());
$$;
revoke all on function public.list_ags_bundles() from public;
grant execute on function public.list_ags_bundles() to anon,authenticated;

create function public.save_ags_bundle(bundle_id text,bundle_title text,bundle_description text,bundle_price integer,product_ids text[],publish boolean,expected_revision uuid default null) returns uuid language plpgsql security definer set search_path='' as $$
declare b public.ags_bundles; next_revision uuid=gen_random_uuid(); n integer;
begin
 if auth.uid() is null or not public.is_admin() then raise exception 'Hanya admin boleh mengatur paket'; end if;
 if bundle_id is null or bundle_id !~ '^[a-z0-9-]{3,60}$' or nullif(trim(bundle_title),'') is null or length(bundle_title)>160 or bundle_description is null or length(bundle_description)>1500 or bundle_price is null or bundle_price not between 1 and 10000000 or publish is null then raise exception 'Data paket tidak valid'; end if;
 if product_ids is null or cardinality(product_ids)>3 or cardinality(product_ids)<>(select count(distinct x) from unnest(product_ids)x) then raise exception 'Pilih maksimal tiga produk berbeda'; end if;
 if (select count(*) from public.products where id=any(product_ids))<>cardinality(product_ids) then raise exception 'Produk penyusun tidak ditemukan'; end if;
 if publish and (cardinality(product_ids)<>3 or (select count(*) from public.products where id=any(product_ids) and is_active and access_url ~ '^https?://')<>3) then raise exception 'Paket tayang memerlukan tiga produk aktif dengan link akses valid'; end if;
 select * into b from public.ags_bundles where id=bundle_id for update;
 if found then
  if b.revision is distinct from expected_revision then raise exception 'Paket sudah diubah admin lain. Muat ulang sebelum menyimpan.' using errcode='40001'; end if;
  update public.ags_bundles set title=trim(bundle_title),description=bundle_description,price=bundle_price,is_active=publish,revision=next_revision,updated_at=now() where id=bundle_id;
 else
  if expected_revision is not null then raise exception 'Paket tidak ditemukan'; end if;
  insert into public.ags_bundles(id,title,description,price,is_active,revision) values(bundle_id,trim(bundle_title),bundle_description,bundle_price,publish,next_revision);
 end if;
 delete from public.ags_bundle_items i where i.bundle_id=save_ags_bundle.bundle_id;
 insert into public.ags_bundle_items(bundle_id,product_id,position) select save_ags_bundle.bundle_id,x,ord from unnest(product_ids) with ordinality t(x,ord);
 return next_revision;
end $$;
revoke all on function public.save_ags_bundle(text,text,text,integer,text[],boolean,uuid) from public,anon;
grant execute on function public.save_ags_bundle(text,text,text,integer,text[],boolean,uuid) to authenticated;

create function public.quote_ags_checkout(cart jsonb,referral text default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare it jsonb; p public.products; b public.ags_bundles; normalized jsonb='[]'; seen text[]='{}'; ids text[]; pid text; amount integer; sub bigint=0;
begin
 if auth.uid() is null then raise exception 'Login diperlukan'; end if;
 if cart is null or jsonb_typeof(cart)<>'array' or jsonb_array_length(cart) not between 1 and 30 then raise exception 'Keranjang tidak valid'; end if;
 if nullif(trim(referral),'') is not null then raise exception 'Kode referral belum diaktifkan. Hapus kode untuk melanjutkan tanpa diskon.'; end if;
 for it in select value from jsonb_array_elements(cart) loop
  pid=it->>'id';
  if pid is null or pid=any(seen) then raise exception 'Produk kosong atau duplikat'; end if;
  seen=array_append(seen,pid);
  if it->>'kind'='bundling' then
   select * into b from public.ags_bundles where id=pid and is_active;
   if not found then raise exception 'Paket belum tersedia'; end if;
   select array_agg(cp.id order by i.position) into ids from public.ags_bundle_items i join public.products cp on cp.id=i.product_id where i.bundle_id=pid and cp.is_active and cp.access_url ~ '^https?://';
   if coalesce(cardinality(ids),0)<>3 then raise exception 'Produk penyusun paket belum lengkap. Hubungi admin sebelum membayar.'; end if;
   amount=b.price;
   normalized=normalized||jsonb_build_array(jsonb_build_object('id',b.id,'title',b.title,'kind','bundling','price',amount,'meta','Paket 3 Produk','product_ids',to_jsonb(ids),'bundle_revision',b.revision));
  elsif it->>'kind'='product' then
   select * into p from public.products where id=pid and is_active and access_url ~ '^https?://';
   if not found then raise exception 'Produk % belum siap dibeli',pid; end if;
   amount=p.price;
   normalized=normalized||jsonb_build_array(jsonb_build_object('id',p.id,'title',p.title,'kind','product','price',amount,'meta',p.space||' · '||p.format_label,'product_ids',jsonb_build_array(p.id)));
  elsif it->>'kind'='premium' and pid='premium-tier' then
   amount=15000;
   normalized=normalized||jsonb_build_array(jsonb_build_object('id',pid,'title','Premium Lifetime','kind','premium','price',amount,'meta','Premium Lifetime','product_ids','[]'::jsonb));
  else raise exception 'Jenis produk belum didukung checkout ini'; end if;
  if amount is null or amount<=0 then raise exception 'Harga produk tidak valid'; end if;
  sub=sub+amount;
 end loop;
 if sub>100000000 then raise exception 'Nilai keranjang terlalu besar'; end if;
 return jsonb_build_object('items',normalized,'subtotal',sub,'discount_amount',0,'total_amount',sub);
end $$;
revoke all on function public.quote_ags_checkout(jsonb,text) from public,anon;
grant execute on function public.quote_ags_checkout(jsonb,text) to authenticated;

create function ags_commerce.validate_checkout() returns trigger language plpgsql security definer set search_path='' as $$
declare q jsonb; it jsonb; expected_item jsonb; prefix text='https://lioiufvcrjgkuqzqxhhb.supabase.co/storage/v1/object/public/payment-proofs/'; path text;
begin
 if auth.uid() is null or new.user_id is distinct from auth.uid() then raise exception 'Pemilik pesanan tidak valid'; end if;
 if new.status<>'pending' or new.email_sent or new.paid_at is not null then raise exception 'Status awal pesanan harus pending'; end if;
 q=public.quote_ags_checkout(new.items,new.referral_code);
 for it in select value from jsonb_array_elements(new.items) where value->>'kind'='bundling' loop
  select value into expected_item from jsonb_array_elements(q->'items') where value->>'id'=it->>'id';
  if it->'product_ids' is distinct from expected_item->'product_ids' or it->'bundle_revision' is distinct from expected_item->'bundle_revision' then raise exception 'Isi paket berubah. Periksa ulang keranjang sebelum membayar.'; end if;
 end loop;
 if new.subtotal is distinct from (q->>'subtotal')::int or new.discount_amount is distinct from 0 or new.total_amount is distinct from (q->>'total_amount')::int then raise exception 'Harga berubah. Periksa keranjang dan nominal pembayaran.'; end if;
 if new.proof_url is null or left(new.proof_url,length(prefix))<>prefix then raise exception 'Bukti pembayaran tidak valid'; end if;
 path=substr(new.proof_url,length(prefix)+1);
 if split_part(path,'/',1)<>auth.uid()::text or not exists(select 1 from storage.objects where bucket_id='payment-proofs' and name=path) then raise exception 'Bukti pembayaran bukan milik akun ini'; end if;
 if new.pay_method='QRIS' and not exists(select 1 from public.app_settings where key='qris_image_url' and value<>'') then raise exception 'QRIS belum dipasang admin. Gunakan DANA atau hubungi admin.'; end if;
 new.items=q->'items'; new.fulfillment_version=1; new.fulfilled_product_ids=null; new.email_attempted_at=null;
 select email,coalesce(full_name,'Mindbuddy') into new.buyer_email,new.buyer_name from public.profiles where id=auth.uid();
 return new;
end $$;
create trigger ags_validate_checkout before insert on public.orders for each row execute function ags_commerce.validate_checkout();
revoke all on function ags_commerce.validate_checkout() from public,anon,authenticated;

create function public.approve_ags_checkout(order_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare o public.orders; it jsonb; pid text; p public.products; ids text[]='{}'; components text[];
begin
 if auth.uid() is null or not public.is_admin() then raise exception 'Hanya admin boleh ACC pembayaran'; end if;
 select * into o from public.orders where id=order_id for update;
 if not found then raise exception 'Pesanan tidak ditemukan'; end if;
 if o.status='paid' then return jsonb_build_object('ok',true,'already_paid',true,'products',coalesce(o.fulfilled_product_ids,'{}')); end if;
 if o.status<>'pending' or o.user_id is null then raise exception 'Pesanan tidak dapat di-ACC'; end if;
 for it in select value from jsonb_array_elements(o.items) loop
  if it->>'kind'='premium' and it->>'id'='premium-tier' then
   update public.profiles set is_premium=true where id=o.user_id;
  else
   if it->>'kind'='bundling' then
    if o.fulfillment_version is distinct from 1 or jsonb_typeof(it->'product_ids')<>'array' or jsonb_array_length(it->'product_ids')<>3 then raise exception 'Pesanan paket lama belum memiliki rincian produk. Periksa manual sebelum ACC.'; end if;
    select array_agg(x) into components from jsonb_array_elements_text(it->'product_ids') x;
   elsif it->>'kind'='product' then components=array[it->>'id'];
   else raise exception 'Jenis pesanan tidak didukung'; end if;
   foreach pid in array components loop
    select * into p from public.products where id=pid;
    if not found or p.access_url !~ '^https?://' then raise exception 'Akses produk % belum siap; ACC dibatalkan tanpa perubahan',pid; end if;
    insert into public.user_library(user_id,product_id,product_title,product_meta,access_url) values(o.user_id,p.id,p.title,p.space||' · '||p.format_label,p.access_url)
     on conflict(user_id,product_id) do update set product_title=excluded.product_title,product_meta=excluded.product_meta,access_url=excluded.access_url;
    if not pid=any(ids) then ids=array_append(ids,pid); end if;
   end loop;
  end if;
 end loop;
 update public.orders set status='paid',paid_at=now(),fulfilled_product_ids=ids,email_sent=false where id=o.id;
 return jsonb_build_object('ok',true,'already_paid',false,'products',ids);
end $$;
revoke all on function public.approve_ags_checkout(uuid) from public,anon;
grant execute on function public.approve_ags_checkout(uuid) to authenticated;

create function public.claim_ags_order_email(order_id uuid) returns boolean language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not public.is_admin() then raise exception 'Admin diperlukan'; end if;
 update public.orders set email_attempted_at=now() where id=order_id and status='paid' and not email_sent and fulfillment_version=1 and (email_attempted_at is null or email_attempted_at<now()-interval '60 seconds');
 return found;
end $$;
revoke all on function public.claim_ags_order_email(uuid) from public,anon;
grant execute on function public.claim_ags_order_email(uuid) to authenticated;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('payment-assets','payment-assets',true,5242880,array['image/png','image/jpeg','image/webp']);
create policy "AGS admin upload QRIS" on storage.objects for insert to authenticated with check(bucket_id='payment-assets' and public.is_admin() and (storage.foldername(name))[1]='qris');
create policy "AGS read QRIS images" on storage.objects for select to anon,authenticated using(bucket_id='payment-assets');
create function public.save_ags_qris(object_path text,expected_url text) returns text language plpgsql security definer set search_path='' as $$
declare current_url text; next_url text;
begin
 if auth.uid() is null or not public.is_admin() then raise exception 'Hanya admin boleh mengubah QRIS'; end if;
 if object_path is null or object_path !~ '^qris/[a-f0-9-]+\.(png|jpg|webp)$' or not exists(select 1 from storage.objects where bucket_id='payment-assets' and name=object_path) then raise exception 'Gambar QRIS tidak ditemukan'; end if;
 insert into public.app_settings(key,value) values('qris_image_url','') on conflict(key) do nothing;
 select value into current_url from public.app_settings where key='qris_image_url' for update;
 if current_url is distinct from expected_url then raise exception 'QRIS sudah diubah admin lain. Muat ulang.' using errcode='40001'; end if;
 next_url='https://lioiufvcrjgkuqzqxhhb.supabase.co/storage/v1/object/public/payment-assets/'||object_path;
 update public.app_settings set value=next_url,updated_at=now() where key='qris_image_url';
 return next_url;
end $$;
revoke all on function public.save_ags_qris(text,text) from public,anon;
grant execute on function public.save_ags_qris(text,text) to authenticated;
