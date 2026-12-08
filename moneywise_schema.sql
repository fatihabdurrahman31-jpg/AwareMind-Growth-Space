-- AGS Money Wise: separate licensed web products and owner-only financial documents.
create table public.ags_moneywise_documents (
 user_id uuid not null references public.profiles(id) on delete cascade,
 product_id text not null check(product_id in ('mw-1','mw-2')),
 data jsonb not null,
 previous_data jsonb,
 revision uuid not null default gen_random_uuid(),
 updated_at timestamptz not null default now(),
 primary key(user_id,product_id)
);
alter table public.ags_moneywise_documents enable row level security;
revoke all on public.ags_moneywise_documents from public,anon,authenticated;
grant select on public.ags_moneywise_documents to authenticated;
create function public.can_use_ags_moneywise(product_key text) returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and product_key in ('mw-1','mw-2') and (
 exists(select 1 from public.profiles where id=auth.uid() and role='admin') or
 exists(select 1 from public.user_library where user_id=auth.uid() and product_id=product_key)
 );
$$;
revoke all on function public.can_use_ags_moneywise(text) from public,anon;
grant execute on function public.can_use_ags_moneywise(text) to authenticated;
create policy "Money Wise owners read their licensed documents" on public.ags_moneywise_documents for select to authenticated using(user_id=auth.uid() and public.can_use_ags_moneywise(product_id));
create function ags_commerce.mw_integer(value jsonb,minimum numeric default 0,maximum numeric default 1000000000) returns boolean language sql immutable set search_path='' as $$
 select coalesce(case when jsonb_typeof(value)='number' then (value#>>'{}')::numeric between minimum and maximum and trunc((value#>>'{}')::numeric)=(value#>>'{}')::numeric else false end,false);
$$;
create function ags_commerce.mw_date(value text) returns boolean language plpgsql immutable set search_path='' as $$
begin
 if value is null or value !~ '^\d{4}-\d{2}-\d{2}$' then return false; end if;
 return to_char(value::date,'YYYY-MM-DD')=value;
exception when others then return false;
end $$;
create function ags_commerce.validate_moneywise(product_key text,doc jsonb) returns void language plpgsql set search_path='' as $$
declare v jsonb; k text; seen text[]='{}'; cat text;
begin
 if doc is null or jsonb_typeof(doc)<>'object' or doc->'schemaVersion' is distinct from '1'::jsonb or octet_length(doc::text)>400000 then raise exception 'Dokumen Money Wise tidak valid'; end if;
 if product_key='mw-1' then
  if exists(select 1 from jsonb_object_keys(doc)x where x not in ('schemaVersion','openingBalance','transactions','budgets','goals')) or not ags_commerce.mw_integer(doc->'openingBalance',-1000000000) or jsonb_typeof(doc->'transactions') is distinct from 'array' or jsonb_typeof(doc->'budgets') is distinct from 'object' or jsonb_typeof(doc->'goals') is distinct from 'array' then raise exception 'Struktur budget tidak valid'; end if;
  if jsonb_array_length(doc->'transactions')>1500 or jsonb_array_length(doc->'goals')>30 then raise exception 'Jumlah catatan melewati batas'; end if;
  for v in select value from jsonb_array_elements(doc->'transactions') loop
   if jsonb_typeof(v)<>'object' then raise exception 'Transaksi tidak valid'; end if;
   if exists(select 1 from jsonb_object_keys(v)x where x not in ('id','date','kind','category','amount','note')) or jsonb_typeof(v->'id') is distinct from 'string' or v->>'id' !~ '^[-a-zA-Z0-9]{1,64}$' or (v->>'id')=any(seen) or not ags_commerce.mw_date(v->>'date') or jsonb_typeof(v->'note') is distinct from 'string' or length(v->>'note')>200 or not ags_commerce.mw_integer(v->'amount',1) then raise exception 'Transaksi tidak valid'; end if;
   if (v->>'kind')='income' then
    if coalesce(v->>'category','') not in ('Uang saku','Kerja sampingan','Beasiswa','Pemasukan lain') then raise exception 'Kategori pemasukan tidak valid'; end if;
   elsif (v->>'kind')='expense' then
    if coalesce(v->>'category','') not in ('Makan & minum','Transportasi','Kuliah','Kebutuhan pribadi','Hiburan','Belanja','Lainnya') then raise exception 'Kategori pengeluaran tidak valid'; end if;
   else raise exception 'Jenis transaksi tidak valid'; end if;
   seen=array_append(seen,v->>'id');
  end loop;
  for k,v in select key,value from jsonb_each(doc->'budgets') loop
   if k not in ('Makan & minum','Transportasi','Kuliah','Kebutuhan pribadi','Hiburan','Belanja','Lainnya') or not ags_commerce.mw_integer(v) then raise exception 'Anggaran tidak valid'; end if;
  end loop;
  seen='{}';
  for v in select value from jsonb_array_elements(doc->'goals') loop
   if jsonb_typeof(v)<>'object' then raise exception 'Target tabungan tidak valid'; end if;
   if exists(select 1 from jsonb_object_keys(v)x where x not in ('id','title','target','saved')) or jsonb_typeof(v->'id') is distinct from 'string' or v->>'id' !~ '^[-a-zA-Z0-9]{1,64}$' or (v->>'id')=any(seen) or jsonb_typeof(v->'title') is distinct from 'string' or coalesce(length(trim(v->>'title')),0) not between 1 and 100 or not ags_commerce.mw_integer(v->'target',1) or not ags_commerce.mw_integer(v->'saved') then raise exception 'Target tabungan tidak valid'; end if;
   seen=array_append(seen,v->>'id');
  end loop;
 elsif product_key='mw-2' then
  if exists(select 1 from jsonb_object_keys(doc)x where x not in ('schemaVersion','startDate','dailyLimit','days')) or not ags_commerce.mw_date(doc->>'startDate') or not ags_commerce.mw_integer(doc->'dailyLimit',1) or jsonb_typeof(doc->'days') is distinct from 'object' then raise exception 'Struktur challenge tidak valid'; end if;
  if (select count(*) from jsonb_object_keys(doc->'days'))>30 then raise exception 'Challenge maksimal 30 hari'; end if;
  for k,v in select key,value from jsonb_each(doc->'days') loop
   if not ags_commerce.mw_date(k) then raise exception 'Tanggal catatan tidak valid'; end if;
   if k::date < (doc->>'startDate')::date or k::date > (doc->>'startDate')::date+29 or jsonb_typeof(v)<>'object' then raise exception 'Catatan di luar periode challenge'; end if;
   if exists(select 1 from jsonb_object_keys(v)x where x not in ('status','spent','reflection','urge')) or coalesce(v->>'status','') not in ('success','essential','spent') or not ags_commerce.mw_integer(v->'spent') or jsonb_typeof(v->'reflection') is distinct from 'string' or length(v->>'reflection')>600 or jsonb_typeof(v->'urge') is distinct from 'string' or length(v->>'urge')>200 or (v->>'status'='success' and v->'spent'<>'0'::jsonb) then raise exception 'Isi jurnal harian tidak valid'; end if;
  end loop;
 else raise exception 'Produk Money Wise tidak dikenal'; end if;
end $$;
revoke all on function ags_commerce.mw_integer(jsonb,numeric,numeric),ags_commerce.mw_date(text),ags_commerce.validate_moneywise(text,jsonb) from public,anon,authenticated;
create function public.load_ags_moneywise(product_key text) returns jsonb language plpgsql security definer set search_path='' as $$
declare doc public.ags_moneywise_documents;
begin
 if not public.can_use_ags_moneywise(product_key) then raise exception 'Produk ini belum dimiliki akunmu' using errcode='42501'; end if;
 select * into doc from public.ags_moneywise_documents where user_id=auth.uid() and product_id=product_key;
 if not found then return jsonb_build_object('data',null,'revision',null,'has_previous',false); end if;
 return jsonb_build_object('data',doc.data,'revision',doc.revision,'has_previous',doc.previous_data is not null);
end $$;
create function public.save_ags_moneywise(product_key text,document_data jsonb,expected_revision uuid default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare doc public.ags_moneywise_documents; next_revision uuid=gen_random_uuid();
begin
 if not public.can_use_ags_moneywise(product_key) then raise exception 'Produk ini belum dimiliki akunmu' using errcode='42501'; end if;
 perform ags_commerce.validate_moneywise(product_key,document_data);
 if expected_revision is null then
  insert into public.ags_moneywise_documents(user_id,product_id,data,revision) values(auth.uid(),product_key,document_data,next_revision) on conflict do nothing;
  if found then return jsonb_build_object('revision',next_revision); end if;
 end if;
 select * into doc from public.ags_moneywise_documents where user_id=auth.uid() and product_id=product_key for update;
 if not found or doc.revision is distinct from expected_revision then raise exception 'Data sudah berubah di perangkat lain. Muat ulang sebelum menyimpan.' using errcode='40001'; end if;
 update public.ags_moneywise_documents set previous_data=data,data=document_data,revision=next_revision,updated_at=now() where user_id=auth.uid() and product_id=product_key;
 return jsonb_build_object('revision',next_revision);
end $$;
revoke all on function public.load_ags_moneywise(text),public.save_ags_moneywise(text,jsonb,uuid) from public,anon;
grant execute on function public.load_ags_moneywise(text),public.save_ags_moneywise(text,jsonb,uuid) to authenticated;
-- Add only the two newly requested products, as drafts until their pages are deployed.
-- Never overwrite a product uploaded by a teammate.
do $$begin if exists(select 1 from public.products where id in ('mw-1','mw-2')) then raise exception 'Kode produk Money Wise sudah dipakai. Tidak ada produk yang ditimpa.'; end if; end $$;
insert into public.products(id,space,tag,title,format,format_label,price,description,contents,access_url,is_active) values
 ('mw-1','Money Wise','Web App','Student Budget Tracker','Web App','Aplikasi Web',8000,'Catat uang saku, pengeluaran, anggaran bulanan, dan target tabungan dalam aplikasi web yang tersimpan di akunmu.','["Pencatatan pemasukan & pengeluaran","Anggaran bulanan per kategori","Target tabungan & laporan","Backup JSON dan ekspor CSV"]','https://awaremind-growthspace.vercel.app/student-budget-tracker.html',false),
 ('mw-2','Money Wise','Web App','30-Day No-Spend Challenge','Web App','Aplikasi Web',5000,'Kalender 30 hari dengan jurnal belanja, catatan kebutuhan dan keinginan, serta evaluasi progres yang tidak menghakimi.','["Kalender challenge 30 hari","Jurnal kebutuhan dan keinginan","Evaluasi progres & estimasi uang tertahan","Backup JSON dan ekspor jurnal CSV"]','https://awaremind-growthspace.vercel.app/no-spend-challenge.html',false);
