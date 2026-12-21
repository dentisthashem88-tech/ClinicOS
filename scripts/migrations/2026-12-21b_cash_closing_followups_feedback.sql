-- Daily cash drawer closing, patient follow-up (recall + unstarted plans + package sessions), in-app feedback.

-- ===== cash closing =====
create table if not exists public.clinicos_cash_closings (
 id uuid primary key default gen_random_uuid(),
 clinic_id uuid not null references public.clinics(id) on delete cascade,
 branch_id uuid not null references public.branches(id) on delete cascade,
 day date not null,
 opening numeric(12,2) not null default 0,
 cash_in numeric(12,2) not null default 0,
 cash_refunds numeric(12,2) not null default 0,
 cash_expenses numeric(12,2) not null default 0,
 expected numeric(12,2) not null,
 counted numeric(12,2) not null check (counted >= 0),
 difference numeric(12,2) not null,
 handed_over numeric(12,2) not null default 0 check (handed_over >= 0),
 left_in_drawer numeric(12,2) not null,
 other_methods jsonb not null default '{}'::jsonb,
 note text check (coalesce(length(note),0) <= 500),
 closed_by uuid references auth.users(id),
 closed_at timestamptz not null default now(),
 unique (branch_id, day));
alter table public.clinicos_cash_closings enable row level security;
drop policy if exists cc_read on public.clinicos_cash_closings;
create policy cc_read on public.clinicos_cash_closings for select to authenticated using (
 public.clinicos_can_access_branch(clinic_id, branch_id, false)
 and (public.clinicos_has_perm(clinic_id,'payments.record') or public.clinicos_has_perm(clinic_id,'reports.financial')));
grant select on public.clinicos_cash_closings to authenticated;

create or replace function public.clinicos_cash_day(p_branch uuid, p_day date)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare v_c uuid; tz text; t0 timestamptz; t1 timestamptz; v_open numeric; v_in numeric; v_ref numeric; v_exp numeric; v_methods jsonb; v_closed jsonb;
begin
 select clinic_id into v_c from public.branches where id=p_branch;
 if v_c is null or not public.clinicos_can_access_branch(v_c,p_branch,false)
  or not (public.clinicos_has_perm(v_c,'payments.record') or public.clinicos_has_perm(v_c,'reports.financial')) then raise exception 'cash not permitted' using errcode='42501'; end if;
 select coalesce(nullif(timezone,''),'Africa/Cairo') into tz from public.clinicos_clinic_settings where clinic_id=v_c;
 tz := coalesce(tz,'Africa/Cairo');
 t0 := (p_day::timestamp) at time zone tz; t1 := ((p_day+1)::timestamp) at time zone tz;
 select coalesce(left_in_drawer,0) into v_open from public.clinicos_cash_closings where branch_id=p_branch and day<p_day order by day desc limit 1;
 select coalesce(sum(amount),0) into v_in from public.clinicos_invoice_payments where branch_id=p_branch and method='cash' and created_at>=t0 and created_at<t1;
 select coalesce(sum(r.amount),0) into v_ref from public.clinicos_invoice_payment_reversals r join public.clinicos_invoice_payments p on p.id=r.payment_id
  where r.branch_id=p_branch and p.method='cash' and r.created_at>=t0 and r.created_at<t1;
 select coalesce(sum(amount),0) into v_exp from public.clinicos_expenses where branch_id=p_branch and payment_method='cash' and status='recorded' and expense_date=p_day;
 select coalesce(jsonb_object_agg(method, total),'{}'::jsonb) into v_methods from (
  select method, sum(amount) total from public.clinicos_net_invoice_payments where branch_id=p_branch and created_at>=t0 and created_at<t1 group by method) m;
 select to_jsonb(x) || jsonb_build_object('closed_by_name', coalesce((select u.raw_user_meta_data->>'full_name' from auth.users u where u.id=x.closed_by),(select u.email from auth.users u where u.id=x.closed_by)))
  into v_closed from public.clinicos_cash_closings x where branch_id=p_branch and day=p_day;
 return jsonb_build_object('day',p_day,'opening',coalesce(v_open,0),'cash_in',v_in,'cash_refunds',v_ref,'cash_expenses',v_exp,
  'expected',coalesce(v_open,0)+v_in-v_ref-v_exp,'methods',v_methods,'closing',v_closed);
end $$;

create or replace function public.clinicos_close_cash_day(p_branch uuid, p_day date, p_counted numeric, p_handed_over numeric default 0, p_note text default null)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_c uuid; s jsonb; v_diff numeric; v_id uuid;
begin
 select clinic_id into v_c from public.branches where id=p_branch;
 if v_c is null or not public.clinicos_can_access_branch(v_c,p_branch,true) or not public.clinicos_has_perm(v_c,'payments.record') then raise exception 'cash not permitted' using errcode='42501'; end if;
 if p_day > (now() at time zone 'Africa/Cairo')::date + 1 then raise exception 'invalid day' using errcode='22023'; end if;
 if p_counted is null or p_counted < 0 or coalesce(p_handed_over,0) < 0 or coalesce(p_handed_over,0) > p_counted then raise exception 'invalid amount' using errcode='22023'; end if;
 if exists(select 1 from public.clinicos_cash_closings where branch_id=p_branch and day=p_day) then raise exception 'day already closed' using errcode='22023'; end if;
 s := public.clinicos_cash_day(p_branch, p_day);
 v_diff := round(p_counted - (s->>'expected')::numeric, 2);
 if v_diff <> 0 and nullif(btrim(p_note),'') is null then raise exception 'reason required' using errcode='22023'; end if;
 insert into public.clinicos_cash_closings(clinic_id,branch_id,day,opening,cash_in,cash_refunds,cash_expenses,expected,counted,difference,handed_over,left_in_drawer,other_methods,note,closed_by)
 values(v_c,p_branch,p_day,(s->>'opening')::numeric,(s->>'cash_in')::numeric,(s->>'cash_refunds')::numeric,(s->>'cash_expenses')::numeric,(s->>'expected')::numeric,
  p_counted,v_diff,coalesce(p_handed_over,0),p_counted-coalesce(p_handed_over,0),coalesce(s->'methods','{}'::jsonb),nullif(btrim(p_note),''),auth.uid())
 returning id into v_id;
 perform public.clinicos_log_audit(v_c,p_branch,'cash.closed','cash_closing',v_id,jsonb_build_object('day',p_day,'expected',s->>'expected','counted',p_counted,'difference',v_diff),nullif(btrim(p_note),''));
 return jsonb_build_object('id',v_id,'difference',v_diff);
end $$;

create or replace function public.clinicos_reopen_cash_day(p_branch uuid, p_day date, p_reason text)
returns void language plpgsql security definer set search_path to '' as $$
declare v_c uuid; x record;
begin
 select clinic_id into v_c from public.branches where id=p_branch;
 if v_c is null or not public.clinicos_can_access_branch(v_c,p_branch,true) or not public.clinicos_has_perm(v_c,'reports.financial') then raise exception 'cash not permitted' using errcode='42501'; end if;
 if nullif(btrim(p_reason),'') is null then raise exception 'reason required' using errcode='22023'; end if;
 if exists(select 1 from public.clinicos_cash_closings where branch_id=p_branch and day>p_day) then raise exception 'later day closed' using errcode='22023'; end if;
 delete from public.clinicos_cash_closings where branch_id=p_branch and day=p_day returning * into x;
 if x.id is null then raise exception 'not found' using errcode='22023'; end if;
 perform public.clinicos_log_audit(v_c,p_branch,'cash.reopened','cash_closing',x.id,to_jsonb(x),btrim(p_reason));
end $$;

-- ===== follow-ups =====
create table if not exists public.clinicos_recall_rules (
 id uuid primary key default gen_random_uuid(),
 clinic_id uuid not null references public.clinics(id) on delete cascade,
 service_id uuid not null references public.clinicos_services(id) on delete cascade,
 after_days int not null check (after_days between 7 and 1095),
 message text check (coalesce(length(message),0) <= 600),
 active boolean not null default true,
 created_at timestamptz not null default now(),
 unique (clinic_id, service_id));
alter table public.clinicos_recall_rules enable row level security;
drop policy if exists rr_read on public.clinicos_recall_rules;
create policy rr_read on public.clinicos_recall_rules for select to authenticated using (
 exists(select 1 from public.clinic_memberships m where m.clinic_id=clinicos_recall_rules.clinic_id and m.user_id=(select auth.uid()) and m.active));
drop policy if exists rr_ins on public.clinicos_recall_rules;
create policy rr_ins on public.clinicos_recall_rules for insert to authenticated with check (public.clinicos_has_perm(clinic_id,'reminders.manage') and public.clinicos_clinic_writable(clinic_id));
drop policy if exists rr_upd on public.clinicos_recall_rules;
create policy rr_upd on public.clinicos_recall_rules for update to authenticated using (public.clinicos_has_perm(clinic_id,'reminders.manage')) with check (public.clinicos_has_perm(clinic_id,'reminders.manage'));
drop policy if exists rr_del on public.clinicos_recall_rules;
create policy rr_del on public.clinicos_recall_rules for delete to authenticated using (public.clinicos_has_perm(clinic_id,'reminders.manage'));
grant select, insert, update, delete on public.clinicos_recall_rules to authenticated;

create table if not exists public.clinicos_patient_followups (
 id uuid primary key default gen_random_uuid(),
 clinic_id uuid not null, branch_id uuid not null, patient_id uuid not null,
 kind text not null check (kind in ('recall','plan','package')),
 ref_id uuid,
 outcome text not null check (outcome in ('called','no_answer','booked','declined','later','whatsapp')),
 note text check (coalesce(length(note),0) <= 500),
 next_on date,
 created_by uuid references auth.users(id), created_at timestamptz not null default now(),
 foreign key (patient_id, clinic_id, branch_id) references public.patients(id, clinic_id, branch_id));
create index if not exists clinicos_pf_patient on public.clinicos_patient_followups(patient_id, kind, ref_id, created_at desc);
alter table public.clinicos_patient_followups enable row level security;
drop policy if exists pf_read on public.clinicos_patient_followups;
create policy pf_read on public.clinicos_patient_followups for select to authenticated using (
 public.clinicos_can_access_branch(clinic_id, branch_id, false) and public.clinicos_patient_visible(clinic_id, patient_id) and public.clinicos_has_perm(clinic_id,'appointments.read'));
grant select on public.clinicos_patient_followups to authenticated;

-- the last follow-up for (patient, kind, ref) hides the row while it still applies
create or replace function public.clinicos_followup_hidden(p_patient uuid, p_kind text, p_ref uuid, p_since timestamptz)
returns boolean language sql stable security definer set search_path to '' as $$
 select exists(select 1 from (select f.outcome, f.next_on, f.created_at from public.clinicos_patient_followups f
   where f.patient_id=p_patient and f.kind=p_kind and f.ref_id is not distinct from p_ref and f.created_at>=p_since order by f.created_at desc limit 1) l
  where l.outcome in ('booked','declined')
   or (l.outcome='later' and coalesce(l.next_on, (l.created_at at time zone 'Africa/Cairo')::date + 7) > (now() at time zone 'Africa/Cairo')::date)
   or (l.outcome in ('no_answer','called','whatsapp') and l.created_at > now() - interval '2 days'))
$$;

create or replace function public.clinicos_followups_due(p_branch uuid)
returns table(kind text, ref_id uuid, patient_id uuid, patient_name text, phone text, title text, due_on date, amount numeric, last_outcome text, last_note text, last_at timestamptz, message text)
language plpgsql stable security definer set search_path to '' as $$
declare v_c uuid; today date := (now() at time zone 'Africa/Cairo')::date;
begin
 select clinic_id into v_c from public.branches where id=p_branch;
 if v_c is null or not public.clinicos_can_access_branch(v_c,p_branch,false) or not public.clinicos_has_perm(v_c,'appointments.write') then raise exception 'followups not permitted' using errcode='42501'; end if;
 return query
 with last_svc as (
  select ii.service_id, i.patient_id, max(ii.added_at) last_at
  from public.clinicos_invoice_items ii join public.clinicos_invoices i on i.id=ii.invoice_id
  where ii.branch_id=p_branch and ii.service_id is not null and coalesce(i.status,'') not in ('void','cancelled')
  group by ii.service_id, i.patient_id),
 recall as (
  select 'recall'::text k, r.id rid, ls.patient_id pid, s.name || ' — آخر مرة ' || to_char((ls.last_at at time zone 'Africa/Cairo')::date,'DD/MM/YYYY') ttl,
   ((ls.last_at at time zone 'Africa/Cairo')::date + r.after_days) due, null::numeric amt, r.message msg, ls.last_at since
  from public.clinicos_recall_rules r join public.clinicos_services s on s.id=r.service_id
  join last_svc ls on ls.service_id=r.service_id
  where r.clinic_id=v_c and r.active and (ls.last_at at time zone 'Africa/Cairo')::date + r.after_days <= today
   and (ls.last_at at time zone 'Africa/Cairo')::date + r.after_days > today - 365
   and not exists(select 1 from public.clinicos_appointments a where a.patient_id=ls.patient_id and a.starts_at > ls.last_at + interval '1 day'
      and a.status not in ('cancelled','canceled','no_show'))),
 plans as (
  select 'plan'::text k, t.id rid, t.patient_id pid, t.title || ' — ' || case t.status when 'proposed' then 'مقترحة' when 'accepted' then 'وافق عليها' else t.status end ttl,
   (t.created_at at time zone 'Africa/Cairo')::date + 7 due,
   (select coalesce(sum(x.quantity*x.unit_price - x.discount),0) from public.clinicos_treatment_plan_items x where x.plan_id=t.id and x.status<>'cancelled') amt,
   null::text msg, t.created_at since
  from public.clinicos_treatment_plans t
  where t.branch_id=p_branch and t.status in ('proposed','accepted') and t.created_at < now() - interval '7 days' and t.created_at > now() - interval '18 months'
   and not exists(select 1 from public.clinicos_treatment_plan_items x where x.plan_id=t.id and x.status in ('done','scheduled'))
   and not exists(select 1 from public.clinicos_appointments a where a.patient_id=t.patient_id and a.starts_at > now() and a.status not in ('cancelled','canceled','no_show'))),
 pkgs as (
  select 'package'::text k, pp.id rid, pp.patient_id pid, pp.name || ' — فاضل ' || (pp.sessions_total-pp.sessions_used) || ' جلسة' ttl,
   (coalesce((select max(u.used_at) from public.clinicos_package_usages u where u.patient_package_id=pp.id and u.reversed_at is null), pp.sold_at) at time zone 'Africa/Cairo')::date + coalesce(k2.interval_days, 30) due,
   null::numeric amt, null::text msg, pp.sold_at since
  from public.clinicos_patient_packages pp left join public.clinicos_packages k2 on k2.id=pp.package_id
  where pp.branch_id=p_branch and pp.status='active' and pp.sessions_used < pp.sessions_total and (pp.expires_on is null or pp.expires_on >= today)
   and not exists(select 1 from public.clinicos_appointments a where a.patient_id=pp.patient_id and a.starts_at > now() and a.status not in ('cancelled','canceled','no_show'))),
 allx as (select * from recall union all select * from plans union all select * from pkgs)
 select a.k, a.rid, a.pid, p.full_name, p.phone, a.ttl, a.due, a.amt,
  lf.outcome, lf.note, lf.created_at, a.msg
 from allx a join public.patients p on p.id=a.pid and p.branch_id=p_branch
 left join lateral (select f.outcome, f.note, f.created_at from public.clinicos_patient_followups f
   where f.patient_id=a.pid and f.kind=a.k and f.ref_id is not distinct from a.rid order by f.created_at desc limit 1) lf on true
 where a.due <= today and public.clinicos_patient_visible(v_c, a.pid)
  and not public.clinicos_followup_hidden(a.pid, a.k, a.rid, a.since)
 order by a.k, a.due;
end $$;

create or replace function public.clinicos_log_followup(p_patient uuid, p_kind text, p_ref uuid, p_outcome text, p_note text default null, p_next date default null)
returns uuid language plpgsql security definer set search_path to '' as $$
declare p record; v_id uuid;
begin
 select id, clinic_id, branch_id into p from public.patients where id=p_patient;
 if p.id is null or not public.clinicos_can_access_branch(p.clinic_id,p.branch_id,true) or not public.clinicos_has_perm(p.clinic_id,'appointments.write')
  or not public.clinicos_patient_visible(p.clinic_id,p.id) then raise exception 'followups not permitted' using errcode='42501'; end if;
 insert into public.clinicos_patient_followups(clinic_id,branch_id,patient_id,kind,ref_id,outcome,note,next_on,created_by)
 values(p.clinic_id,p.branch_id,p.id,p_kind,p_ref,p_outcome,nullif(btrim(p_note),''),p_next,auth.uid()) returning id into v_id;
 return v_id;
end $$;

-- ===== in-app feedback =====
create table if not exists public.clinicos_feedback (
 id uuid primary key default gen_random_uuid(),
 clinic_id uuid references public.clinics(id) on delete set null,
 user_id uuid references auth.users(id) on delete set null,
 kind text not null default 'idea' check (kind in ('idea','bug','question')),
 message text not null check (length(btrim(message)) between 2 and 2000),
 route text check (coalesce(length(route),0) <= 200),
 device text check (coalesce(length(device),0) <= 300),
 status text not null default 'new' check (status in ('new','seen','done')),
 admin_note text check (coalesce(length(admin_note),0) <= 1000),
 created_at timestamptz not null default now());
alter table public.clinicos_feedback enable row level security;
drop policy if exists fb_own on public.clinicos_feedback;
create policy fb_own on public.clinicos_feedback for select to authenticated using (user_id=(select auth.uid()));
grant select on public.clinicos_feedback to authenticated;

create or replace function public.clinicos_send_feedback(p_clinic uuid, p_kind text, p_message text, p_route text default null, p_device text default null)
returns uuid language plpgsql security definer set search_path to '' as $$
declare v_id uuid;
begin
 if auth.uid() is null then raise exception 'not permitted' using errcode='42501'; end if;
 if p_clinic is not null and not exists(select 1 from public.clinic_memberships where clinic_id=p_clinic and user_id=auth.uid() and active) then raise exception 'not permitted' using errcode='42501'; end if;
 if (select count(*) from public.clinicos_feedback where user_id=auth.uid() and created_at > now() - interval '1 hour') >= 20 then raise exception 'too many messages' using errcode='22023'; end if;
 insert into public.clinicos_feedback(clinic_id,user_id,kind,message,route,device) values(p_clinic,auth.uid(),coalesce(p_kind,'idea'),btrim(p_message),left(p_route,200),left(p_device,300)) returning id into v_id;
 return v_id;
end $$;

create or replace function public.clinicos_platform_feedback(p_status text default null)
returns table(id uuid, created_at timestamptz, kind text, message text, route text, device text, status text, admin_note text, clinic_name text, user_email text, user_name text)
language plpgsql stable security definer set search_path to '' as $$
begin
 if not public.clinicos_is_platform(array['super_admin','license_manager','support']) then raise exception 'platform authorization required' using errcode='42501'; end if;
 return query select f.id, f.created_at, f.kind, f.message, f.route, f.device, f.status, f.admin_note, c.name, u.email::text, (u.raw_user_meta_data->>'full_name')
  from public.clinicos_feedback f left join public.clinics c on c.id=f.clinic_id left join auth.users u on u.id=f.user_id
  where p_status is null or f.status=p_status order by f.created_at desc limit 500;
end $$;

create or replace function public.clinicos_platform_set_feedback(p_id uuid, p_status text, p_note text default null)
returns void language plpgsql security definer set search_path to '' as $$
begin
 if not public.clinicos_is_platform(array['super_admin','license_manager','support']) then raise exception 'platform authorization required' using errcode='42501'; end if;
 update public.clinicos_feedback set status=p_status, admin_note=coalesce(nullif(btrim(p_note),''), admin_note) where id=p_id;
end $$;

revoke all on function public.clinicos_cash_day(uuid,date) from public, anon;
revoke all on function public.clinicos_close_cash_day(uuid,date,numeric,numeric,text) from public, anon;
revoke all on function public.clinicos_reopen_cash_day(uuid,date,text) from public, anon;
revoke all on function public.clinicos_followup_hidden(uuid,text,uuid,timestamptz) from public, anon, authenticated;
revoke all on function public.clinicos_followups_due(uuid) from public, anon;
revoke all on function public.clinicos_log_followup(uuid,text,uuid,text,text,date) from public, anon;
revoke all on function public.clinicos_send_feedback(uuid,text,text,text,text) from public, anon;
revoke all on function public.clinicos_platform_feedback(text) from public, anon;
revoke all on function public.clinicos_platform_set_feedback(uuid,text,text) from public, anon;
grant execute on function public.clinicos_cash_day(uuid,date) to authenticated;
grant execute on function public.clinicos_close_cash_day(uuid,date,numeric,numeric,text) to authenticated;
grant execute on function public.clinicos_reopen_cash_day(uuid,date,text) to authenticated;
grant execute on function public.clinicos_followups_due(uuid) to authenticated;
grant execute on function public.clinicos_log_followup(uuid,text,uuid,text,text,date) to authenticated;
grant execute on function public.clinicos_send_feedback(uuid,text,text,text,text) to authenticated;
grant execute on function public.clinicos_platform_feedback(text) to authenticated;
grant execute on function public.clinicos_platform_set_feedback(uuid,text,text) to authenticated;
