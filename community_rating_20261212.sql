-- AGS only. Public aggregates do not expose identities or individual ratings.
create or replace function public.ags_public_community_count()
returns integer
language sql stable security definer set search_path = ''
as $$
  select count(*)::integer from public.profiles;
$$;
revoke all on function public.ags_public_community_count() from public;
grant execute on function public.ags_public_community_count() to anon, authenticated;

create table if not exists public.product_ratings (
  user_id uuid not null references auth.users(id) on delete cascade,
  product_id text not null references public.products(id) on delete cascade,
  rating smallint not null check (rating between 1 and 5),
  created_at timestamptz not null default now(),
  primary key (user_id, product_id)
);
create index if not exists product_ratings_product_id_idx on public.product_ratings(product_id);
alter table public.product_ratings enable row level security;
revoke all on public.product_ratings from public, anon, authenticated;
grant select on public.product_ratings to authenticated;
grant insert (user_id, product_id, rating) on public.product_ratings to authenticated;
grant update (rating) on public.product_ratings to authenticated;

create policy "Read own rating" on public.product_ratings
  for select to authenticated using (user_id = (select auth.uid()));
create policy "Rate an owned product" on public.product_ratings
  for insert to authenticated with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.user_library l
      where l.user_id = (select auth.uid()) and l.product_id = product_ratings.product_id
    )
  );
create policy "Update own owned rating" on public.product_ratings
  for update to authenticated using (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.user_library l
      where l.user_id = (select auth.uid()) and l.product_id = product_ratings.product_id
    )
  ) with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.user_library l
      where l.user_id = (select auth.uid()) and l.product_id = product_ratings.product_id
    )
  );

create or replace function public.ags_product_rating_summary()
returns table (product_id text, average_rating numeric, rating_count integer)
language sql stable security definer set search_path = ''
as $$
  select r.product_id, round(avg(r.rating)::numeric, 1), count(*)::integer
  from public.product_ratings r
  join public.products p on p.id = r.product_id
  where p.is_active = true
  group by r.product_id;
$$;
revoke all on function public.ags_product_rating_summary() from public;
grant execute on function public.ags_product_rating_summary() to anon, authenticated;
