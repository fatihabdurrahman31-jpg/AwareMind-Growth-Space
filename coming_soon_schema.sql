-- AGS product teaser: public metadata only, never a purchasable listing.
alter table public.products
  add column if not exists coming_soon boolean not null default false;

alter table public.products
  add constraint ags_coming_soon_without_access
  check (not coming_soon or (not is_active and btrim(access_url) = ''));

create policy "Public read coming soon product teasers"
  on public.products for select to anon, authenticated
  using (coming_soon and not is_active and btrim(access_url) = '');

comment on column public.products.coming_soon is
  'Admin teaser visible in the catalog; no access URL or checkout until published.';
