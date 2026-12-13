-- AGS: only a buyer of this particular product can submit its 1–5 star rating.
-- An access grant made for a free testimonial or reward does not count as a purchase.
create or replace function public.ags_has_paid_product_purchase(p_product_id text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.orders o
    where o.user_id = (select auth.uid())
      and o.status = 'paid'
      and (
        p_product_id = any(coalesce(o.fulfilled_product_ids, array[]::text[]))
        or exists (
          select 1 from jsonb_array_elements(o.items) item
          where (item->>'kind' = 'product' and item->>'id' = p_product_id)
             or (item->>'kind' = 'bundling'
               and jsonb_typeof(item->'product_ids') = 'array'
               and item->'product_ids' ? p_product_id)
        )
      )
  );
$$;
revoke all on function public.ags_has_paid_product_purchase(text) from public, anon;
grant execute on function public.ags_has_paid_product_purchase(text) to authenticated;

drop policy if exists "Rate an owned product" on public.product_ratings;
drop policy if exists "Update own owned rating" on public.product_ratings;
create policy "Rate a purchased product" on public.product_ratings
  for insert to authenticated with check (
    user_id = (select auth.uid())
    and public.ags_has_paid_product_purchase(product_id)
    and exists (select 1 from public.user_library l
      where l.user_id = (select auth.uid()) and l.product_id = product_ratings.product_id)
  );
create policy "Update own purchased rating" on public.product_ratings
  for update to authenticated using (
    user_id = (select auth.uid())
    and public.ags_has_paid_product_purchase(product_id)
  ) with check (
    user_id = (select auth.uid())
    and public.ags_has_paid_product_purchase(product_id)
  );
