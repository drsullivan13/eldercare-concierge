begin;

create schema harbor_mcp_oauth;
revoke all on schema harbor_mcp_oauth from public, anon, authenticated, service_role;

create table harbor_mcp_oauth.pending (
  id text primary key,
  browser_digest text not null,
  client_id text not null,
  redirect_uri text not null,
  resource text not null,
  scopes text[] not null,
  state text not null,
  challenge text not null,
  owner_id uuid references auth.users(id) on delete cascade,
  session_id uuid references auth.sessions(id) on delete cascade,
  expires_at timestamptz not null
);
create index on harbor_mcp_oauth.pending (expires_at);

create table harbor_mcp_oauth.grants (
  id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid not null references auth.sessions(id) on delete cascade,
  client_id text not null,
  redirect_uri text not null,
  resource text not null,
  scopes text[] not null,
  expires_at bigint not null,
  envelope text not null,
  redeemed boolean not null default false
);
create index on harbor_mcp_oauth.grants (expires_at);

create table harbor_mcp_oauth.codes (
  digest text primary key,
  grant_id uuid not null unique references harbor_mcp_oauth.grants(id) on delete cascade,
  challenge text not null,
  expires_at timestamptz not null
);
create index on harbor_mcp_oauth.codes (expires_at);

alter table harbor_mcp_oauth.pending enable row level security;
alter table harbor_mcp_oauth.grants enable row level security;
alter table harbor_mcp_oauth.codes enable row level security;
revoke all on all tables in schema harbor_mcp_oauth from public, anon, authenticated, service_role;

create function public.harbor_mcp_start(
  p_id text, p_browser_digest text, p_client text, p_redirect text, p_resource text,
  p_scopes text[], p_state text, p_challenge text
) returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_id is null or p_id !~ '^[0-9a-f]{64}$'
    or p_browser_digest is null or p_browser_digest !~ '^[0-9a-f]{64}$'
    or p_challenge is null or p_challenge !~ '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$'
    or p_state is null or octet_length(p_state) not between 1 and 512 or p_state ~ '[^!-~]'
    or cardinality(p_scopes) not between 1 and 10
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

create function public.harbor_mcp_pending(
  p_id text, p_browser_digest text, p_owner uuid, p_session uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  pending harbor_mcp_oauth.pending;
  session_limit timestamptz;
begin
  if (p_owner is null) <> (p_session is null) then return null; end if;
  select * into pending from harbor_mcp_oauth.pending
    where id = p_id and browser_digest = p_browser_digest for update;
  if not found or pending.expires_at <= clock_timestamp() then return null; end if;

  if p_owner is not null then
    if pending.owner_id is not null and
      (pending.owner_id <> p_owner or pending.session_id <> p_session) then return null; end if;
    if not exists (
      select 1 from auth.sessions s join auth.users u on u.id = s.user_id
        where s.id = p_session and s.user_id = p_owner and u.email_confirmed_at is not null
        and (s.not_after is null or s.not_after > clock_timestamp())
    ) then return null; end if;
    update harbor_mcp_oauth.pending set owner_id = p_owner, session_id = p_session
      where id = p_id returning * into pending;
  end if;
  select not_after into session_limit from auth.sessions where id = pending.session_id;
  return jsonb_build_object('client', pending.client_id, 'redirect', pending.redirect_uri,
    'resource', pending.resource, 'scopes', pending.scopes, 'state', pending.state,
    'owner', pending.owner_id, 'session', pending.session_id,
    'sessionLimit', floor(extract(epoch from session_limit)));
end;
$$;

create function public.harbor_mcp_decide(
  p_id text, p_browser_digest text, p_scopes text[], p_grant uuid, p_exp bigint,
  p_code_digest text, p_envelope text
) returns boolean language plpgsql security definer set search_path = '' as $$
declare
  pending harbor_mcp_oauth.pending;
  owner_id uuid := auth.uid();
  jwt jsonb := auth.jwt();
  issued_at timestamptz;
  session_limit timestamptz;
begin
  if owner_id is null or jwt->>'role' is distinct from 'authenticated'
    or jwt->>'is_anonymous' = 'true' then return false; end if;
  select * into pending from harbor_mcp_oauth.pending
    where id = p_id and browser_digest = p_browser_digest for update;
  issued_at := clock_timestamp();
  if not found or pending.expires_at <= issued_at or pending.owner_id is distinct from owner_id
    or pending.session_id::text is distinct from jwt->>'session_id' then return false; end if;
  select s.not_after into session_limit from auth.sessions s join auth.users u on u.id = s.user_id
    where s.id = pending.session_id and s.user_id = pending.owner_id and u.email_confirmed_at is not null;
  if not found or session_limit <= issued_at
    or coalesce((jwt->>'exp')::bigint, 0) <= extract(epoch from issued_at) then return false; end if;

  if p_grant is null then
    if cardinality(p_scopes) is distinct from 0 or p_code_digest is not null
      or p_exp is not null or p_envelope is not null then return false; end if;
  else
    if p_scopes is null or cardinality(p_scopes) = 0
      or p_scopes is distinct from array(
        select scope from unnest(pending.scopes) scope where scope = any (p_scopes)
      )
      or p_code_digest is null or p_code_digest !~ '^[0-9a-f]{64}$'
      or p_envelope is null or octet_length(p_envelope) > 16384
      or p_envelope !~ '^hmg1\.[A-Za-z0-9_-]+$'
      or p_exp is null or p_exp <= extract(epoch from issued_at)
      or p_exp > least(extract(epoch from issued_at) + 600,
        (jwt->>'exp')::bigint, extract(epoch from session_limit))
    then return false; end if;

    insert into harbor_mcp_oauth.grants
      (id, owner_id, session_id, client_id, redirect_uri, resource, scopes, expires_at, envelope)
    values (p_grant, pending.owner_id, pending.session_id, pending.client_id, pending.redirect_uri,
      pending.resource, p_scopes, p_exp, p_envelope);
    insert into harbor_mcp_oauth.codes (digest, grant_id, challenge, expires_at)
    values (p_code_digest, p_grant, pending.challenge, issued_at + interval '1 minute');
  end if;
  delete from harbor_mcp_oauth.pending where id = p_id;
  return true;
end;
$$;

create function harbor_mcp_oauth.grant_payload(g harbor_mcp_oauth.grants)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object('id', g.id, 'owner', g.owner_id, 'session', g.session_id,
    'client', g.client_id, 'redirect', g.redirect_uri, 'resource', g.resource, 'scopes', g.scopes,
    'exp', g.expires_at, 'envelope', g.envelope);
$$;
revoke all on function harbor_mcp_oauth.grant_payload(harbor_mcp_oauth.grants)
  from public, anon, authenticated, service_role;

create function public.harbor_mcp_redeem(
  p_code text, p_verifier text, p_client text, p_redirect text, p_resource text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  code_digest text;
  expected_challenge text;
  candidate harbor_mcp_oauth.codes;
  issued harbor_mcp_oauth.grants;
begin
  if p_code is null or p_code !~ '^[0-9a-f]{64}$'
    or p_verifier is null or p_verifier !~ '^[A-Za-z0-9._~-]{43,128}$'
    or p_client is null or octet_length(p_client) > 128
    or p_redirect is null or octet_length(p_redirect) > 2048
    or p_resource is null or octet_length(p_resource) > 2048 then return null; end if;
  code_digest := encode(sha256(convert_to(p_code, 'UTF8')), 'hex');
  expected_challenge := translate(encode(sha256(convert_to(p_verifier, 'UTF8')), 'base64'), '+/=', '-_');

  -- Lock the grant before deleting its code; grant deletion also cascades to codes.
  select g.* into issued from harbor_mcp_oauth.grants g join harbor_mcp_oauth.codes c on c.grant_id = g.id
    where c.digest = code_digest and c.challenge = expected_challenge and not g.redeemed
      and g.client_id = p_client and g.redirect_uri = p_redirect and g.resource = p_resource
    for update of g;
  if not found or issued.expires_at <= extract(epoch from clock_timestamp())
    or not exists (
      select 1 from auth.sessions s where s.id = issued.session_id and s.user_id = issued.owner_id
        and (s.not_after is null or s.not_after > clock_timestamp())
    ) then return null; end if;

  delete from harbor_mcp_oauth.codes where digest = code_digest and grant_id = issued.id
    and expires_at > clock_timestamp() returning * into candidate;
  if not found then return null; end if;
  update harbor_mcp_oauth.grants set redeemed = true where id = issued.id;
  return harbor_mcp_oauth.grant_payload(issued);
end;
$$;

create function public.harbor_mcp_live_grant(p_id uuid)
returns jsonb language sql security definer set search_path = '' as $$
  select harbor_mcp_oauth.grant_payload(g) from harbor_mcp_oauth.grants g
    join auth.sessions s on s.id = g.session_id and s.user_id = g.owner_id
    where g.id = p_id and g.redeemed and g.expires_at > extract(epoch from clock_timestamp())
      and (s.not_after is null or s.not_after > clock_timestamp());
$$;

revoke all on function public.harbor_mcp_start(text, text, text, text, text, text[], text, text),
  public.harbor_mcp_pending(text, text, uuid, uuid),
  public.harbor_mcp_decide(text, text, text[], uuid, bigint, text, text),
  public.harbor_mcp_redeem(text, text, text, text, text), public.harbor_mcp_live_grant(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.harbor_mcp_start(text, text, text, text, text, text[], text, text),
  public.harbor_mcp_pending(text, text, uuid, uuid), public.harbor_mcp_live_grant(uuid) to service_role;
grant execute on function public.harbor_mcp_decide(text, text, text[], uuid, bigint, text, text) to authenticated;
grant execute on function public.harbor_mcp_redeem(text, text, text, text, text) to anon;

commit;
