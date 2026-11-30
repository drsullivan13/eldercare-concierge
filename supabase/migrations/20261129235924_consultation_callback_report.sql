begin;

alter table public.consultation_bookings
  add column family_reported_callback_at timestamptz,
  add column family_callback_revision bigint not null default 0 check (family_callback_revision >= 0);

create schema if not exists harbor_booking_private;
grant usage on schema harbor_booking_private to authenticated;

create function harbor_booking_private.record_consultation_callback(
  p_booking_id uuid, p_received boolean, p_expected_revision bigint
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  family uuid := auth.uid();
  reported_at timestamptz;
  revision bigint;
begin
  if auth.jwt() ->> 'is_anonymous' = 'true' or not exists (
    select from auth.users u where u.id = family
      and not u.is_anonymous and u.email_confirmed_at is not null and u.email is not null
  ) then
    raise exception using errcode = 'PT403', message = 'A verified account is required.';
  end if;
  if p_booking_id is null or p_received is null or p_expected_revision is null or p_expected_revision < 0 then
    raise exception using errcode = 'PT400', message = 'Specify the booking, callback state, and a nonnegative revision.';
  end if;

  select b.family_reported_callback_at, b.family_callback_revision into reported_at, revision
    from public.consultation_bookings b
    where b.id = p_booking_id and b.user_id = family and b.source = 'phone'
      and b.office_callback_pending and b.status in ('unknown', 'expired')
    for update;
  if not found then
    raise exception using errcode = 'PT404', message = 'No eligible callback was found.';
  end if;

  if p_expected_revision > revision then
    raise exception using errcode = 'PT409', message = 'Read the current callback report before changing it.';
  end if;
  if p_received <> (reported_at is not null) then
    if p_expected_revision <> revision then
      raise exception using errcode = 'PT409', message = 'Read the current callback report before changing it.';
    end if;
    reported_at := case when p_received then clock_timestamp() end;
    revision := revision + 1;
    update public.consultation_bookings
      set family_reported_callback_at = reported_at, family_callback_revision = revision
      where id = p_booking_id and user_id = family;
  end if;
  return jsonb_build_object('reported_at', reported_at, 'revision', revision);
end;
$$;

create function public.record_consultation_callback(
  p_booking_id uuid, p_received boolean, p_expected_revision bigint
) returns jsonb language sql security invoker set search_path = '' as $$
  select harbor_booking_private.record_consultation_callback(p_booking_id,p_received,p_expected_revision)
$$;

revoke all on function harbor_booking_private.record_consultation_callback(uuid,boolean,bigint)
  from public, anon, authenticated, service_role;
revoke all on function public.record_consultation_callback(uuid,boolean,bigint)
  from public, anon, authenticated, service_role;
grant execute on function harbor_booking_private.record_consultation_callback(uuid,boolean,bigint)
  to authenticated;
grant execute on function public.record_consultation_callback(uuid,boolean,bigint)
  to authenticated;

commit;
