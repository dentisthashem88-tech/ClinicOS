-- Installment plans for patient balances, installment follow-ups, and patient visit ratings.

create table if not exists public.clinicos_installment_plans (
 id uuid primary key default gen_random_uuid(),
 clinic_id uuid not null, branch_id uuid not null, patient_id uuid not null,
 title text not null check (length(btrim(title)) between 2 and 120),
 total numeric(12,2) not null check (total > 0),
 status text not null default 'active' check (status in ('active','completed','cancelled')),
 note text check (coalesce(length(note),0) <= 500),
 cancel_reason text,
 created_by uuid references auth.users(id), created_at timestamptz not null default now(),
 foreign key (patient_id, clinic_id, branch_id) references public.patients(id, clinic_id, branch_id));
create table if not exists public.clinicos_installments (
 id uuid primary key default gen_random_uuid(),
 plan_id uuid not null references public.clinicos_installment_plans(id) on delete cascade,
 clinic_id uuid not null, seq int not null, due_on date not null,
 amount numeric(12,2) not null check (amount > 0),
 paid_at timestamptz, paid_by uuid, paid_method text,
 unique (plan_id, seq));
create index if not exists clinicos_inst_due on public.clinicos_installments(clinic_id, due_on) where paid_at is null;
alter table public.clinicos_installment_plans enable row level security;
alter table public.clinicos_installments enable row level security;
drop policy if exists ip_read on public.clinicos_installment_plans;
create policy ip_read on public.clinicos_installment_plans for select to authenticated using (
 public.clinicos_can_access_branch(clinic_id, branch_id, false) and public.clinicos_has_perm(clinic_id,'billing.read') and public.clinicos_patient_visible(clinic_id, patient_id));
drop policy if exists in_read on public.clinicos_installments;
create policy in_read on public.clinicos_installments for select to authenticated using (
 exists(select 1 from public.clinicos_installment_plans p where p.id=plan_id));
grant select on public.clinicos_installment_plans, public.clinicos_installments to authenticated;

create or replace function public.clinicos_patient_balance(p_patient uuid)
returns numeric language sql stable security definer set search_path to '' as $$
 select coalesce(sum(coalesce((select sum(it.quantity*it.unit_price) from public.clinicos_invoice_items it where it.invoice_id=i.id),0)
  - coalesce((select sum(pm.amount) from public.clinicos_invoice_payments pm where pm.invoice_id=i.id),0)
  + coalesce((select sum(rv.amount) from public.clinicos_invoice_payment_reversals rv where rv.invoice_id=i.id),0)),0)
 from public.clinicos_invoices i where i.patient_id=p_patient and i.status in ('issued','part_paid')
$$;
revoke all on function public.clinicos_patient_balance(uuid) from public, anon, authenticated;

create or replace function public.clinicos_create_installment_plan(p_patient uuid, p_title text, p_total numeric, p_down numeric, p_count int, p_every_months int, p_start date, p_note text default null)
returns uuid language plpgsql security definer set search_path to '' as $$
declare p record; v_id uuid; each_amt numeric; rest numeric; i int; seq int := 0; dn numeric := coalesce(p_down,0);
begin
 select id, clinic_id, branch_id into p from public.patients where id=p_patient;
 if p.id is null or not public.clinicos_can_access_branch(p.clinic_id,p.branch_id,true) or not public.clinicos_has_perm(p.clinic_id,'billing.write')
  or not public.clinicos_patient_visible(p.clinic_id,p.id) or not public.clinicos_clinic_writable(p.clinic_id) then raise exception 'installments not permitted' using errcode='42501'; end if;
 if p_total is null or p_total <= 0 or dn < 0 or dn >= p_total or p_count not between 1 and 60 or coalesce(p_every_months,1) not between 1 and 12 or p_start is null then raise exception 'invalid installment plan' using errcode='22023'; end if;
 insert into public.clinicos_installment_plans(clinic_id,branch_id,patient_id,title,total,note,created_by) values(p.clinic_id,p.branch_id,p.id,btrim(p_title),p_total,nullif(btrim(p_note),''),auth.uid()) returning id into v_id;
 if dn > 0 then insert into public.clinicos_installments(plan_id,clinic_id,seq,due_on,amount) values(v_id,p.clinic_id,0,p_start,dn); end if;
 each_amt := floor((p_total-dn)/p_count); rest := (p_total-dn) - each_amt*p_count;
 for i in 1..p_count loop
  insert into public.clinicos_installments(plan_id,clinic_id,seq,due_on,amount)
  values(v_id,p.clinic_id,i,(p_start + make_interval(months => coalesce(p_every_months,1)*(case when dn>0 then i else i-1 end)))::date, each_amt + case when i=p_count then rest else 0 end);
 end loop;
 perform public.clinicos_log_audit(p.clinic_id,p.branch_id,'installments.created','installment_plan',v_id,jsonb_build_object('total',p_total,'down',dn,'count',p_count));
 return v_id;
end $$;

-- pay one installment: records payment(s) on the patient's open invoices, oldest first
create or replace function public.clinicos_pay_installment(p_installment uuid, p_method text default 'cash', p_reference text default null)
returns numeric language plpgsql security definer set search_path to '' as $$
declare x record; pl record; inv record; left_amt numeric; open_amt numeric; take numeric;
begin
 select * into x from public.clinicos_installments where id=p_installment for update;
 select * into pl from public.clinicos_installment_plans where id=x.plan_id for update;
 if x.id is null or not public.clinicos_can_access_branch(pl.clinic_id,pl.branch_id,true) or not public.clinicos_has_perm(pl.clinic_id,'payments.record') then raise exception 'installments not permitted' using errcode='42501'; end if;
 if x.paid_at is not null then raise exception 'installment already paid' using errcode='22023'; end if;
 if pl.status <> 'active' then raise exception 'plan not active' using errcode='22023'; end if;
 if public.clinicos_patient_balance(pl.patient_id) < x.amount - 0.009 then raise exception 'amount exceeds balance' using errcode='22023'; end if;
 left_amt := x.amount;
 for inv in select i.id from public.clinicos_invoices i where i.patient_id=pl.patient_id and i.status in ('issued','part_paid') order by i.issued_at loop
  exit when left_amt <= 0;
  open_amt := coalesce((select sum(it.quantity*it.unit_price) from public.clinicos_invoice_items it where it.invoice_id=inv.id),0)
   - coalesce((select sum(pm.amount) from public.clinicos_invoice_payments pm where pm.invoice_id=inv.id),0)
   + coalesce((select sum(rv.amount) from public.clinicos_invoice_payment_reversals rv where rv.invoice_id=inv.id),0);
  if open_amt > 0.009 then
   take := least(open_amt, left_amt);
   perform public.clinicos_record_invoice_payment(inv.id, round(take,2), coalesce(p_method,'cash'), coalesce(nullif(btrim(p_reference),''), 'قسط ' || x.seq));
   left_amt := left_amt - take;
  end if;
 end loop;
 update public.clinicos_installments set paid_at=now(), paid_by=auth.uid(), paid_method=coalesce(p_method,'cash') where id=x.id;
 if not exists(select 1 from public.clinicos_installments where plan_id=pl.id and paid_at is null) then update public.clinicos_installment_plans set status='completed' where id=pl.id; end if;
 perform public.clinicos_log_audit(pl.clinic_id,pl.branch_id,'installments.paid','installment',x.id,jsonb_build_object('amount',x.amount,'seq',x.seq));
 return x.amount;
end $$;

create or replace function public.clinicos_cancel_installment_plan(p_plan uuid, p_reason text)
returns void language plpgsql security definer set search_path to '' as $$
declare pl record;
begin
 select * into pl from public.clinicos_installment_plans where id=p_plan;
 if pl.id is null or not public.clinicos_can_access_branch(pl.clinic_id,pl.branch_id,true) or not public.clinicos_has_perm(pl.clinic_id,'billing.write') then raise exception 'installments not permitted' using errcode='42501'; end if;
 if nullif(btrim(p_reason),'') is null then raise exception 'reason required' using errcode='22023'; end if;
 update public.clinicos_installment_plans set status='cancelled', cancel_reason=btrim(p_reason) where id=pl.id and status='active';
 perform public.clinicos_log_audit(pl.clinic_id,pl.branch_id,'installments.cancelled','installment_plan',pl.id,null,btrim(p_reason));
end $$;

-- follow-ups: add installments
alter table public.clinicos_patient_followups drop constraint if exists clinicos_patient_followups_kind_check;
alter table public.clinicos_patient_followups add constraint clinicos_patient_followups_kind_check check (kind in ('recall','plan','package','installment'));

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
 inst as (
  select 'installment'::text k, x.id rid, pl.patient_id pid,
   pl.title || ' — ' || case when x.seq=0 then 'المقدم' else 'القسط ' || x.seq end || ' (ميعاده ' || to_char(x.due_on,'DD/MM') || ')' ttl,
   x.due_on - 2 due, x.amount amt, null::text msg, x.due_on - interval '3 days' since
  from public.clinicos_installments x join public.clinicos_installment_plans pl on pl.id=x.plan_id
  where pl.branch_id=p_branch and pl.status='active' and x.paid_at is null and x.due_on <= today + 2),
 allx as (select * from recall union all select * from plans union all select * from pkgs union all select * from inst)
 select a.k, a.rid, a.pid, p.full_name, p.phone, a.ttl, a.due, a.amt,
  lf.outcome, lf.note, lf.created_at, a.msg
 from allx a join public.patients p on p.id=a.pid and p.branch_id=p_branch
 left join lateral (select f.outcome, f.note, f.created_at from public.clinicos_patient_followups f
   where f.patient_id=a.pid and f.kind=a.k and f.ref_id is not distinct from a.rid order by f.created_at desc limit 1) lf on true
 where a.due <= today and public.clinicos_patient_visible(v_c, a.pid)
  and not public.clinicos_followup_hidden(a.pid, a.k, a.rid, a.since)
 order by a.k, a.due;
end $$;

-- ===== ratings =====
create table if not exists public.clinicos_visit_ratings (
 id uuid primary key default gen_random_uuid(),
 clinic_id uuid not null, branch_id uuid not null, patient_id uuid not null,
 appointment_id uuid references public.clinicos_appointments(id) on delete set null,
 doctor_id uuid,
 token text not null unique,
 score int check (score between 1 and 5),
 comment text check (coalesce(length(comment),0) <= 1000),
 requested_by uuid references auth.users(id), created_at timestamptz not null default now(), rated_at timestamptz,
 unique (appointment_id));
alter table public.clinicos_visit_ratings enable row level security;
drop policy if exists vr_read on public.clinicos_visit_ratings;
create policy vr_read on public.clinicos_visit_ratings for select to authenticated using (
 public.clinicos_can_access_branch(clinic_id, branch_id, false)
 and (public.clinicos_has_perm(clinic_id,'reports.financial') or public.clinicos_has_perm(clinic_id,'appointments.write') or doctor_id=(select auth.uid())));
grant select on public.clinicos_visit_ratings to authenticated;

create or replace function public.clinicos_request_rating(p_appointment uuid)
returns text language plpgsql security definer set search_path to '' as $$
declare a record; v_tok text;
begin
 select * into a from public.clinicos_appointments where id=p_appointment;
 if a.id is null or not public.clinicos_can_access_branch(a.clinic_id,a.branch_id,true) or not public.clinicos_has_perm(a.clinic_id,'appointments.write') then raise exception 'not permitted' using errcode='42501'; end if;
 select token into v_tok from public.clinicos_visit_ratings where appointment_id=a.id;
 if v_tok is null then
  v_tok := encode(extensions.gen_random_bytes(12),'hex');
  insert into public.clinicos_visit_ratings(clinic_id,branch_id,patient_id,appointment_id,doctor_id,token,requested_by) values(a.clinic_id,a.branch_id,a.patient_id,a.id,a.doctor_id,v_tok,auth.uid());
 end if;
 return v_tok;
end $$;

create or replace function public.clinicos_public_rating(p_token text)
returns jsonb language sql stable security definer set search_path to '' as $$
 select jsonb_build_object('clinic', coalesce(nullif(s.display_name,''), c.name), 'logo', s.logo_data,
  'doctor', (select coalesce(u.raw_user_meta_data->>'full_name','') from auth.users u where u.id=r.doctor_id),
  'patient', split_part(p.full_name,' ',1), 'done', r.score is not null)
 from public.clinicos_visit_ratings r join public.clinics c on c.id=r.clinic_id join public.patients p on p.id=r.patient_id
 left join public.clinicos_clinic_settings s on s.clinic_id=r.clinic_id
 where r.token=p_token and length(p_token) >= 16 and r.created_at > now() - interval '60 days'
$$;

create or replace function public.clinicos_public_submit_rating(p_token text, p_score int, p_comment text default null)
returns boolean language plpgsql security definer set search_path to '' as $$
begin
 if p_score not between 1 and 5 or length(coalesce(p_token,'')) < 16 then raise exception 'invalid rating' using errcode='22023'; end if;
 update public.clinicos_visit_ratings set score=p_score, comment=nullif(left(btrim(p_comment),1000),''), rated_at=now()
  where token=p_token and score is null and created_at > now() - interval '60 days';
 return found;
end $$;

revoke all on function public.clinicos_create_installment_plan(uuid,text,numeric,numeric,int,int,date,text) from public, anon;
revoke all on function public.clinicos_pay_installment(uuid,text,text) from public, anon;
revoke all on function public.clinicos_cancel_installment_plan(uuid,text) from public, anon;
revoke all on function public.clinicos_request_rating(uuid) from public, anon;
revoke all on function public.clinicos_public_rating(text) from public;
revoke all on function public.clinicos_public_submit_rating(text,int,text) from public;
grant execute on function public.clinicos_create_installment_plan(uuid,text,numeric,numeric,int,int,date,text) to authenticated;
grant execute on function public.clinicos_pay_installment(uuid,text,text) to authenticated;
grant execute on function public.clinicos_cancel_installment_plan(uuid,text) to authenticated;
grant execute on function public.clinicos_request_rating(uuid) to authenticated;
grant execute on function public.clinicos_public_rating(text) to anon, authenticated;
grant execute on function public.clinicos_public_submit_rating(text,int,text) to anon, authenticated;
