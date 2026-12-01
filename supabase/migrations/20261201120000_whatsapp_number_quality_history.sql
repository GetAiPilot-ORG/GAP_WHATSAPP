begin;

create table public.whatsapp_number_quality_history (
    wa_account_id uuid not null references public.w_wa_accounts(id) on delete cascade,
    observed_at timestamptz not null,
    quality_rating text not null check (quality_rating in ('GREEN', 'YELLOW', 'RED')),
    messaging_limit_tier text,
    primary key (wa_account_id, observed_at)
);

alter table public.whatsapp_number_quality_history enable row level security;
revoke all on public.whatsapp_number_quality_history from public, anon, authenticated;
grant select, insert, delete on public.whatsapp_number_quality_history to service_role;

commit;
