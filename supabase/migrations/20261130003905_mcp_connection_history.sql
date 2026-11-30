begin;

create table harbor_mcp_oauth.connection_receipts (
  owner_id uuid not null references auth.users(id) on delete cascade,
  client_id text not null check (client_id in ('harbor-claude', 'harbor-chatgpt')),
  last_verified_at timestamptz not null,
  primary key (owner_id, client_id)
);
alter table harbor_mcp_oauth.connection_receipts enable row level security;
revoke all on harbor_mcp_oauth.connection_receipts from public, anon, authenticated, service_role;

-- The existing broker checks its secret header and returns only a redeemed, live grant.
-- Neither the owner nor the client identity can be supplied as a request parameter.
create function public.harbor_mcp_verify_connection(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  proof jsonb := public.harbor_mcp_broker('live_grant', jsonb_build_object('p_id', p_id));
  receipt harbor_mcp_oauth.connection_receipts;
begin
  if proof is null then return null; end if;
  insert into harbor_mcp_oauth.connection_receipts as history (owner_id, client_id, last_verified_at)
    values ((proof->>'owner')::uuid, proof->>'client', clock_timestamp())
    on conflict (owner_id, client_id) do update
      set last_verified_at = greatest(history.last_verified_at, excluded.last_verified_at)
    returning * into receipt;
  return jsonb_build_object('client_id', receipt.client_id, 'last_verified_at', receipt.last_verified_at);
end;
$$;
revoke all on function public.harbor_mcp_verify_connection(uuid) from public, anon, authenticated, service_role;
grant execute on function public.harbor_mcp_verify_connection(uuid) to anon;

create function public.harbor_mcp_connection_history()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  family uuid := auth.uid();
begin
  if family is null or auth.jwt()->>'is_anonymous' = 'true' then
    raise exception 'Sign in to see connection history.' using errcode = '42501';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('client_id', client_id,
    'last_verified_at', last_verified_at) order by last_verified_at desc, client_id), '[]'::jsonb)
    from harbor_mcp_oauth.connection_receipts where owner_id = family);
end;
$$;
revoke all on function public.harbor_mcp_connection_history() from public, anon, authenticated, service_role;
grant execute on function public.harbor_mcp_connection_history() to authenticated;
commit;
