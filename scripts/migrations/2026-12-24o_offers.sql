-- Offers / promotions: write the offer, tag each booking with it, and report how many patients each offer brought
create table if not exists public.clinicos_offers (
 id uuid primary key default gen_random_uuid(),
 clinic_id uuid not null references public.clinics(id) on delete cascade,
 title text not null check (length(btrim(title)) between 2 and 120),
 details text check (coalesce(length(details),0) <= 2000),
 price_note text check (coalesce(length(price_note),0) <= 120),
 channel text check (channel is null or channel in ('facebook','instagram','tiktok','whatsapp','google','flyer','referral','other')),
 starts_on date,
 ends_on date,
 active boolean not null default true,
 created_by uuid references auth.users(id),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 check (ends_on is null or starts_on is null or ends_on >= starts_on)
);
create index if not exists clinicos_offers_clinic_idx on public.clinicos_offers(clinic_id, active);
create index if not exists clinicos_offers_by_idx on public.clinicos_offers(created_by);
alter table public.clinicos_offers enable row level security;
revoke all on public.clinicos_offers from anon;
grant select on public.clinicos_offers to authenticated;
drop policy if exists offers_read on public.clinicos_offers;
create policy offers_read on public.clinicos_offers for select to authenticated
 using (public.clinicos_has_perm(clinic_id,'appointments.read'));

alter table public.clinicos_appointments add column if not exists offer_id uuid references public.clinicos_offers(id) on delete set null;
create index if not exists clinicos_appointments_offer_idx on public.clinicos_appointments(offer_id) where offer_id is not null;

insert into public.clinicos_permissions(code,label_ar,category,module)
values('offers.manage','إدارة العروض وتقريرها','appointments','appointments') on conflict (code) do nothing;
insert into public.clinicos_role_permissions(role,permission) values
 ('deputy_owner','offers.manage'),('manager','offers.manage'),('branch_manager','offers.manage') on conflict do nothing;

create or replace function public.clinicos_save_offer(p_clinic uuid, p_offer uuid, p_data jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid; t text := btrim(coalesce(p_data->>'title',''));
begin
 if not public.clinicos_has_perm(p_clinic,'offers.manage') or not public.clinicos_clinic_writable(p_clinic) then
  raise exception 'offers not permitted' using errcode='42501'; end if;
 if length(t) < 2 then raise exception 'offer title required' using errcode='22023'; end if;
 if p_offer is null then
  insert into public.clinicos_offers(clinic_id,title,details,price_note,channel,starts_on,ends_on,active,created_by)
  values(p_clinic,t,nullif(btrim(p_data->>'details'),''),nullif(btrim(p_data->>'price_note'),''),nullif(p_data->>'channel',''),
   nullif(p_data->>'starts_on','')::date,nullif(p_data->>'ends_on','')::date,coalesce((p_data->>'active')::boolean,true),auth.uid())
  returning id into v_id;
 else
  update public.clinicos_offers set title=t, details=nullif(btrim(p_data->>'details'),''), price_note=nullif(btrim(p_data->>'price_note'),''),
   channel=nullif(p_data->>'channel',''), starts_on=nullif(p_data->>'starts_on','')::date, ends_on=nullif(p_data->>'ends_on','')::date,
   active=coalesce((p_data->>'active')::boolean,active), updated_at=now()
  where id=p_offer and clinic_id=p_clinic returning id into v_id;
  if v_id is null then raise exception 'not found' using errcode='22023'; end if;
 end if;
 perform public.clinicos_log_audit(p_clinic,null,case when p_offer is null then 'offer.created' else 'offer.updated' end,'offer',v_id,jsonb_build_object('title',t),null);
 return v_id;
end $$;
revoke all on function public.clinicos_save_offer(uuid,uuid,jsonb) from public, anon;
grant execute on function public.clinicos_save_offer(uuid,uuid,jsonb) to authenticated;

create or replace function public.clinicos_set_appointment_offer(p_appointment uuid, p_offer uuid)
returns void language plpgsql security definer set search_path='' as $$
declare a record;
begin
 select id, clinic_id, branch_id, offer_id into a from public.clinicos_appointments where id=p_appointment for update;
 if a.id is null or not public.clinicos_can_access_branch(a.clinic_id,a.branch_id,true) or not public.clinicos_has_perm(a.clinic_id,'appointments.write') then
  raise exception 'not permitted' using errcode='42501'; end if;
 if p_offer is not null and not exists(select 1 from public.clinicos_offers where id=p_offer and clinic_id=a.clinic_id) then
  raise exception 'offer not found' using errcode='22023'; end if;
 if a.offer_id is not distinct from p_offer then return; end if;
 update public.clinicos_appointments set offer_id=p_offer where id=a.id;
 perform public.clinicos_log_audit(a.clinic_id,a.branch_id,'appointment.offer','appointment',a.id,jsonb_build_object('offer',p_offer,'previous',a.offer_id),null);
end $$;
revoke all on function public.clinicos_set_appointment_offer(uuid,uuid) from public, anon;
grant execute on function public.clinicos_set_appointment_offer(uuid,uuid) to authenticated;

create or replace function public.clinicos_offers_report(p_clinic uuid, p_from date default null, p_to date default null)
returns table(offer_id uuid, title text, channel text, active boolean, starts_on date, ends_on date,
 bookings int, patients int, new_patients int, attended int, no_show int, cancelled int, revenue numeric)
language plpgsql stable security definer set search_path='' as $$
declare tz text; fin boolean;
begin
 if not (public.clinicos_has_perm(p_clinic,'offers.manage') or public.clinicos_has_perm(p_clinic,'reports.financial')) then
  raise exception 'offers not permitted' using errcode='42501'; end if;
 fin := public.clinicos_has_perm(p_clinic,'reports.financial');
 tz := coalesce((select nullif(timezone,'') from public.clinicos_clinic_settings where clinic_id=p_clinic),'Africa/Cairo');
 return query
 with ap as (
  select a.* from public.clinicos_appointments a
  where a.clinic_id=p_clinic and a.offer_id is not null
   and (p_from is null or (a.starts_at at time zone tz)::date >= p_from)
   and (p_to is null or (a.starts_at at time zone tz)::date <= p_to)),
 firsts as (
  select ap.offer_id, ap.patient_id, min(ap.starts_at) first_at, min(ap.created_at) first_created
  from ap group by 1,2),
 pat as (
  select f.offer_id, f.patient_id,
   not exists(select 1 from public.clinicos_appointments x where x.patient_id=f.patient_id and x.starts_at < f.first_at
     and (x.offer_id is distinct from f.offer_id) and x.status not in ('cancelled','canceled')) is_new,
   case when fin then coalesce((select sum(np.amount) from public.clinicos_net_invoice_payments np join public.clinicos_invoices i on i.id=np.invoice_id
     where i.patient_id=f.patient_id and i.clinic_id=p_clinic and np.created_at >= f.first_created - interval '1 day'),0) end rev
  from firsts f)
 select o.id, o.title, o.channel, o.active, o.starts_on, o.ends_on,
  (select count(*)::int from ap where ap.offer_id=o.id),
  (select count(*)::int from pat where pat.offer_id=o.id),
  (select count(*)::int from pat where pat.offer_id=o.id and pat.is_new),
  (select count(distinct ap.patient_id)::int from ap where ap.offer_id=o.id and ap.status in ('checked_in','in_progress','completed')),
  (select count(*)::int from ap where ap.offer_id=o.id and ap.status='no_show'),
  (select count(*)::int from ap where ap.offer_id=o.id and ap.status in ('cancelled','canceled')),
  case when fin then (select coalesce(sum(pat.rev),0) from pat where pat.offer_id=o.id) end
 from public.clinicos_offers o where o.clinic_id=p_clinic
 order by 8 desc, 7 desc, o.created_at desc;
end $$;
revoke all on function public.clinicos_offers_report(uuid,date,date) from public, anon;
grant execute on function public.clinicos_offers_report(uuid,date,date) to authenticated;
