-- Each clinic's own time zone (Settings ← clinic details) everywhere a day / month boundary is computed.
create or replace function public.clinicos_clinic_tz(p_clinic uuid) returns text language sql stable security definer set search_path to '' as $$
 select coalesce((select nullif(s.timezone,'') from public.clinicos_clinic_settings s where s.clinic_id = p_clinic), 'Africa/Cairo')
$$;
grant execute on function public.clinicos_clinic_tz(uuid) to authenticated, anon, service_role;

CREATE OR REPLACE FUNCTION public.clinicos_doctor_day_appointments(p_clinic uuid, p_doctor uuid, p_date date)
 RETURNS TABLE(id uuid, starts_at timestamp with time zone, patient text, phone text, status text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select a.id, a.starts_at, p.full_name, p.phone, a.status from public.clinicos_appointments a join public.patients p on p.id = a.patient_id
  where a.clinic_id = p_clinic and a.doctor_id = p_doctor and a.status not in ('cancelled','canceled','completed','no_show')
    and (a.starts_at at time zone public.clinicos_clinic_tz(p_clinic))::date = p_date and public.clinicos_has_perm(p_clinic, 'attendance.manage')
  order by a.starts_at
$function$;

CREATE OR REPLACE FUNCTION public.clinicos_doctor_day_off(p_clinic uuid, p_doctor uuid, p_date date, p_reason text, p_action text, p_to_doctor uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare e record; a record; moved int := 0; cancelled int := 0; dname text;
begin
  if not public.clinicos_has_perm(p_clinic, 'attendance.manage') then raise exception 'attendance management not permitted' using errcode = '42501'; end if;
  if p_action not in ('transfer','cancel','keep') then raise exception 'invalid action' using errcode = '22023'; end if;
  if coalesce(length(btrim(p_reason)), 0) < 3 then raise exception 'reason required' using errcode = '22023'; end if;
  select * into e from public.clinicos_employees where clinic_id = p_clinic and user_id = p_doctor and active limit 1;
  if e.id is not null and not exists(select 1 from public.clinicos_leave_requests where employee_id = e.id and status = 'approved' and p_date between starts_on and ends_on) then
    insert into public.clinicos_leave_requests(clinic_id, employee_id, kind, starts_on, ends_on, reason, status, requested_by, decided_by, decided_at, decision_note)
    values (p_clinic, e.id, 'unpaid', p_date, p_date, 'اعتذار: ' || btrim(p_reason), 'approved', auth.uid(), auth.uid(), now(), 'سجّلته الإدارة');
  end if;
  if p_action = 'transfer' then
    if p_to_doctor is null or p_to_doctor = p_doctor or not exists(select 1 from public.clinic_memberships m where m.clinic_id = p_clinic and m.user_id = p_to_doctor and m.active)
    then raise exception 'choose another doctor' using errcode = '22023'; end if;
  end if;
  for a in select * from public.clinicos_appointments x where x.clinic_id = p_clinic and x.doctor_id = p_doctor and x.status not in ('cancelled','canceled','completed','no_show')
           and (x.starts_at at time zone public.clinicos_clinic_tz(p_clinic))::date = p_date for update loop
    if p_action = 'transfer' then
      update public.clinicos_appointments set doctor_id = p_to_doctor, notes = concat_ws(' — ', notes, 'محوّل بسبب اعتذار الطبيب') where id = a.id;
      moved := moved + 1;
    elsif p_action = 'cancel' then
      update public.clinicos_appointments set status = 'cancelled', cancel_reason = 'اعتذار الطبيب — هيتحدد موعد تاني' where id = a.id;
      cancelled := cancelled + 1;
    end if;
  end loop;
  select coalesce((select full_name from public.clinicos_employees where clinic_id = p_clinic and user_id = p_doctor limit 1), 'الطبيب') into dname;
  if cancelled > 0 then
    perform public.clinicos_notify_perm(p_clinic, null, 'appointments.write', auth.uid(), 'reschedule', '📞 مواعيد محتاجة تتحدد من جديد',
      cancelled || ' موعد لـ ' || dname || ' يوم ' || to_char(p_date, 'DD/MM') || ' اتلغوا بسبب اعتذار — كلّم المرضى', '#/appointments?date=' || p_date, p_doctor::text || '@' || p_date);
  end if;
  perform public.clinicos_notify(p_clinic, p_doctor, 'dayoff', '🙏 اتسجل اعتذارك يوم ' || to_char(p_date, 'DD/MM'), btrim(p_reason), '#/appointments', p_date::text);
  perform public.clinicos_log_audit(p_clinic, null, 'doctor.day_off', 'user', p_doctor, jsonb_build_object('date', p_date, 'action', p_action, 'moved', moved, 'cancelled', cancelled, 'to', p_to_doctor), p_reason);
  return jsonb_build_object('moved', moved, 'cancelled', cancelled);
end $function$;

CREATE OR REPLACE FUNCTION public.clinicos_financial_report(p_clinic uuid, p_period text, p_anchor date DEFAULT CURRENT_DATE, p_branch uuid DEFAULT NULL::uuid)
 RETURNS TABLE(period_start date, period_end date, branch_id uuid, invoiced numeric, collected numeric, outstanding_as_of_end numeric, invoice_count bigint, payment_count bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_start date;v_end date;v_step interval; tz text := public.clinicos_clinic_tz(p_clinic);
begin
if auth.uid() is null or p_clinic is null or p_anchor is null or not isfinite(p_anchor) or p_period is null or p_period not in ('daily','weekly','monthly','quarterly','yearly') then raise exception 'invalid report request' using errcode='22023';end if;
if not exists(select 1 from public.clinic_memberships m where m.clinic_id=p_clinic and m.user_id=auth.uid() and m.active and public.clinicos_has_perm(m.clinic_id,'reports.financial')) then raise exception 'report access denied' using errcode='42501';end if;
v_start:=case p_period when 'daily' then p_anchor when 'weekly' then date_trunc('week',p_anchor::timestamp)::date when 'monthly' then date_trunc('month',p_anchor::timestamp)::date when 'quarterly' then date_trunc('quarter',p_anchor::timestamp)::date else date_trunc('year',p_anchor::timestamp)::date end;
v_step:=case p_period when 'daily' then interval '1 day' when 'weekly' then interval '7 days' when 'monthly' then interval '1 month' when 'quarterly' then interval '3 months' else interval '1 year' end;
v_end:=(v_start::timestamp+v_step)::date;
if p_branch is not null and not public.clinicos_can_access_branch(p_clinic,p_branch,false) then raise exception 'branch access denied' using errcode='42501';end if;
return query
with allowed as (
select b.id from public.branches b where b.clinic_id=p_clinic and (p_branch is null or b.id=p_branch) and public.clinicos_can_access_branch(p_clinic,b.id,false)
), invoice_totals as (
select i.id,i.branch_id,i.issued_at,coalesce(sum(it.quantity*it.unit_price),0)::numeric as total
from public.clinicos_invoices i join allowed a on a.id=i.branch_id
left join public.clinicos_invoice_items it on it.invoice_id=i.id and it.clinic_id=i.clinic_id and it.branch_id=i.branch_id
where i.clinic_id=p_clinic and i.status<>'draft' and i.issued_at < (v_end::timestamp at time zone tz)
group by i.id,i.branch_id,i.issued_at
), period_invoices as (
select t.branch_id,sum(t.total) as amount,count(*) as cnt from invoice_totals t
where t.issued_at >= (v_start::timestamp at time zone tz) group by t.branch_id
), period_payments as (
select pay.branch_id,sum(pay.amount) as amount,count(*) filter(where pay.amount>0) as cnt from public.clinicos_net_invoice_payments pay
join allowed a on a.id=pay.branch_id
where pay.clinic_id=p_clinic and pay.created_at >= (v_start::timestamp at time zone tz) and pay.created_at < (v_end::timestamp at time zone tz)
group by pay.branch_id
), cumulative_payments as (
select pay.branch_id,sum(pay.amount) as amount from public.clinicos_net_invoice_payments pay
join allowed a on a.id=pay.branch_id
where pay.clinic_id=p_clinic and pay.created_at < (v_end::timestamp at time zone tz)
group by pay.branch_id
), cumulative_invoices as (
select t.branch_id,sum(t.total) as amount from invoice_totals t group by t.branch_id
)
select v_start,v_end,a.id,coalesce(pi.amount,0)::numeric,coalesce(pp.amount,0)::numeric,
(coalesce(ci.amount,0)-coalesce(cp.amount,0))::numeric,coalesce(pi.cnt,0)::bigint,coalesce(pp.cnt,0)::bigint
from allowed a left join period_invoices pi on pi.branch_id=a.id left join period_payments pp on pp.branch_id=a.id left join cumulative_invoices ci on ci.branch_id=a.id left join cumulative_payments cp on cp.branch_id=a.id order by a.id;
end $function$;

CREATE OR REPLACE FUNCTION public.clinicos_followup_hidden(p_patient uuid, p_kind text, p_ref uuid, p_since timestamp with time zone)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select exists(select 1 from (select f.outcome, f.next_on, f.created_at from public.clinicos_patient_followups f
   where f.patient_id=p_patient and f.kind=p_kind and f.ref_id is not distinct from p_ref and f.created_at>=p_since order by f.created_at desc limit 1) l
  where l.outcome in ('booked','declined')
   or (l.outcome='later' and coalesce(l.next_on, (l.created_at at time zone public.clinicos_clinic_tz((select clinic_id from public.patients where id=p_patient)))::date + 7) > (now() at time zone public.clinicos_clinic_tz((select clinic_id from public.patients where id=p_patient)))::date)
   or (l.outcome in ('no_answer','called','whatsapp') and l.created_at > now() - interval '2 days'))
$function$;

CREATE OR REPLACE FUNCTION public.clinicos_followups_due(p_branch uuid)
 RETURNS TABLE(kind text, ref_id uuid, patient_id uuid, patient_name text, phone text, title text, due_on date, amount numeric, last_outcome text, last_note text, last_at timestamp with time zone, message text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_c uuid; today date; tz text;
begin
 select clinic_id into v_c from public.branches where id=p_branch; tz := public.clinicos_clinic_tz(v_c); today := (now() at time zone tz)::date;
 if v_c is null or not public.clinicos_can_access_branch(v_c,p_branch,false) or not public.clinicos_has_perm(v_c,'appointments.write') then raise exception 'followups not permitted' using errcode='42501'; end if;
 return query
 with last_svc as (
  select ii.service_id, i.patient_id, max(ii.added_at) last_at
  from public.clinicos_invoice_items ii join public.clinicos_invoices i on i.id=ii.invoice_id
  where ii.branch_id=p_branch and ii.service_id is not null and coalesce(i.status,'') not in ('void','cancelled')
  group by ii.service_id, i.patient_id),
 recall as (
  select 'recall'::text k, r.id rid, ls.patient_id pid, s.name || ' — آخر مرة ' || to_char((ls.last_at at time zone tz)::date,'DD/MM/YYYY') ttl,
   ((ls.last_at at time zone tz)::date + r.after_days) due, null::numeric amt, r.message msg, ls.last_at since
  from public.clinicos_recall_rules r join public.clinicos_services s on s.id=r.service_id
  join last_svc ls on ls.service_id=r.service_id
  where r.clinic_id=v_c and r.active and (ls.last_at at time zone tz)::date + r.after_days <= today
   and (ls.last_at at time zone tz)::date + r.after_days > today - 365
   and not exists(select 1 from public.clinicos_appointments a where a.patient_id=ls.patient_id and a.starts_at > ls.last_at + interval '1 day'
      and a.status not in ('cancelled','canceled','no_show'))),
 plans as (
  select 'plan'::text k, t.id rid, t.patient_id pid, t.title || ' — ' || case t.status when 'proposed' then 'مقترحة' when 'accepted' then 'وافق عليها' else t.status end ttl,
   (t.created_at at time zone tz)::date + 7 due,
   (select coalesce(sum(x.quantity*x.unit_price - x.discount),0) from public.clinicos_treatment_plan_items x where x.plan_id=t.id and x.status<>'cancelled') amt,
   null::text msg, t.created_at since
  from public.clinicos_treatment_plans t
  where t.branch_id=p_branch and t.status in ('proposed','accepted') and t.created_at < now() - interval '7 days' and t.created_at > now() - interval '18 months'
   and not exists(select 1 from public.clinicos_treatment_plan_items x where x.plan_id=t.id and x.status in ('done','scheduled'))
   and not exists(select 1 from public.clinicos_appointments a where a.patient_id=t.patient_id and a.starts_at > now() and a.status not in ('cancelled','canceled','no_show'))),
 pkgs as (
  select 'package'::text k, pp.id rid, pp.patient_id pid, pp.name || ' — فاضل ' || (pp.sessions_total-pp.sessions_used) || ' جلسة' ttl,
   (coalesce((select max(u.used_at) from public.clinicos_package_usages u where u.patient_package_id=pp.id and u.reversed_at is null), pp.sold_at) at time zone tz)::date + coalesce(k2.interval_days, 30) due,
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
end $function$;

CREATE OR REPLACE FUNCTION public.clinicos_inventory_month(p_branch uuid, p_month date)
 RETURNS TABLE(item_id uuid, name text, unit text, bought_qty numeric, bought_value numeric, issued_qty numeric, issued_value numeric, used_qty numeric, waste_qty numeric, store_qty numeric, clinic_qty numeric, stock_value numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_c uuid; a timestamptz; b timestamptz;
begin
 select clinic_id into v_c from public.branches where id=p_branch;
 if v_c is null or not public.clinicos_can_access_branch(v_c,p_branch,false) or not public.clinicos_has_perm(v_c,'inventory.read') then raise exception 'inventory not permitted' using errcode='42501'; end if;
 a := (date_trunc('month',p_month)::date)::timestamp at time zone public.clinicos_clinic_tz(v_c);
 b := ((date_trunc('month',p_month)+interval '1 month')::date)::timestamp at time zone public.clinicos_clinic_tz(v_c);
 return query
 select i.id, i.name, i.unit,
  coalesce(sum(m.quantity_delta) filter (where m.reason='purchase' and m.created_at>=a and m.created_at<b),0),
  round(coalesce(sum(m.quantity_delta*coalesce(m.unit_cost,0)) filter (where m.reason='purchase' and m.created_at>=a and m.created_at<b),0),2),
  coalesce(sum(m.quantity_delta) filter (where m.reason='transfer_in' and m.location='clinic' and m.created_at>=a and m.created_at<b),0),
  round(coalesce(sum(m.quantity_delta*coalesce(m.unit_cost,i.pack_price,0)) filter (where m.reason='transfer_in' and m.location='clinic' and m.created_at>=a and m.created_at<b),0),2),
  coalesce(-sum(m.quantity_delta) filter (where m.reason='usage' and m.created_at>=a and m.created_at<b),0),
  coalesce(-sum(m.quantity_delta) filter (where m.reason='adjustment' and m.quantity_delta<0 and m.created_at>=a and m.created_at<b),0),
  coalesce(sum(m.quantity_delta) filter (where m.location='store'),0),
  coalesce(sum(m.quantity_delta) filter (where m.location='clinic'),0),
  round(coalesce(sum(m.quantity_delta*coalesce(m.unit_cost,i.pack_price,0)),0),2)
 from public.clinicos_inventory_items i join public.clinicos_inventory_lots l on l.item_id=i.id and l.branch_id=p_branch
 left join public.clinicos_stock_movements m on m.lot_id=l.id
 where i.clinic_id=v_c group by i.id order by i.name;
end $function$;

CREATE OR REPLACE FUNCTION public.clinicos_leave_balances(p_clinic uuid, p_year integer DEFAULT NULL::integer)
 RETURNS TABLE(employee_id uuid, full_name text, annual_total integer, annual_used integer, casual_total integer, casual_used integer, sick_used integer, unpaid_used integer, pending integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare y int := coalesce(p_year, extract(year from (now() at time zone public.clinicos_clinic_tz(p_clinic)))::int); mgr boolean;
begin
 mgr := public.clinicos_has_perm(p_clinic,'attendance.manage') or public.clinicos_has_perm(p_clinic,'hr.read');
 if not mgr and not exists(select 1 from public.clinicos_employees e where e.clinic_id=p_clinic and e.user_id=auth.uid()) then raise exception 'not permitted' using errcode='42501'; end if;
 return query
 select e.id, e.full_name, e.annual_leave_days,
  coalesce(sum(public.clinicos_leave_days(l.starts_on,l.ends_on,e.work_days,y)) filter (where l.kind='annual' and l.status='approved'),0)::int,
  e.casual_leave_days,
  coalesce(sum(public.clinicos_leave_days(l.starts_on,l.ends_on,e.work_days,y)) filter (where l.kind='casual' and l.status='approved'),0)::int,
  coalesce(sum(public.clinicos_leave_days(l.starts_on,l.ends_on,e.work_days,y)) filter (where l.kind='sick' and l.status='approved'),0)::int,
  coalesce(sum(public.clinicos_leave_days(l.starts_on,l.ends_on,e.work_days,y)) filter (where l.kind='unpaid' and l.status='approved'),0)::int,
  count(l.id) filter (where l.status='pending')::int
 from public.clinicos_employees e
 left join public.clinicos_leave_requests l on l.employee_id=e.id and l.starts_on <= make_date(y,12,31) and l.ends_on >= make_date(y,1,1)
 where e.clinic_id=p_clinic and e.active and (mgr or e.user_id=auth.uid())
 group by e.id order by e.full_name;
end $function$;

CREATE OR REPLACE FUNCTION public.clinicos_my_earnings_months(p_clinic uuid)
 RETURNS TABLE(month text, services bigint, earned numeric, paid numeric, unpaid numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select to_char(e.recorded_at at time zone public.clinicos_clinic_tz(p_clinic), 'YYYY-MM'), count(*), sum(e.amount),
         coalesce(sum(e.amount) filter (where e.paid_at is not null), 0), coalesce(sum(e.amount) filter (where e.paid_at is null), 0)
  from public.clinicos_doctor_earnings e
  where e.clinic_id = p_clinic and e.doctor_id = (select auth.uid())
    and exists(select 1 from public.clinic_memberships m where m.clinic_id = p_clinic and m.user_id = (select auth.uid()) and m.active)
  group by 1 order by 1 desc limit 24
$function$;

CREATE OR REPLACE FUNCTION public.clinicos_payroll_expense_report(p_clinic uuid, p_period text, p_anchor date)
 RETURNS TABLE(period_start date, period_end date, amount numeric, payroll_count bigint)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  first_day date;
  last_day date;
begin
  if p_clinic is null or p_anchor is null or not isfinite(p_anchor)
     or p_period is null or p_period not in ('daily','weekly','monthly','quarterly','yearly') then
    raise exception 'invalid report request' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.clinic_memberships m
    where m.clinic_id = p_clinic and m.user_id = auth.uid() and m.active and m.role = 'owner'
  ) then
    raise exception 'payroll report access denied' using errcode = '42501';
  end if;
  first_day := case when p_period = 'daily' then p_anchor
                    else date_trunc(case p_period when 'weekly' then 'week' when 'monthly' then 'month' when 'quarterly' then 'quarter' else 'year' end, p_anchor::timestamp)::date end;
  last_day := (first_day + case p_period
    when 'daily' then interval '1 day' when 'weekly' then interval '7 days'
    when 'monthly' then interval '1 month' when 'quarterly' then interval '3 months'
    else interval '1 year' end)::date;
  return query
    select first_day, last_day, coalesce(sum(e.amount), 0), count(*)
    from public.clinicos_payroll_expenses e
    where e.clinic_id = p_clinic
      and e.recorded_at >= (first_day::timestamp at time zone public.clinicos_clinic_tz(p_clinic))
      and e.recorded_at < (last_day::timestamp at time zone public.clinicos_clinic_tz(p_clinic));
end
$function$;

CREATE OR REPLACE FUNCTION public.clinicos_sell_package(p_patient uuid, p_package uuid, p_discount numeric DEFAULT 0, p_doctor uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare p record; k record; inv uuid; item uuid; v_id uuid; disc numeric := coalesce(p_discount,0);
begin
 select id, clinic_id, branch_id into p from public.patients where id=p_patient;
 if p.id is null or not public.clinicos_can_access_branch(p.clinic_id,p.branch_id,true) or not public.clinicos_has_perm(p.clinic_id,'packages.sell')
  or not public.clinicos_patient_visible(p.clinic_id,p.id) or not public.clinicos_clinic_writable(p.clinic_id) then raise exception 'packages not permitted' using errcode='42501'; end if;
 select * into k from public.clinicos_packages where id=p_package and clinic_id=p.clinic_id and active;
 if k.id is null then raise exception 'package not found' using errcode='22023'; end if;
 if disc < 0 or disc > k.price then raise exception 'invalid discount' using errcode='22023'; end if;
 if p_doctor is not null and not public.clinicos_is_practitioner(p.clinic_id,p_doctor,p.branch_id) then raise exception 'doctor not assigned to branch' using errcode='22023'; end if;
 inv := public.clinicos_open_patient_invoice(p.id);
 insert into public.clinicos_invoice_items(clinic_id,branch_id,invoice_id,description,quantity,unit_price,service_id,performed_by,list_price,discount_amount,discount_note,added_by)
 values(p.clinic_id,p.branch_id,inv,'باكدج: '||k.name||' ('||k.sessions||' جلسات)',1,k.price-disc,null,p_doctor,k.price,disc,case when disc>0 then 'خصم باكدج' end,auth.uid())
 returning id into item;
 insert into public.clinicos_patient_packages(clinic_id,branch_id,patient_id,package_id,name,service_id,sessions_total,price,discount,invoice_item_id,sold_by,doctor_id,expires_on)
 values(p.clinic_id,p.branch_id,p.id,k.id,k.name,k.service_id,k.sessions,k.price,disc,item,auth.uid(),p_doctor,
  case when k.valid_days is not null then (now() at time zone public.clinicos_clinic_tz(p.clinic_id))::date + k.valid_days end)
 returning id into v_id;
 perform public.clinicos_log_audit(p.clinic_id,p.branch_id,'package.sold','patient_package',v_id,jsonb_build_object('name',k.name,'price',k.price,'discount',disc));
 return v_id;
end $function$;

CREATE OR REPLACE FUNCTION public.clinicos_stock_in(p_branch uuid, p_item uuid, p_qty numeric, p_unit_price numeric, p_lot text DEFAULT NULL::text, p_expires date DEFAULT NULL::date, p_record_expense boolean DEFAULT true, p_supplier uuid DEFAULT NULL::uuid, p_location text DEFAULT 'store'::text, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_c uuid; it record; v_lot uuid; v_code text; amt numeric; exp_id uuid;
begin
 select clinic_id into v_c from public.branches where id=p_branch;
 if v_c is null or not public.clinicos_can_access_branch(v_c,p_branch,true) or not public.clinicos_has_perm(v_c,'inventory.write') or not public.clinicos_clinic_writable(v_c)
  then raise exception 'inventory not permitted' using errcode='42501'; end if;
 select * into it from public.clinicos_inventory_items where id=p_item and clinic_id=v_c;
 if it.id is null then raise exception 'item not found' using errcode='22023'; end if;
 if p_qty is null or p_qty<=0 then raise exception 'invalid quantity' using errcode='22023'; end if;
 if p_unit_price is not null and p_unit_price<0 then raise exception 'invalid price' using errcode='22023'; end if;
 if p_location not in ('store','clinic') then raise exception 'invalid location' using errcode='22023'; end if;
 v_code := coalesce(nullif(btrim(p_lot),''), 'IN-'||to_char(now() at time zone public.clinicos_clinic_tz(v_c),'YYMMDD'));
 insert into public.clinicos_inventory_lots(clinic_id,branch_id,item_id,lot_code,expires_on,unit_cost,received_at)
 values(v_c,p_branch,p_item,v_code,p_expires,coalesce(p_unit_price,it.pack_price),now())
 on conflict(branch_id,item_id,lot_code) do update set unit_cost=coalesce(excluded.unit_cost,public.clinicos_inventory_lots.unit_cost),
   expires_on=coalesce(excluded.expires_on,public.clinicos_inventory_lots.expires_on)
 returning id into v_lot;
 insert into public.clinicos_stock_movements(clinic_id,branch_id,lot_id,quantity_delta,reason,location,note,unit_cost)
 values(v_c,p_branch,v_lot,p_qty,'purchase',p_location,nullif(btrim(p_note),''),coalesce(p_unit_price,it.pack_price));
 if p_unit_price is not null then update public.clinicos_inventory_items set pack_price=p_unit_price where id=p_item; end if;
 amt := round(p_qty*coalesce(p_unit_price,0),2);
 if p_record_expense and amt>0 then
  insert into public.clinicos_expenses(clinic_id,branch_id,category_id,amount,description,payment_method,supplier_id,recorded_by)
  values(v_c,p_branch,public.clinicos_materials_category(v_c),amt,'شراء '||it.name||' ('||p_qty||' '||it.unit||')','cash',p_supplier,auth.uid())
  returning id into exp_id;
 end if;
 perform public.clinicos_log_audit(v_c,p_branch,'inventory.stock_in','inventory_item',p_item,jsonb_build_object('qty',p_qty,'price',p_unit_price,'expense',exp_id));
 return jsonb_build_object('lot',v_lot,'expense',exp_id,'amount',amt);
end $function$;

CREATE OR REPLACE FUNCTION public.clinicos_tag_patient_photo(p_file uuid, p_stage text, p_area text, p_session uuid DEFAULT NULL::uuid, p_taken date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare f record;
begin
 select * into f from public.clinicos_patient_files where id=p_file and state<>'deleted';
 if f.id is null or not public.clinicos_can_access_branch(f.clinic_id,f.branch_id,true) or not public.clinicos_has_perm(f.clinic_id,'patients.write') then raise exception 'file upload not authorized' using errcode='42501'; end if;
 if p_stage is not null and p_stage not in ('before','after','progress') then raise exception 'invalid stage' using errcode='22023'; end if;
 if p_session is not null and not exists(select 1 from public.clinicos_aesthetic_sessions where id=p_session and patient_id=f.patient_id) then raise exception 'session not found' using errcode='22023'; end if;
 update public.clinicos_patient_files set photo_stage=p_stage, body_area=nullif(btrim(p_area),''), aesthetic_session_id=p_session, taken_on=coalesce(p_taken,(now() at time zone public.clinicos_clinic_tz(f.clinic_id))::date) where id=f.id;
end $function$;

CREATE OR REPLACE FUNCTION public.clinicos_trg_notify_appointment()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare pname text;
begin
  if new.doctor_id is null or new.status in ('cancelled','canceled') then return new; end if;
  if tg_op = 'UPDATE' and new.doctor_id is not distinct from old.doctor_id and new.starts_at = old.starts_at then return new; end if;
  if new.doctor_id = auth.uid() then return new; end if;
  select full_name into pname from public.patients where id = new.patient_id;
  perform public.clinicos_notify(new.clinic_id, new.doctor_id, case when tg_op = 'INSERT' then 'appt_new' else 'appt_moved' end,
    case when tg_op = 'INSERT' then '📅 موعد جديد' else '🔁 موعد اتعدّل' end,
    coalesce(pname, 'مريض') || ' — ' || public.clinicos_fmt_time(new.clinic_id, new.starts_at),
    '#/appointments?date=' || to_char(new.starts_at at time zone public.clinicos_clinic_tz(new.clinic_id), 'YYYY-MM-DD'), new.id::text || '@' || extract(epoch from new.starts_at)::bigint);
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.clinicos_use_package_session(p_pp uuid, p_session uuid DEFAULT NULL::uuid, p_note text DEFAULT NULL::text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare pp record; v_left int;
begin
 select * into pp from public.clinicos_patient_packages where id=p_pp for update;
 if pp.id is null or not public.clinicos_can_access_branch(pp.clinic_id,pp.branch_id,true) or not public.clinicos_has_perm(pp.clinic_id,'packages.use')
  or not public.clinicos_patient_visible(pp.clinic_id,pp.patient_id) or not public.clinicos_clinic_writable(pp.clinic_id) then raise exception 'packages not permitted' using errcode='42501'; end if;
 if pp.status <> 'active' then raise exception 'package not active' using errcode='22023'; end if;
 if pp.expires_on is not null and pp.expires_on < (now() at time zone public.clinicos_clinic_tz(pp.clinic_id))::date then raise exception 'package expired' using errcode='22023'; end if;
 if pp.sessions_used >= pp.sessions_total then raise exception 'no sessions left' using errcode='22023'; end if;
 if p_session is not null and not exists(select 1 from public.clinicos_aesthetic_sessions where id=p_session and patient_id=pp.patient_id) then raise exception 'session not found' using errcode='22023'; end if;
 insert into public.clinicos_package_usages(clinic_id,patient_package_id,aesthetic_session_id,used_by,note) values(pp.clinic_id,pp.id,p_session,auth.uid(),nullif(btrim(p_note),''));
 update public.clinicos_patient_packages set sessions_used=sessions_used+1, status=case when sessions_used+1>=sessions_total then 'completed' else status end where id=pp.id;
 if p_session is not null then update public.clinicos_aesthetic_sessions set patient_package_id=pp.id where id=p_session; end if;
 v_left := pp.sessions_total - pp.sessions_used - 1;
 perform public.clinicos_log_audit(pp.clinic_id,pp.branch_id,'package.session_used','patient_package',pp.id,jsonb_build_object('left',v_left));
 return v_left;
end $function$;

-- only real time zone names can be saved
create or replace function public.clinicos_check_timezone() returns trigger language plpgsql set search_path to '' as $$
begin
 if new.timezone is not null and new.timezone <> '' and not exists(select 1 from pg_catalog.pg_timezone_names where name = new.timezone) then
  raise exception 'invalid timezone' using errcode='22023';
 end if;
 return new;
end $$;
drop trigger if exists clinicos_settings_timezone_check on public.clinicos_clinic_settings;
create trigger clinicos_settings_timezone_check before insert or update of timezone on public.clinicos_clinic_settings for each row execute function public.clinicos_check_timezone();
