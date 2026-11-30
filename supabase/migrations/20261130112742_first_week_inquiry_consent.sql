-- Allow consent to all seventeen supported scopes. Existing grants keep their original scopes.
create or replace function public.harbor_mcp_start(
  p_id text, p_browser_digest text, p_client text, p_redirect text, p_resource text,
  p_scopes text[], p_state text, p_challenge text
) returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_id is null or p_id !~ '^[0-9a-f]{64}$'
    or p_browser_digest is null or p_browser_digest !~ '^[0-9a-f]{64}$'
    or p_challenge is null or p_challenge !~ '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$'
    or p_state is null or octet_length(p_state) not between 1 and 512 or p_state ~ '[^!-~]'
    or cardinality(p_scopes) not between 1 and 17
  then raise exception 'Invalid Harbor OAuth transaction'; end if;

  delete from harbor_mcp_oauth.pending where expires_at <= clock_timestamp();
  delete from harbor_mcp_oauth.grants where expires_at <= extract(epoch from clock_timestamp());
  delete from harbor_mcp_oauth.codes where expires_at <= clock_timestamp();
  insert into harbor_mcp_oauth.pending
    (id, browser_digest, client_id, redirect_uri, resource, scopes, state, challenge, expires_at)
  values (p_id, p_browser_digest, p_client, p_redirect, p_resource, p_scopes, p_state, p_challenge,
    clock_timestamp() + interval '10 minutes');
end;
$$;
