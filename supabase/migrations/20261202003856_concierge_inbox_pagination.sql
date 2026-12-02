-- Add older-page reads without changing the applied version 1 migration.
begin;

-- Called only inside the private definer entries, never by an API role.
create function harbor_inbox.list_query(p_before_received_at timestamptz, p_before_receipt_id uuid)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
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
      and (p_before_received_at is null
        or (received_at, receipt_id) < (p_before_received_at, p_before_receipt_id))
    order by received_at desc, receipt_id desc
    limit 101
  ) r;
  return jsonb_build_object(
    'items', coalesce((select jsonb_agg(value order by ordinality)
      from jsonb_array_elements(items) with ordinality where ordinality <= 100), '[]'::jsonb),
    'hasMore', jsonb_array_length(items) > 100);
end;
$$;

create or replace function harbor_inbox.list()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  return harbor_inbox.list_query(null, null);
end;
$$;

create function harbor_inbox.list_page(p_before_received_at text, p_before_receipt_id text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_before timestamptz;
  v_id uuid;
begin
  -- Authenticate before validating any cursor, just as the existing entries do.
  perform harbor_inbox.require_owner();
  if p_before_received_at is null or p_before_received_at !~
    '^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9][.][0-9]{3}Z$'
  then
    raise exception using errcode = 'PT400', message = 'inbox.invalid_cursor',
      detail = '/before_received_at', hint = 'Expected a canonical UTC timestamp with milliseconds.';
  end if;
  begin
    v_before := p_before_received_at::timestamptz;
  exception when others then
    raise exception using errcode = 'PT400', message = 'inbox.invalid_cursor',
      detail = '/before_received_at', hint = 'Expected a canonical UTC timestamp with milliseconds.';
  end;
  if to_char(v_before at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') <> p_before_received_at then
    raise exception using errcode = 'PT400', message = 'inbox.invalid_cursor',
      detail = '/before_received_at', hint = 'Expected a canonical UTC timestamp with milliseconds.';
  end if;
  v_id := harbor_inbox.parse_id(p_before_receipt_id, 'inbox.invalid_cursor');
  -- A cursor is a bound, not a receipt lookup. Foreign and nonexistent IDs
  -- cannot reveal receipt existence, and bounds affect only this owner's rows.
  return harbor_inbox.list_query(v_before, v_id);
end;
$$;

-- Both text arguments are required body fields, with no defaults.
create function harbor_inbox_api.list_requests_page(before_received_at text, before_receipt_id text)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
begin
  perform set_config('response.headers', '[{"Cache-Control": "no-store"}]', true);
  return harbor_inbox.list_page(before_received_at, before_receipt_id);
end;
$$;

-- Remove even permissive project default grants from every new function.
revoke all on function harbor_inbox.list_query(timestamptz, uuid),
  harbor_inbox.list_page(text, text),
  harbor_inbox_api.list_requests_page(text, text)
from public, anon, authenticated, service_role;
grant execute on function harbor_inbox.list_page(text, text),
  harbor_inbox_api.list_requests_page(text, text)
to authenticated;

commit;
