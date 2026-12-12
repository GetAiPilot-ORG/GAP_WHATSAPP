begin;

alter table public.w_wa_accounts add column if not exists business_id text;

create table public.whatsapp_messaging_events (
  wa_account_id uuid not null references public.w_wa_accounts(id) on delete cascade,
  message_id text not null,
  event_type text not null check (event_type in ('inbound', 'sent', 'delivered', 'read')),
  recipient text not null check (recipient ~ '^[0-9]+$'),
  event_at timestamptz not null,
  primary key (wa_account_id, message_id, event_type)
);

alter table public.whatsapp_messaging_events enable row level security;
revoke all on public.whatsapp_messaging_events from public, anon, authenticated;
grant select, insert on public.whatsapp_messaging_events to service_role;

create index whatsapp_messaging_events_recent_deliveries
  on public.whatsapp_messaging_events (wa_account_id, event_at)
  where event_type in ('delivered', 'read');

create index whatsapp_messaging_events_inbound_window
  on public.whatsapp_messaging_events (wa_account_id, recipient, event_at)
  where event_type = 'inbound';

create table public.whatsapp_usage_access (
  token_hash text primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null
);

alter table public.whatsapp_usage_access enable row level security;
revoke all on public.whatsapp_usage_access from public, anon, authenticated;
grant select, insert, delete on public.whatsapp_usage_access to service_role;
create index whatsapp_usage_access_expiry on public.whatsapp_usage_access (expires_at);

create function public.get_whatsapp_messaging_usage(p_org_id uuid, p_account_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with selected as (
    select id, whatsapp_business_account_id, business_id
    from public.w_wa_accounts
    where id = p_account_id and organization_id = p_org_id
  ), scope as (
    select account.id
    from public.w_wa_accounts account
    cross join selected
    where account.organization_id = p_org_id
      and (
        account.id = selected.id
        or account.whatsapp_business_account_id = nullif(selected.whatsapp_business_account_id, '')
        or account.business_id = nullif(selected.business_id, '')
      )
  ), recent_receipts as (
    select distinct event.wa_account_id, event.message_id
    from public.whatsapp_messaging_events event
    join scope on scope.id = event.wa_account_id
    where event.event_type in ('delivered', 'read')
      and event.event_at > now() - interval '24 hours'
      and event.event_at <= now()
  ), classified as (
    select sent.recipient, sent.event_at,
      (select min(event.event_at)
        from public.whatsapp_messaging_events event
        where event.wa_account_id = receipt.wa_account_id and event.message_id = receipt.message_id
          and event.event_type in ('delivered', 'read')) as delivered_at,
      exists (
        select 1 from public.whatsapp_messaging_events inbound
        where inbound.wa_account_id = receipt.wa_account_id
          and inbound.recipient = sent.recipient and inbound.event_type = 'inbound'
          and inbound.event_at <= sent.event_at
          and inbound.event_at > sent.event_at - interval '24 hours'
      ) as inside_service_window
    from recent_receipts receipt
    left join public.whatsapp_messaging_events sent
      on sent.wa_account_id = receipt.wa_account_id
      and sent.message_id = receipt.message_id and sent.event_type = 'sent'
  )
  select jsonb_build_object(
    'estimated_used', count(distinct recipient) filter (
      where delivered_at > now() - interval '24 hours'
        and event_at <= delivered_at and not inside_service_window
    ),
    'unclassified', count(*) filter (
      where delivered_at > now() - interval '24 hours'
        and (event_at is null or event_at > delivered_at)
    ),
    'has_observations', exists (
      select 1 from public.whatsapp_messaging_events event
      join scope on scope.id = event.wa_account_id
    ),
    'account_count', (select count(*) from scope),
    'has_portfolio_id', exists (select 1 from selected where nullif(business_id, '') is not null)
  )
  from classified
  having exists (select 1 from selected);
$$;

revoke all on function public.get_whatsapp_messaging_usage(uuid, uuid) from public, anon, authenticated;
grant execute on function public.get_whatsapp_messaging_usage(uuid, uuid) to service_role;

commit;
