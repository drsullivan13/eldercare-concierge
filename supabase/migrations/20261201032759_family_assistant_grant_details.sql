begin;

create function public.harbor_family_assistant_grant_details()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  family uuid := auth.uid();
begin
  if family is null or auth.jwt()->>'is_anonymous' = 'true' then
    raise insufficient_privilege using message = 'Sign in to review assistant permissions.';
  end if;
  return (
    select coalesce(jsonb_agg(to_jsonb(permission) order by assistant, expires_at, scopes), '[]'::jsonb)
    from (
      select case g.client_id when 'harbor-chatgpt' then 'ChatGPT' else 'Claude' end as assistant,
             g.scopes, least(to_timestamp(g.expires_at), s.not_after) as expires_at
      from harbor_mcp_oauth.grants g
      join auth.sessions s on s.id = g.session_id and s.user_id = g.owner_id
      where g.owner_id = family and g.redeemed
        and g.client_id in ('harbor-claude', 'harbor-chatgpt')
        and g.expires_at > extract(epoch from statement_timestamp())
        and (s.not_after is null or s.not_after > statement_timestamp())
    ) permission
  );
end;
$$;

revoke all on function public.harbor_family_assistant_grant_details() from public, anon, authenticated, service_role;
grant execute on function public.harbor_family_assistant_grant_details() to authenticated;

commit;
