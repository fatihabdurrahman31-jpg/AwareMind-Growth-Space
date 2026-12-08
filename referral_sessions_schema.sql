-- AGS only: official Batch 8 referral attribution and admin-priced mentoring.
-- Official roster PII is imported separately into the private schema, never committed.
create table public.ags_mentoring_services (
 id text primary key check(id ~ '^mentor-[a-z-]{2,40}$'),
 title text not null check(length(title) between 1 and 160),
 duration_minutes integer not null check(duration_minutes between 15 and 240),
 price integer not null check(price between 1 and 10000000),
 is_active boolean not null default true,
 revision uuid not null default gen_random_uuid(),
 updated_at timestamptz not null default now()
);
alter table public.ags_mentoring_services enable row level security;
revoke all on public.ags_mentoring_services from public,anon,authenticated;
grant select on public.ags_mentoring_services to anon,authenticated;
create policy "Read active mentoring or admin drafts" on public.ags_mentoring_services for select to anon,authenticated using(is_active or public.is_admin());
insert into public.ags_mentoring_services(id,title,duration_minutes,price) values
 ('mentor-self-space','Self Space & Regulasi Kebiasaan',45,25000),
 ('mentor-interpersonal','Interpersonal & Komunikasi',45,25000),
 ('mentor-brain-boost','Brain Boost & Strategi Belajar',45,30000),
 ('mentor-money-wise','Money Wise & Budget Mahasiswa',60,35000),
 ('mentor-future-ready','Future Ready: Bedah CV & Beasiswa',60,50000),
 ('mentor-create','Create: Eksekusi Proyek & Portofolio',60,40000);
create function public.save_ags_mentoring(service_id text,new_price integer,publish boolean,expected_revision uuid) returns uuid
 language plpgsql security definer set search_path='' as $$
declare current_revision uuid; next_revision uuid=gen_random_uuid();
begin
 if auth.uid() is null or not public.is_admin() then raise exception 'Hanya admin boleh mengatur harga sesi'; end if;
 if new_price is null or new_price not between 1 and 10000000 or publish is null then raise exception 'Harga sesi tidak valid'; end if;
 select revision into current_revision from public.ags_mentoring_services where id=service_id for update;
 if not found then raise exception 'Sesi tidak ditemukan'; end if;
 if current_revision is distinct from expected_revision then raise exception 'Harga sesi sudah diubah admin lain. Muat ulang.' using errcode='40001'; end if;
 update public.ags_mentoring_services set price=new_price,is_active=publish,revision=next_revision,updated_at=now() where id=service_id;
 return next_revision;
end $$;
revoke all on function public.save_ags_mentoring(text,integer,boolean,uuid) from public,anon;
grant execute on function public.save_ags_mentoring(text,integer,boolean,uuid) to authenticated;

create table ags_commerce.ambassadors (
 referral_code text primary key check(referral_code ~ '^AMA8(DOP|OXY|SER|END)-[A-Z]+$'),
 owner_email text not null unique check(owner_email=lower(trim(owner_email)) and position('@' in owner_email)>1),
 display_name text not null,
 team text not null check(team in ('DOPAMINE','OXYTOCIN','SEROTONIN','ENDORPHIN')),
 batch integer not null default 8 check(batch=8),
 is_active boolean not null default true,
 created_at timestamptz not null default now()
);
create table ags_commerce.referral_conversions (
 order_id uuid primary key references public.orders(id),
 referral_code text not null references ags_commerce.ambassadors(referral_code),
 buyer_id uuid not null references public.profiles(id),
 is_new_customer boolean not null,
 commission_base integer not null check(commission_base>=0),
 commission_amount integer not null check(commission_amount>=0),
 commission_rate integer not null default 20 check(commission_rate=20),
 created_at timestamptz not null default now()
);
create unique index ags_one_new_customer_referral on ags_commerce.referral_conversions(buyer_id) where is_new_customer;
alter table ags_commerce.ambassadors enable row level security;
alter table ags_commerce.referral_conversions enable row level security;
revoke all on ags_commerce.ambassadors,ags_commerce.referral_conversions from public,anon,authenticated;
create function public.list_ags_ambassadors() returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or not public.is_admin() then raise exception 'Hanya admin boleh melihat daftar ambassador'; end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('code',a.referral_code,'name',a.display_name,'team',a.team,'active',a.is_active,
 'paid_count',(select count(*) from ags_commerce.referral_conversions c where c.referral_code=a.referral_code),
 'new_customers',(select count(*) from ags_commerce.referral_conversions c join public.orders o on o.id=c.order_id where c.referral_code=a.referral_code and c.is_new_customer and o.status='paid'),
 'commission_amount',(select coalesce(sum(c.commission_amount),0) from ags_commerce.referral_conversions c join public.orders o on o.id=c.order_id where c.referral_code=a.referral_code and o.status='paid')) order by a.team,a.display_name),'[]'::jsonb) from ags_commerce.ambassadors a);
end $$;
revoke all on function public.list_ags_ambassadors() from public,anon;
grant execute on function public.list_ags_ambassadors() to authenticated;

alter table public.bookings add column order_id uuid references public.orders(id);
alter table public.bookings add column service_id text references public.ags_mentoring_services(id);
alter table public.bookings add constraint ags_booking_order_service unique(order_id,service_id);
create function ags_commerce.protect_paid_booking() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if (case when tg_op='DELETE' then old.order_id is not null when tg_op='INSERT' then new.order_id is not null else old.order_id is not null or new.order_id is not null end) and not coalesce(public.is_admin(),false) then raise exception 'Hanya admin boleh mengubah sesi berbayar'; end if;
 if tg_op='DELETE' then return old; else return new; end if;
end $$;
revoke all on function ags_commerce.protect_paid_booking() from public,anon,authenticated;
create trigger ags_protect_paid_booking before insert or update or delete on public.bookings for each row execute function ags_commerce.protect_paid_booking();

create or replace function public.quote_ags_checkout(cart jsonb,referral text default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare it jsonb; p public.products; b public.ags_bundles; normalized jsonb='[]'; seen text[]='{}'; ids text[]; pid text; amount integer; sub bigint=0; svc public.ags_mentoring_services; ref ags_commerce.ambassadors; buyer_email text; discount integer=0; code text=nullif(upper(trim(referral)),'');
begin
 if auth.uid() is null then raise exception 'Login diperlukan'; end if;
 if cart is null or jsonb_typeof(cart)<>'array' or jsonb_array_length(cart) not between 1 and 30 then raise exception 'Keranjang tidak valid'; end if;
 if code is not null then
  select * into ref from ags_commerce.ambassadors where referral_code=code and is_active;
  if not found then raise exception 'Kode referral tidak valid atau belum aktif'; end if;
  select lower(trim(email)) into buyer_email from auth.users where id=auth.uid();
  if buyer_email is null or buyer_email=ref.owner_email then raise exception 'Kode referral sendiri tidak boleh digunakan'; end if;
 end if;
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
  elsif it->>'kind'='mentoring' then
   select * into svc from public.ags_mentoring_services where id=pid and is_active;
   if not found then raise exception 'Sesi mentoring belum tersedia. Pilih ulang sesi.'; end if;
   amount=svc.price;
   normalized=normalized||jsonb_build_array(jsonb_build_object('id',svc.id,'title',svc.title,'kind','mentoring','price',amount,'meta','1-on-1 Mentoring · '||svc.duration_minutes||' menit','duration_minutes',svc.duration_minutes,'service_revision',svc.revision,'product_ids','[]'::jsonb));
  elsif it->>'kind'='premium' and pid='premium-tier' then
   amount=15000;
   normalized=normalized||jsonb_build_array(jsonb_build_object('id',pid,'title','Premium Lifetime','kind','premium','price',amount,'meta','Premium Lifetime','product_ids','[]'::jsonb));
  else raise exception 'Jenis produk belum didukung checkout ini'; end if;
  if amount is null or amount<=0 then raise exception 'Harga produk tidak valid'; end if;
  sub=sub+amount;
 end loop;
 if sub>100000000 then raise exception 'Nilai keranjang terlalu besar'; end if;
 if code is not null then discount=round(sub*0.05)::integer; end if;
 return jsonb_build_object('items',normalized,'subtotal',sub,'discount_amount',discount,'total_amount',sub-discount,'referral_code',code);
end $$;
revoke all on function public.quote_ags_checkout(jsonb,text) from public,anon;
grant execute on function public.quote_ags_checkout(jsonb,text) to authenticated;

create or replace function ags_commerce.validate_checkout() returns trigger language plpgsql security definer set search_path='' as $$
declare q jsonb; it jsonb; expected_item jsonb; prefix text='https://lioiufvcrjgkuqzqxhhb.supabase.co/storage/v1/object/public/payment-proofs/'; path text;
begin
 if auth.uid() is null or new.user_id is distinct from auth.uid() then raise exception 'Pemilik pesanan tidak valid'; end if;
 if new.status<>'pending' or new.email_sent or new.paid_at is not null then raise exception 'Status awal pesanan harus pending'; end if;
 q=public.quote_ags_checkout(new.items,new.referral_code);
 for it in select value from jsonb_array_elements(new.items) where value->>'kind'='bundling' loop
  select value into expected_item from jsonb_array_elements(q->'items') where value->>'id'=it->>'id';
  if it->'product_ids' is distinct from expected_item->'product_ids' or it->'bundle_revision' is distinct from expected_item->'bundle_revision' then raise exception 'Isi paket berubah. Periksa ulang keranjang sebelum membayar.'; end if;
 end loop;
 if new.subtotal is distinct from (q->>'subtotal')::int or new.discount_amount is distinct from (q->>'discount_amount')::int or new.total_amount is distinct from (q->>'total_amount')::int then raise exception 'Harga berubah. Periksa keranjang dan nominal pembayaran.'; end if;
 if new.proof_url is null or left(new.proof_url,length(prefix))<>prefix then raise exception 'Bukti pembayaran tidak valid'; end if;
 path=substr(new.proof_url,length(prefix)+1);
 if split_part(path,'/',1)<>auth.uid()::text or not exists(select 1 from storage.objects where bucket_id='payment-proofs' and name=path) then raise exception 'Bukti pembayaran bukan milik akun ini'; end if;
 if new.pay_method='QRIS' and not exists(select 1 from public.app_settings where key='qris_image_url' and value<>'') then raise exception 'QRIS belum dipasang admin. Gunakan DANA atau hubungi admin.'; end if;
 new.referral_code=q->>'referral_code';
 new.items=q->'items'; new.fulfillment_version=1; new.fulfilled_product_ids=null; new.email_attempted_at=null;
 select u.email,coalesce(p.full_name,'Mindbuddy') into new.buyer_email,new.buyer_name from auth.users u join public.profiles p on p.id=u.id where u.id=auth.uid();
 return new;
end $$;

revoke all on function ags_commerce.validate_checkout() from public,anon,authenticated;

create or replace function public.approve_ags_checkout(order_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare o public.orders; it jsonb; pid text; p public.products; ids text[]='{}'; components text[]; eligible boolean; base_amount integer;
begin
 if auth.uid() is null or not public.is_admin() then raise exception 'Hanya admin boleh ACC pembayaran'; end if;
 select * into o from public.orders where id=order_id for update;
 if not found then raise exception 'Pesanan tidak ditemukan'; end if;
 if o.status='paid' then return jsonb_build_object('ok',true,'already_paid',true,'products',coalesce(o.fulfilled_product_ids,'{}')); end if;
 if o.status<>'pending' or o.user_id is null then raise exception 'Pesanan tidak dapat di-ACC'; end if;
 perform 1 from public.profiles where id=o.user_id for update;
 for it in select value from jsonb_array_elements(o.items) loop
  if it->>'kind'='premium' and it->>'id'='premium-tier' then
   update public.profiles set is_premium=true where id=o.user_id;
  elsif it->>'kind'='mentoring' then
   if o.fulfillment_version is distinct from 1 or it->>'id' not in (select id from public.ags_mentoring_services) then raise exception 'Sesi lama perlu diperiksa manual sebelum ACC'; end if;
   insert into public.bookings(user_id,buyer_email,session_title,session_type,slot_label,status,order_id,service_id)
   values(o.user_id,o.buyer_email,it->>'title','Mentoring','Menunggu penentuan jadwal bersama admin','awaiting_schedule',o.id,it->>'id')
   on conflict on constraint ags_booking_order_service do nothing;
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
 if o.referral_code is not null then
  eligible=not exists(select 1 from public.orders previous where previous.user_id=o.user_id and previous.status='paid' and previous.id<>o.id);
  select coalesce(sum((item->>'price')::integer),0) into base_amount from jsonb_array_elements(o.items) item where item->>'kind' in ('product','bundling','premium');
  -- One commission per new customer, 20% before the buyer's 5% discount.
  -- Mentoring is a service and does not create a digital-product commission.
  insert into ags_commerce.referral_conversions(order_id,referral_code,buyer_id,is_new_customer,commission_base,commission_amount)
  values(o.id,o.referral_code,o.user_id,eligible,base_amount,case when eligible then round(base_amount*0.20)::integer else 0 end)
  on conflict on constraint referral_conversions_pkey do nothing;
 end if;
 update public.orders set status='paid',paid_at=now(),fulfilled_product_ids=ids,email_sent=false where id=o.id;
 return jsonb_build_object('ok',true,'already_paid',false,'products',ids);
end $$;
revoke all on function public.approve_ags_checkout(uuid) from public,anon;
grant execute on function public.approve_ags_checkout(uuid) to authenticated;


create function public.get_my_ags_referral() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if auth.uid() is null then raise exception 'Login diperlukan'; end if;
 select jsonb_build_object('code',a.referral_code,'team',a.team,'active',a.is_active,
 'paid_customers',(select count(*) from ags_commerce.referral_conversions c join public.orders o on o.id=c.order_id where c.referral_code=a.referral_code and c.is_new_customer and o.status='paid'),
 'commission_amount',(select coalesce(sum(c.commission_amount),0) from ags_commerce.referral_conversions c join public.orders o on o.id=c.order_id where c.referral_code=a.referral_code and o.status='paid')) into result
 from ags_commerce.ambassadors a join auth.users u on lower(trim(u.email))=a.owner_email where u.id=auth.uid() and u.email_confirmed_at is not null;
 return result;
end $$;
revoke all on function public.get_my_ags_referral() from public,anon;
grant execute on function public.get_my_ags_referral() to authenticated;
