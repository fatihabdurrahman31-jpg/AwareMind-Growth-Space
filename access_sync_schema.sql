-- AGS: one authenticated customer snapshot; no caller-supplied user ID.
create function public.get_my_ags_access() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare owner_id uuid=auth.uid();
begin
 if owner_id is null then raise exception 'Login diperlukan'; end if;
 return jsonb_build_object(
  'user_id',owner_id,
  'is_premium',coalesce((select p.is_premium from public.profiles p where p.id=owner_id),false),
  'library',(select coalesce(jsonb_agg(jsonb_build_object('id',l.product_id,'title',coalesce(p.title,l.product_title),'meta',coalesce(p.space||' · '||p.format_label,l.product_meta),'access_url',case when p.access_url ~ '^https?://' then p.access_url when l.access_url ~ '^https?://' then l.access_url else null end) order by l.unlocked_at desc,l.product_id),'[]'::jsonb) from public.user_library l left join public.products p on p.id=l.product_id where l.user_id=owner_id),
  'orders',(select coalesce(jsonb_agg(jsonb_build_object('id',o.id,'status',o.status,'total_amount',o.total_amount,'created_at',o.created_at,'paid_at',o.paid_at,'email_sent',o.email_sent,'fulfilled_product_ids',coalesce(to_jsonb(o.fulfilled_product_ids),'[]'::jsonb),'items',(select coalesce(jsonb_agg(jsonb_build_object('id',item->>'id','kind',item->>'kind','title',item->>'title','product_ids',case when jsonb_typeof(item->'product_ids')='array' then item->'product_ids' else '[]'::jsonb end)),'[]'::jsonb) from jsonb_array_elements(o.items) item)) order by o.created_at desc),'[]'::jsonb) from (select * from public.orders where user_id=owner_id order by created_at desc limit 50) o),
  'bookings',(select coalesce(jsonb_agg(jsonb_build_object('title',b.session_title,'slot',b.slot_label,'type',b.session_type,'status',b.status) order by b.created_at desc),'[]'::jsonb) from public.bookings b where b.user_id=owner_id)
 );
end $$;
revoke all on function public.get_my_ags_access() from public,anon;
grant execute on function public.get_my_ags_access() to authenticated;
