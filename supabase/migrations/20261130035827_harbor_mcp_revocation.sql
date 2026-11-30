begin;

create or replace function public.harbor_mcp_broker(operation text, input jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  header_key text := nullif(current_setting('request.headers', true), '')::jsonb
    ->> 'x-harbor-oauth-broker';
  grant_id uuid;
  grant_owner uuid;
  grant_client text;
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
    when 'revoke_grant' then
      if jsonb_typeof(input->'p_id') is distinct from 'string'
        or jsonb_typeof(input->'p_owner') is distinct from 'string'
        or jsonb_typeof(input->'p_client') is distinct from 'string'
      then
        raise exception 'Invalid Harbor OAuth broker input' using errcode = '22023';
      end if;
      grant_id := (input->>'p_id')::uuid;
      grant_owner := (input->>'p_owner')::uuid;
      grant_client := input->>'p_client';

      delete from harbor_mcp_oauth.grants g
      where g.id = grant_id and g.owner_id = grant_owner
        and g.client_id = grant_client and g.redeemed;
      return to_jsonb(found);
    else
      raise exception 'Invalid Harbor OAuth broker operation' using errcode = '22023';
  end case;
end;
$$;

commit;
