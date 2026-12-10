-- AGS production migration applied on 10 December 2026. Do not apply to AMA Buddy.
-- Paid files remain downloadable from Library through authenticated Storage requests.
update storage.buckets set public=false where id='product-files';
drop policy if exists "Public read storage" on storage.objects;
create policy "AGS public product banners" on storage.objects for select to anon,authenticated using (bucket_id='product-banners');
create policy "AGS licensed product files" on storage.objects for select to authenticated using (
 bucket_id='product-files' and
 (public.is_admin() or exists (
  select 1 from public.user_library l
  where l.user_id=(select auth.uid())
  and l.access_url='https://lioiufvcrjgkuqzqxhhb.supabase.co/storage/v1/object/public/product-files/'||storage.objects.name
 ))
);

-- Keep referral attribution after the promotion, while ending its 10% discount
-- at 18:00 WIB on 12 December 2026. Preserve the currently deployed quote function.
do $migration$
declare definition text;
begin
 select pg_get_functiondef(p.oid) into definition from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='public' and p.proname='quote_ags_checkout'
 and pg_get_function_identity_arguments(p.oid)='cart jsonb, referral text';
 if definition is null or position('if code is not null then discount=round(sub*0.10)::integer; end if;' in definition)=0 then
  raise exception 'Unexpected checkout function; no change applied';
 end if;
 definition:=replace(definition,'if code is not null then discount=round(sub*0.10)::integer; end if;',
 'if code is not null and now() >= timestamptz ''2026-12-09 00:00:00+07'' and now() < timestamptz ''2026-12-12 18:00:00+07'' then discount=round(sub*0.10)::integer; end if;');
 execute definition;
end $migration$;
