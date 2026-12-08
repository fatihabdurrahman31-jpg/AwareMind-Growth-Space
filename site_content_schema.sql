-- Website copy only. Does not alter product records, roles, Storage or orders.
create or replace function public.save_ags_site_content(
  expected_revision uuid,
  new_entries jsonb,
  editor_manifest text,
  restore_previous boolean default false
) returns jsonb language plpgsql security definer set search_path='' as $$
declare current_doc jsonb; next_entries jsonb; next_doc jsonb; pair record;
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'Hanya admin yang boleh mengedit isi website' using errcode='42501';
  end if;
  if editor_manifest is null or editor_manifest !~ '^[a-f0-9]{24}$' then
    raise exception 'Versi editor tidak valid';
  end if;
  -- INSERT ... ON CONFLICT serializes the first concurrent publication as well.
  insert into public.app_settings(key,value)
    values('site_content_v1','{"revision":null,"entries":{},"previous":null}')
    on conflict(key) do nothing;
  select value::jsonb into current_doc from public.app_settings
    where key='site_content_v1' for update;
  if (current_doc->>'revision')::uuid is distinct from expected_revision then
    raise exception 'Isi website sudah diubah admin lain. Muat ulang dan periksa perubahanmu sebelum menayangkan.' using errcode='40001';
  end if;
  if restore_previous then
    if current_doc->'previous' is null or current_doc->'previous'='null'::jsonb then
      raise exception 'Belum ada versi sebelumnya';
    end if;
    next_entries=current_doc->'previous'->'entries';
  else
    next_entries=new_entries;
  end if;
  if jsonb_typeof(next_entries) is distinct from 'object' then
    raise exception 'Format isi website tidak valid';
  end if;
  if octet_length(next_entries::text)>131072 or (select count(*) from jsonb_object_keys(next_entries))>500 then
    raise exception 'Ukuran isi website terlalu besar';
  end if;
  for pair in select key,value from jsonb_each(next_entries) loop
    if pair.key !~ '^(copy_[a-f0-9]{20}|placeholder_[a-f0-9]{20}|page_title|page_description)$'
      or jsonb_typeof(pair.value)<>'string' or char_length(pair.value#>>'{}')>3000 then
      raise exception 'Bagian teks tidak valid atau melebihi 3.000 karakter';
    end if;
  end loop;
  next_doc=jsonb_build_object(
    'revision',gen_random_uuid(),
    'manifest_id',editor_manifest,
    'entries',next_entries,
    'previous',jsonb_build_object('revision',current_doc->'revision','entries',current_doc->'entries'),
    'published_at',now()
  );
  update public.app_settings set value=next_doc::text,updated_at=now()
    where key='site_content_v1';
  return next_doc;
end;
$$;
revoke all on function public.save_ags_site_content(uuid,jsonb,text,boolean) from public,anon;
grant execute on function public.save_ags_site_content(uuid,jsonb,text,boolean) to authenticated;
