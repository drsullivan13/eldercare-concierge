begin;

-- Provision or rotate as an administrator by upserting the SHA-256 digest
-- of the UTF-8 base64url header value, not the original key bytes.
create table harbor_mcp_oauth.broker_key (
  singleton boolean primary key default true check (singleton),
  digest bytea not null check (octet_length(digest) = 32)
);
alter table harbor_mcp_oauth.broker_key enable row level security;
revoke all on table harbor_mcp_oauth.broker_key from public, anon, authenticated, service_role;

create function public.harbor_mcp_broker(operation text, input jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  header_key text := nullif(current_setting('request.headers', true), '')::jsonb
    ->> 'x-harbor-oauth-broker';
begin
  if header_key is null or octet_length(header_key) <> 43
    or header_key !~ '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$'
    or not exists (
      select 1 from harbor_mcp_oauth.broker_key
      where singleton and digest = sha256(convert_to(header_key, 'UTF8'))
    )
  then
    raise exception 'Harbor OAuth broker access denied' using errcode = '42501';
  end if;

  if jsonb_typeof(input) is distinct from 'object' then
    raise exception 'Invalid Harbor OAuth broker input' using errcode = '22023';
  end if;

  case operation
    when 'start' then
      perform public.harbor_mcp_start(
        args.p_id, args.p_browser_digest, args.p_client, args.p_redirect, args.p_resource,
        args.p_scopes, args.p_state, args.p_challenge
      )
      from jsonb_to_record(input) as args(
        p_id text, p_browser_digest text, p_client text, p_redirect text, p_resource text,
        p_scopes text[], p_state text, p_challenge text
      );
      return null;
    when 'pending' then
      return public.harbor_mcp_pending(
        input->>'p_id', input->>'p_browser_digest', (input->>'p_owner')::uuid, (input->>'p_session')::uuid
      );
    when 'live_grant' then
      return public.harbor_mcp_live_grant((input->>'p_id')::uuid);
    else
      raise exception 'Invalid Harbor OAuth broker operation' using errcode = '22023';
  end case;
end;
$$;

revoke all on function public.harbor_mcp_broker(text, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.harbor_mcp_broker(text, jsonb) to anon;

commit;
