-- Service groups (e.g. «حشو», «تركيبات», «زراعة») to filter, select and price services together.
alter table public.clinicos_services add column if not exists category text;
alter table public.clinicos_services drop constraint if exists clinicos_services_category_len;
alter table public.clinicos_services add constraint clinicos_services_category_len check (category is null or length(btrim(category)) between 1 and 60);
create index if not exists clinicos_services_clinic_category_idx on public.clinicos_services (clinic_id, category);
