begin;

create function public.harbor_family_assistant_access()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  family uuid := auth.uid();
begin
  if family is null or auth.jwt()->>'is_anonymous' = 'true' then
    raise exception 'Sign in to see assistant access.' using errcode = '42501';
  end if;
  return (
    select coalesce(jsonb_agg(name order by name), '[]'::jsonb)
    from (
      select distinct case g.client_id
        when 'harbor-claude' then 'Claude'
        when 'harbor-chatgpt' then 'ChatGPT'
      end as name
      from harbor_mcp_oauth.grants g
      join auth.sessions s on s.id = g.session_id and s.user_id = g.owner_id
      where g.owner_id = family and g.redeemed
        and g.client_id in ('harbor-claude', 'harbor-chatgpt')
        and g.expires_at > extract(epoch from clock_timestamp())
        and (s.not_after is null or s.not_after > clock_timestamp())
    ) assistants
  );
end;
$$;

create function public.harbor_family_end_assistant_access(p_assistant text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  family uuid := auth.uid();
  selected_client text;
  removed bigint;
begin
  if family is null or auth.jwt()->>'is_anonymous' = 'true' then
    raise exception 'Sign in to end assistant access.' using errcode = '42501';
  end if;
  selected_client := case p_assistant
    when 'Claude' then 'harbor-claude'
    when 'ChatGPT' then 'harbor-chatgpt'
  end;
  if selected_client is null then
    raise exception 'Choose Claude or ChatGPT.' using errcode = '22023';
  end if;

  -- Include valid, unredeemed grants so an outstanding code cannot restore access.
  delete from harbor_mcp_oauth.grants g using auth.sessions s
    where g.owner_id = family and g.client_id = selected_client
      and s.id = g.session_id and s.user_id = g.owner_id
      and g.expires_at > extract(epoch from clock_timestamp())
      and (s.not_after is null or s.not_after > clock_timestamp());
  get diagnostics removed = row_count;
  return jsonb_build_object('ended', removed > 0,
    'assistants', public.harbor_family_assistant_access());
end;
$$;

revoke all on function public.harbor_family_assistant_access(),
  public.harbor_family_end_assistant_access(text) from public, anon, authenticated, service_role;
grant execute on function public.harbor_family_assistant_access(),
  public.harbor_family_end_assistant_access(text) to authenticated;

commit;
