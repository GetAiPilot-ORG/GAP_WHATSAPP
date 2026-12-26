begin;

create table if not exists public.w_template_categories (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    name text not null,
    created_by uuid null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create unique index if not exists idx_w_template_categories_org_name_unique
    on public.w_template_categories (organization_id, lower(btrim(name)));

create index if not exists idx_w_template_categories_org_id
    on public.w_template_categories (organization_id, name);

alter table public.w_template_categories enable row level security;
revoke all on public.w_template_categories from public, anon, authenticated;
grant select, insert, update, delete on public.w_template_categories to service_role;

alter table public.w_template_submissions
    add column if not exists custom_category_id uuid null
    references public.w_template_categories(id) on delete set null;

create index if not exists idx_w_template_submissions_custom_category_id
    on public.w_template_submissions (organization_id, custom_category_id);

notify pgrst, 'reload schema';

commit;
