-- Concierge inbox, contract version 1.
--
-- harbor_inbox holds the table and SECURITY DEFINER routines. It must never be
-- added to the Data API's exposed schemas. harbor_inbox_api is the only exposed
-- schema; it contains SECURITY INVOKER wrappers and nothing else. API roles get
-- no table privileges, so the Data API cannot write or read rows directly.
-- Nothing here notifies, enqueues, calls out, or touches outreach, booking or
-- dispatch tables. A submit stores one reviewed snapshot and returns a receipt.

begin;

create schema harbor_inbox;
create schema harbor_inbox_api;
comment on schema harbor_inbox is
  'Private concierge inbox storage and definer routines. Never expose through the Data API.';
comment on schema harbor_inbox_api is
  'Exposed concierge inbox RPC wrappers (security invoker).';

create table harbor_inbox.requests (
  receipt_id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  submission_id uuid not null,
  contract_version smallint not null check (contract_version = 1),
  request jsonb not null
    check (jsonb_typeof(request) = 'object' and octet_length(request::text) <= 32768),
  received_at timestamptz not null,
  constraint requests_owner_submission_key unique (owner_id, submission_id)
);
create index requests_owner_received_idx
  on harbor_inbox.requests (owner_id, received_at desc, receipt_id desc);
-- No policies: API roles have no table grants and definer routines filter by owner.
alter table harbor_inbox.requests enable row level security;

create function harbor_inbox.invalid(p_path text, p_reason text)
returns void language plpgsql immutable set search_path = '' as $$
begin
  raise exception using errcode = 'PT422', message = 'inbox.invalid_request',
    detail = p_path, hint = p_reason;
end;
$$;

create function harbor_inbox.require_owner()
returns uuid language plpgsql stable set search_path = '' as $$
declare
  claims jsonb;
  v_owner uuid;
  v_exp numeric;
  v_session uuid;
begin
  begin
    claims := auth.jwt();
    v_owner := auth.uid();
  exception when others then
    v_owner := null;
  end;
  -- CASE keeps each cast behind its own shape check.
  v_exp := case when jsonb_typeof(claims -> 'exp') = 'number' then (claims ->> 'exp')::numeric end;
  v_session := case
    when claims ->> 'session_id' ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
    then (claims ->> 'session_id')::uuid end;
  -- Every rejection is identical so a caller cannot learn which check failed.
  if v_owner is null
    or jsonb_typeof(claims) is distinct from 'object'
    or claims ->> 'role' is distinct from 'authenticated'
    or coalesce(claims -> 'is_anonymous', 'false'::jsonb) <> 'false'::jsonb
    or v_exp is null
    or v_exp <= extract(epoch from clock_timestamp())
    or v_session is null
    or not exists (
      select 1
      from auth.sessions s
      join auth.users u on u.id = s.user_id
      where s.id = v_session
        and s.user_id = v_owner
        and (s.not_after is null or s.not_after > clock_timestamp())
        and u.deleted_at is null
        and (u.banned_until is null or u.banned_until <= clock_timestamp())
        and u.is_anonymous is not true
    )
  then
    raise exception using errcode = 'PT401', message = 'inbox.session_required',
      hint = 'Sign in again.';
  end if;
  return v_owner;
end;
$$;

create function harbor_inbox.parse_id(p_value text, p_error text)
returns uuid language plpgsql immutable set search_path = '' as $$
begin
  -- RFC 9562 layout, versions 1-8, RFC variant. Nil and max UUIDs are rejected.
  if p_value is null or p_value !~
    '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$'
  then
    raise exception using errcode = 'PT400', message = p_error,
      hint = 'Expected a lowercase or uppercase hyphenated UUID.';
  end if;
  return p_value::uuid;
end;
$$;

create function harbor_inbox.check_keys(p_value jsonb, p_path text, p_keys text[])
returns void language plpgsql immutable set search_path = '' as $$
declare
  k text;
begin
  if jsonb_typeof(p_value) is distinct from 'object' then
    perform harbor_inbox.invalid(p_path, 'expected_object');
  end if;
  select key into k from jsonb_object_keys(p_value) key
    where key <> all (p_keys) order by key limit 1;
  if k is not null then
    perform harbor_inbox.invalid(
      p_path || '/' || replace(replace(left(k, 64), '~', '~0'), '/', '~1'),
      'unknown_key');
  end if;
  select key into k from unnest(p_keys) with ordinality as wanted(key, position)
    where not p_value ? key order by position limit 1;
  if k is not null then
    perform harbor_inbox.invalid(p_path || '/' || k, 'missing_key');
  end if;
end;
$$;

create function harbor_inbox.check_kind(p_value jsonb, p_path text, p_kinds text[])
returns text language plpgsql immutable set search_path = '' as $$
begin
  if jsonb_typeof(p_value) is distinct from 'object' then
    perform harbor_inbox.invalid(p_path, 'expected_object');
  end if;
  return harbor_inbox.check_enum(p_value -> 'kind', p_path || '/kind', p_kinds);
end;
$$;

create function harbor_inbox.check_enum(p_value jsonb, p_path text, p_allowed text[])
returns text language plpgsql immutable set search_path = '' as $$
begin
  if p_value is null then
    perform harbor_inbox.invalid(p_path, 'missing_key');
  end if;
  if jsonb_typeof(p_value) <> 'string' then
    perform harbor_inbox.invalid(p_path, 'expected_string');
  end if;
  if (p_value #>> '{}') <> all (p_allowed) then
    perform harbor_inbox.invalid(p_path, 'unsupported_value');
  end if;
  return p_value #>> '{}';
end;
$$;

create function harbor_inbox.check_text(
  p_value jsonb, p_path text, p_max_codepoints int, p_max_bytes int, p_multiline boolean
)
returns text language plpgsql immutable set search_path = '' as $$
declare
  s text;
  ws constant text := '[[:space:]\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]';
begin
  if jsonb_typeof(p_value) is distinct from 'string' then
    perform harbor_inbox.invalid(p_path, 'expected_string');
  end if;
  s := p_value #>> '{}';
  if char_length(s) > p_max_codepoints then
    perform harbor_inbox.invalid(p_path, 'too_long');
  end if;
  if octet_length(s) > p_max_bytes then
    perform harbor_inbox.invalid(p_path, 'too_many_bytes');
  end if;
  if s ~ ('^' || ws || '*$') then
    perform harbor_inbox.invalid(p_path, 'empty');
  end if;
  if s ~ ('^' || ws) or s ~ (ws || '$') then
    perform harbor_inbox.invalid(p_path, 'untrimmed');
  end if;
  -- C0/C1 controls (newline only in multi-line fields), line/paragraph
  -- separators, bidi embeddings/overrides/isolates, BOM and specials.
  if s ~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069\ufeff\ufff9-\uffff]'
    or (not p_multiline and position(E'\n' in s) > 0)
  then
    perform harbor_inbox.invalid(p_path, 'forbidden_character');
  end if;
  if s is not nfc normalized then
    perform harbor_inbox.invalid(p_path, 'not_nfc');
  end if;
  return s;
end;
$$;

create function harbor_inbox.check_optional_text(
  p_value jsonb, p_path text, p_max_codepoints int, p_max_bytes int
)
returns text language plpgsql immutable set search_path = '' as $$
begin
  if p_value = 'null'::jsonb then
    return null;
  end if;
  return harbor_inbox.check_text(p_value, p_path, p_max_codepoints, p_max_bytes, false);
end;
$$;

create function harbor_inbox.check_integer(p_value jsonb, p_path text, p_min int, p_max int)
returns int language plpgsql immutable set search_path = '' as $$
begin
  if jsonb_typeof(p_value) is distinct from 'number' or p_value::text !~ '^-?[0-9]{1,9}$' then
    perform harbor_inbox.invalid(p_path, 'expected_integer');
  end if;
  if p_value::text::int not between p_min and p_max then
    perform harbor_inbox.invalid(p_path, 'out_of_range');
  end if;
  return p_value::text::int;
end;
$$;

create function harbor_inbox.check_array(p_value jsonb, p_path text, p_min int, p_max int)
returns int language plpgsql immutable set search_path = '' as $$
begin
  if jsonb_typeof(p_value) is distinct from 'array' then
    perform harbor_inbox.invalid(p_path, 'expected_array');
  end if;
  if jsonb_array_length(p_value) < p_min then
    perform harbor_inbox.invalid(p_path, 'too_few');
  end if;
  if jsonb_array_length(p_value) > p_max then
    perform harbor_inbox.invalid(p_path, 'too_many');
  end if;
  return jsonb_array_length(p_value);
end;
$$;

create function harbor_inbox.check_time(p_value jsonb, p_path text)
returns text language plpgsql immutable set search_path = '' as $$
begin
  if jsonb_typeof(p_value) is distinct from 'string' then
    perform harbor_inbox.invalid(p_path, 'expected_string');
  end if;
  if (p_value #>> '{}') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
    perform harbor_inbox.invalid(p_path, 'invalid_time');
  end if;
  return p_value #>> '{}';
end;
$$;

create function harbor_inbox.check_date(p_value jsonb, p_path text)
returns date language plpgsql immutable set search_path = '' as $$
declare
  s text;
  d date;
begin
  if jsonb_typeof(p_value) is distinct from 'string' then
    perform harbor_inbox.invalid(p_path, 'expected_string');
  end if;
  s := p_value #>> '{}';
  if s !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    perform harbor_inbox.invalid(p_path, 'invalid_date');
  end if;
  begin
    d := to_date(s, 'YYYY-MM-DD');
  exception when others then
    perform harbor_inbox.invalid(p_path, 'invalid_date');
  end;
  if to_char(d, 'YYYY-MM-DD') <> s then
    perform harbor_inbox.invalid(p_path, 'invalid_date');
  end if;
  if d not between date '2020-01-01' and date '2100-12-31' then
    perform harbor_inbox.invalid(p_path, 'out_of_range');
  end if;
  return d;
end;
$$;

create function harbor_inbox.check_time_zone(p_value jsonb, p_path text)
returns text language plpgsql stable set search_path = '' as $$
declare
  s text;
begin
  if jsonb_typeof(p_value) is distinct from 'string' then
    perform harbor_inbox.invalid(p_path, 'expected_string');
  end if;
  s := p_value #>> '{}';
  -- Canonical IANA area/location names only: no abbreviations, offsets,
  -- legacy aliases such as US/Eastern, or posix/ and right/ trees.
  if (s <> 'UTC' and s !~
      '^(Africa|America|Antarctica|Asia|Atlantic|Australia|Europe|Indian|Pacific)/[A-Za-z][A-Za-z0-9_+-]*(/[A-Za-z][A-Za-z0-9_+-]*)?$')
    or not exists (select 1 from pg_catalog.pg_timezone_names where name = s)
  then
    perform harbor_inbox.invalid(p_path, 'invalid_time_zone');
  end if;
  return s;
end;
$$;

create function harbor_inbox.check_window(p_value jsonb, p_path text)
returns void language plpgsql immutable set search_path = '' as $$
declare
  kind text := harbor_inbox.check_kind(p_value, p_path,
    array['unspecified', 'flexible', 'rough', 'exact']);
  start_time text;
begin
  if kind in ('unspecified', 'flexible') then
    perform harbor_inbox.check_keys(p_value, p_path, array['kind']);
  elsif kind = 'rough' then
    -- A rough period is never converted to a clock time.
    perform harbor_inbox.check_keys(p_value, p_path, array['kind', 'period']);
    perform harbor_inbox.check_enum(p_value -> 'period', p_path || '/period',
      array['morning', 'midday', 'after_lunch', 'afternoon', 'evening', 'night']);
  else
    perform harbor_inbox.check_keys(p_value, p_path, array['kind', 'start', 'end']);
    start_time := harbor_inbox.check_time(p_value -> 'start', p_path || '/start');
    if p_value -> 'end' <> 'null'::jsonb
      and harbor_inbox.check_time(p_value -> 'end', p_path || '/end') <= start_time
    then
      perform harbor_inbox.invalid(p_path || '/end', 'end_not_after_start');
    end if;
  end if;
end;
$$;

create function harbor_inbox.day_rank(p_day text)
returns int language sql immutable set search_path = '' as $$
  select array_position(array['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], p_day)
$$;

create function harbor_inbox.check_timing(p_value jsonb, p_path text, p_override boolean)
returns void language plpgsql stable set search_path = '' as $$
declare
  kind text;
  days text[] := '{}';
  day text;
  previous int := 0;
  item jsonb;
  i int;
  frequency_count int;
  frequency_per text;
begin
  -- A task override of null inherits the request timing; "unspecified" is
  -- only meaningful for the request as a whole.
  kind := harbor_inbox.check_kind(p_value, p_path,
    case when p_override then array['flexible', 'window', 'date', 'recurring']
         else array['unspecified', 'flexible', 'window', 'date', 'recurring'] end);
  if kind in ('unspecified', 'flexible') then
    perform harbor_inbox.check_keys(p_value, p_path, array['kind']);
  elsif kind = 'window' then
    perform harbor_inbox.check_keys(p_value, p_path, array['kind', 'window', 'timeZone']);
    perform harbor_inbox.check_kind(p_value -> 'window', p_path || '/window', array['rough', 'exact']);
    perform harbor_inbox.check_window(p_value -> 'window', p_path || '/window');
    if p_value -> 'timeZone' <> 'null'::jsonb then
      perform harbor_inbox.check_time_zone(p_value -> 'timeZone', p_path || '/timeZone');
    elsif p_value #>> '{window,kind}' = 'exact' then
      perform harbor_inbox.invalid(p_path || '/timeZone', 'time_zone_required');
    end if;
  elsif kind = 'date' then
    perform harbor_inbox.check_keys(p_value, p_path, array['kind', 'date', 'timeZone', 'window']);
    perform harbor_inbox.check_date(p_value -> 'date', p_path || '/date');
    perform harbor_inbox.check_time_zone(p_value -> 'timeZone', p_path || '/timeZone');
    perform harbor_inbox.check_window(p_value -> 'window', p_path || '/window');
  else
    perform harbor_inbox.check_keys(p_value, p_path,
      array['kind', 'timeZone', 'frequency', 'days', 'window', 'exceptions']);
    perform harbor_inbox.check_time_zone(p_value -> 'timeZone', p_path || '/timeZone');
    if p_value -> 'frequency' <> 'null'::jsonb then
      perform harbor_inbox.check_keys(p_value -> 'frequency', p_path || '/frequency',
        array['count', 'per']);
      frequency_per := harbor_inbox.check_enum(p_value #> '{frequency,per}',
        p_path || '/frequency/per', array['week', 'month']);
      frequency_count := harbor_inbox.check_integer(p_value #> '{frequency,count}',
        p_path || '/frequency/count', 1, case frequency_per when 'week' then 7 else 31 end);
    end if;
    perform harbor_inbox.check_array(p_value -> 'days', p_path || '/days', 0, 7);
    for i in 0 .. jsonb_array_length(p_value -> 'days') - 1 loop
      day := harbor_inbox.check_enum(p_value -> 'days' -> i, p_path || '/days/' || i,
        array['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']);
      if harbor_inbox.day_rank(day) <= previous then
        perform harbor_inbox.invalid(p_path || '/days/' || i, 'not_canonical_order');
      end if;
      previous := harbor_inbox.day_rank(day);
      days := days || day;
    end loop;
    if frequency_per is null and cardinality(days) = 0 then
      perform harbor_inbox.invalid(p_path || '/days', 'days_or_frequency_required');
    end if;
    if frequency_per = 'week' and cardinality(days) > 0 and frequency_count <> cardinality(days) then
      perform harbor_inbox.invalid(p_path || '/frequency/count', 'frequency_days_mismatch');
    end if;
    perform harbor_inbox.check_window(p_value -> 'window', p_path || '/window');
    perform harbor_inbox.check_array(p_value -> 'exceptions', p_path || '/exceptions', 0, 7);
    previous := 0;
    for i in 0 .. jsonb_array_length(p_value -> 'exceptions') - 1 loop
      item := p_value -> 'exceptions' -> i;
      perform harbor_inbox.check_keys(item, p_path || '/exceptions/' || i, array['day', 'window']);
      day := harbor_inbox.check_enum(item -> 'day', p_path || '/exceptions/' || i || '/day',
        array['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']);
      if day <> all (days) then
        perform harbor_inbox.invalid(p_path || '/exceptions/' || i || '/day', 'exception_day_not_shared');
      end if;
      if harbor_inbox.day_rank(day) <= previous then
        perform harbor_inbox.invalid(p_path || '/exceptions/' || i || '/day', 'not_canonical_order');
      end if;
      previous := harbor_inbox.day_rank(day);
      perform harbor_inbox.check_window(item -> 'window', p_path || '/exceptions/' || i || '/window');
      if item -> 'window' = p_value -> 'window' then
        perform harbor_inbox.invalid(p_path || '/exceptions/' || i || '/window', 'exception_matches_shared');
      end if;
    end loop;
  end if;
end;
$$;

create function harbor_inbox.check_request(p_request jsonb)
returns void language plpgsql stable set search_path = '' as $$
declare
  item jsonb;
  i int;
  previous int := 0;
  rank int;
  request_tasks int := 0;
begin
  if jsonb_typeof(p_request) is distinct from 'object' then
    perform harbor_inbox.invalid('', 'expected_object');
  end if;
  if octet_length(p_request::text) > 32768 then
    raise exception using errcode = 'PT413', message = 'inbox.request_too_large',
      hint = 'max_bytes:32768';
  end if;
  -- Integer 1 only: not "1", 1.0, a missing version or a newer contract.
  if (p_request -> 'version')::text is distinct from '1' then
    raise exception using errcode = 'PT422', message = 'inbox.unsupported_version',
      detail = '/version', hint = 'supported:1';
  end if;
  perform harbor_inbox.check_keys(p_request, '', array[
    'version', 'title', 'originalWords', 'what', 'where', 'forWhom', 'timing', 'tasks',
    'providerPreference']);
  perform harbor_inbox.check_text(p_request -> 'title', '/title', 120, 360, false);
  perform harbor_inbox.check_text(p_request -> 'originalWords', '/originalWords', 2000, 6000, true);
  perform harbor_inbox.check_text(p_request -> 'what', '/what', 500, 1500, true);

  perform harbor_inbox.check_array(p_request -> 'where', '/where', 0, 3);
  for i in 0 .. jsonb_array_length(p_request -> 'where') - 1 loop
    item := p_request -> 'where' -> i;
    perform harbor_inbox.check_keys(item, '/where/' || i, array['role', 'text']);
    rank := array_position(array['service', 'from', 'to'],
      harbor_inbox.check_enum(item -> 'role', '/where/' || i || '/role', array['service', 'from', 'to']));
    if rank <= previous then
      perform harbor_inbox.invalid('/where/' || i || '/role', 'not_canonical_order');
    end if;
    previous := rank;
    perform harbor_inbox.check_text(item -> 'text', '/where/' || i || '/text', 160, 480, false);
  end loop;

  if p_request -> 'forWhom' <> 'null'::jsonb then
    if harbor_inbox.check_kind(p_request -> 'forWhom', '/forWhom', array['self', 'other']) = 'self' then
      perform harbor_inbox.check_keys(p_request -> 'forWhom', '/forWhom', array['kind']);
    else
      perform harbor_inbox.check_keys(p_request -> 'forWhom', '/forWhom', array['kind', 'label']);
      perform harbor_inbox.check_text(p_request #> '{forWhom,label}', '/forWhom/label', 80, 240, false);
    end if;
  end if;

  perform harbor_inbox.check_timing(p_request -> 'timing', '/timing', false);

  perform harbor_inbox.check_array(p_request -> 'tasks', '/tasks', 1, 12);
  for i in 0 .. jsonb_array_length(p_request -> 'tasks') - 1 loop
    item := p_request -> 'tasks' -> i;
    perform harbor_inbox.check_keys(item, '/tasks/' || i, array['text', 'origin', 'group', 'timing', 'note']);
    perform harbor_inbox.check_text(item -> 'text', '/tasks/' || i || '/text', 160, 480, false);
    if harbor_inbox.check_enum(item -> 'origin', '/tasks/' || i || '/origin',
      array['request', 'suggestion']) = 'request'
    then
      request_tasks := request_tasks + 1;
    end if;
    perform harbor_inbox.check_optional_text(item -> 'group', '/tasks/' || i || '/group', 40, 120);
    if item -> 'timing' <> 'null'::jsonb then
      perform harbor_inbox.check_timing(item -> 'timing', '/tasks/' || i || '/timing', true);
    end if;
    perform harbor_inbox.check_optional_text(item -> 'note', '/tasks/' || i || '/note', 160, 480);
  end loop;
  if request_tasks = 0 then
    perform harbor_inbox.invalid('/tasks', 'request_task_required');
  end if;

  if p_request -> 'providerPreference' <> 'null'::jsonb then
    perform harbor_inbox.check_keys(p_request -> 'providerPreference', '/providerPreference',
      array['providerId', 'name']);
    if jsonb_typeof(p_request #> '{providerPreference,providerId}') is distinct from 'string'
      or (p_request #>> '{providerPreference,providerId}') !~ '^[a-z0-9](?:[a-z0-9-]{0,78}[a-z0-9])?$'
    then
      perform harbor_inbox.invalid('/providerPreference/providerId', 'invalid_provider_id');
    end if;
    perform harbor_inbox.check_text(p_request #> '{providerPreference,name}',
      '/providerPreference/name', 120, 360, false);
  end if;
end;
$$;

create function harbor_inbox.receipt(p_row harbor_inbox.requests)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'receiptId', p_row.receipt_id,
    'submissionId', p_row.submission_id,
    'contractVersion', p_row.contract_version,
    'receivedAt', to_char(p_row.received_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'request', p_row.request)
$$;

create function harbor_inbox.submit(p_submission_id text, p_request jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_owner uuid := harbor_inbox.require_owner();
  v_intent uuid := harbor_inbox.parse_id(p_submission_id, 'inbox.invalid_submission_id');
  saved harbor_inbox.requests;
begin
  perform harbor_inbox.check_request(p_request);
  insert into harbor_inbox.requests as r (owner_id, submission_id, contract_version, request, received_at)
  values (v_owner, v_intent, 1, p_request, date_trunc('milliseconds', statement_timestamp()))
  on conflict (owner_id, submission_id) do nothing
  returning r.* into saved;
  if found then
    return harbor_inbox.receipt(saved) || '{"replayed": false}'::jsonb;
  end if;
  -- A concurrent first write has committed (the insert waited on it), so this
  -- statement's snapshot sees it.
  select r.* into saved from harbor_inbox.requests r
    where r.owner_id = v_owner and r.submission_id = v_intent;
  if not found then
    raise exception using errcode = 'PT503', message = 'inbox.try_again',
      hint = 'Retry with the same submission ID.';
  end if;
  if saved.request::text <> p_request::text then
    raise exception using errcode = 'PT409', message = 'inbox.submission_conflict',
      detail = '/submission_id',
      hint = 'This submission ID already holds a different request. Read it back by submission ID.';
  end if;
  return harbor_inbox.receipt(saved) || '{"replayed": true}'::jsonb;
end;
$$;

create function harbor_inbox.list()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_owner uuid := harbor_inbox.require_owner();
  items jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
      'receiptId', r.receipt_id,
      'submissionId', r.submission_id,
      'contractVersion', r.contract_version,
      'receivedAt', to_char(r.received_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'title', r.request ->> 'title')
    order by r.received_at desc, r.receipt_id desc), '[]'::jsonb)
  into items
  from (
    select * from harbor_inbox.requests
    where owner_id = v_owner
    order by received_at desc, receipt_id desc
    limit 101
  ) r;
  return jsonb_build_object(
    'items', coalesce((select jsonb_agg(value order by ordinality)
      from jsonb_array_elements(items) with ordinality where ordinality <= 100), '[]'::jsonb),
    'hasMore', jsonb_array_length(items) > 100);
end;
$$;

create function harbor_inbox.read(p_receipt_id text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_owner uuid := harbor_inbox.require_owner();
  v_id uuid := harbor_inbox.parse_id(p_receipt_id, 'inbox.invalid_receipt_id');
  saved harbor_inbox.requests;
begin
  select r.* into saved from harbor_inbox.requests r
    where r.receipt_id = v_id and r.owner_id = v_owner;
  if not found then
    raise exception using errcode = 'PT404', message = 'inbox.not_found';
  end if;
  return harbor_inbox.receipt(saved);
end;
$$;

create function harbor_inbox.read_by_submission(p_submission_id text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_owner uuid := harbor_inbox.require_owner();
  v_intent uuid := harbor_inbox.parse_id(p_submission_id, 'inbox.invalid_submission_id');
  saved harbor_inbox.requests;
begin
  select r.* into saved from harbor_inbox.requests r
    where r.submission_id = v_intent and r.owner_id = v_owner;
  if not found then
    raise exception using errcode = 'PT404', message = 'inbox.not_found';
  end if;
  return harbor_inbox.receipt(saved);
end;
$$;

create function harbor_inbox_api.submit_request(submission_id text default null, request jsonb default null)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
begin
  perform set_config('response.headers', '[{"Cache-Control": "no-store"}]', true);
  return harbor_inbox.submit(submission_id, request);
end;
$$;

create function harbor_inbox_api.list_requests()
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
begin
  perform set_config('response.headers', '[{"Cache-Control": "no-store"}]', true);
  return harbor_inbox.list();
end;
$$;

create function harbor_inbox_api.read_request(receipt_id text default null)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
begin
  perform set_config('response.headers', '[{"Cache-Control": "no-store"}]', true);
  return harbor_inbox.read(receipt_id);
end;
$$;

create function harbor_inbox_api.read_request_by_submission(submission_id text default null)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
begin
  perform set_config('response.headers', '[{"Cache-Control": "no-store"}]', true);
  return harbor_inbox.read_by_submission(submission_id);
end;
$$;

-- New functions default to EXECUTE for PUBLIC, and a project may have default
-- privileges for the API roles. Remove everything, then grant only the RPC path.
revoke all on schema harbor_inbox, harbor_inbox_api from public, anon, authenticated, service_role;
revoke all on all tables in schema harbor_inbox from public, anon, authenticated, service_role;
revoke all on all sequences in schema harbor_inbox from public, anon, authenticated, service_role;
revoke all on all functions in schema harbor_inbox from public, anon, authenticated, service_role;
revoke all on all functions in schema harbor_inbox_api from public, anon, authenticated, service_role;
revoke all on type harbor_inbox.requests from public, anon, authenticated, service_role;

grant usage on schema harbor_inbox, harbor_inbox_api to authenticated;
grant execute on function
  harbor_inbox.submit(text, jsonb),
  harbor_inbox.list(),
  harbor_inbox.read(text),
  harbor_inbox.read_by_submission(text),
  harbor_inbox_api.submit_request(text, jsonb),
  harbor_inbox_api.list_requests(),
  harbor_inbox_api.read_request(text),
  harbor_inbox_api.read_request_by_submission(text)
to authenticated;

commit;
