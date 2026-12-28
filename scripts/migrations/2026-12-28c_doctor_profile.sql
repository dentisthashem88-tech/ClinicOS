-- Doctor file: work done, money actually collected and his share of it, what patients still owe on his work,
-- attendance and deductions/bonuses. The owner (or payroll) sees any doctor; a doctor sees only his own.
-- A salaried doctor sees his attendance, cases and deductions/bonuses, not the money of his cases.
create or replace function public.clinicos_doctor_profile(p_clinic uuid, p_doctor uuid, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare tz text; boss boolean; cfg public.clinicos_compensation%rowtype; emp public.clinicos_employees%rowtype;
 kind text; show_money boolean; r jsonb; items jsonb; att jsonb; adj jsonb; slips jsonb; name text;
begin
 if auth.uid() is null then raise exception 'authentication required' using errcode='42501'; end if;
 boss := public.clinicos_is_owner(p_clinic) or public.clinicos_has_perm(p_clinic,'payroll.manage');
 if not boss and p_doctor is distinct from auth.uid() then raise exception 'not permitted' using errcode='42501'; end if;
 if not exists(select 1 from public.clinic_memberships m where m.clinic_id=p_clinic and m.user_id=p_doctor) then raise exception 'not found' using errcode='22023'; end if;
 tz := coalesce((select nullif(timezone,'') from public.clinicos_clinic_settings where clinic_id=p_clinic),'Africa/Cairo');
 select * into cfg from public.clinicos_compensation c where c.clinic_id=p_clinic and c.user_id=p_doctor order by (c.branch_id is not null) desc limit 1;
 select * into emp from public.clinicos_employees e where e.clinic_id=p_clinic and e.user_id=p_doctor order by e.active desc limit 1;
 name := coalesce(emp.full_name, (select u.raw_user_meta_data->>'full_name' from auth.users u where u.id=p_doctor), (select u.email::text from auth.users u where u.id=p_doctor));
 kind := case
   when cfg.id is not null and (cfg.percentage > 0 or cfg.fixed_amount > 0) and coalesce(emp.base_salary,0) > 0 then 'both'
   when cfg.id is not null and (cfg.percentage > 0 or cfg.fixed_amount > 0) then 'commission'
   when coalesce(emp.base_salary,0) > 0 then 'salary' else 'none' end;
 show_money := boss or kind in ('commission','both');

 with it as (
  select x.id, x.description, x.quantity*x.unit_price net, x.added_at, x.service_id, i.id inv_id, i.number, i.status, pa.full_name patient, pa.id patient_id,
   e.amount earned, e.paid_at earn_paid,
   case when cfg.id is null then 0 else round(
     case when cfg.model in ('fixed','mixed') then cfg.fixed_amount*x.quantity else 0 end
     + (x.quantity*x.unit_price - case when cfg.deduct_lab then least(public.clinicos_item_lab_cost(x.id), x.quantity*x.unit_price) else 0 end)
       * case when cfg.model in ('percent','mixed') then cfg.percentage else 0 end / 100, 2) end share_full
  from public.clinicos_invoice_items x
  join public.clinicos_invoices i on i.id=x.invoice_id and i.status <> 'void'
  join public.patients pa on pa.id=i.patient_id
  left join public.clinicos_doctor_earnings e on e.invoice_item_id=x.id
  where x.clinic_id=p_clinic and x.performed_by=p_doctor and (x.added_at at time zone tz)::date between p_from and p_to),
 inv as (
  select i2.id, coalesce((select sum(y.quantity*y.unit_price) from public.clinicos_invoice_items y where y.invoice_id=i2.id),0) total,
   coalesce((select sum(np.amount) from public.clinicos_net_invoice_payments np where np.invoice_id=i2.id),0) paid
  from public.clinicos_invoices i2 where i2.id in (select inv_id from it)),
 j as (
  select it.*, case when it.status='draft' or inv.total<=0 then 0 else least(1, greatest(0, inv.paid/inv.total)) end ratio
  from it join inv on inv.id=it.inv_id)
 select jsonb_build_object(
   'cases', (select count(distinct patient_id) from j),
   'services', (select count(*) from j where service_id is not null),
   'billed', coalesce((select sum(net) from j),0),
   'collected', coalesce((select round(sum(net*ratio),2) from j),0),
   'uncollected', coalesce((select round(sum(net*(1-ratio)),2) from j),0),
   'share_collected', coalesce((select round(sum(case when earned is not null then earned else share_full*ratio end),2) from j),0),
   'share_pending', coalesce((select round(sum(case when earned is not null then 0 else share_full*(1-ratio) end),2) from j),0),
   'share_recorded', coalesce((select sum(earned) from j),0)),
  coalesce((select jsonb_agg(jsonb_build_object('date',(added_at at time zone tz)::date,'patient',patient,'patient_id',patient_id,'service',description,'invoice',number,
     'status',status,'net',net,'paid_pct',round(ratio*100),'share',case when earned is not null then earned else round(share_full*ratio,2) end,
     'share_pending',case when earned is not null then 0 else round(share_full*(1-ratio),2) end) order by added_at desc)
   from (select * from j order by added_at desc limit 300) z), '[]'::jsonb)
 into r, items;

 -- all-time payable balance (only fully paid invoices create a payable share)
 r := r || jsonb_build_object(
   'payable_unpaid', coalesce((select sum(o.amount) from public.clinicos_doctor_earnings o where o.clinic_id=p_clinic and o.doctor_id=p_doctor and o.paid_at is null),0),
   'paid_out_period', coalesce((select sum(o.amount) from public.clinicos_doctor_earnings o where o.clinic_id=p_clinic and o.doctor_id=p_doctor and o.paid_at is not null and (o.paid_at at time zone tz)::date between p_from and p_to),0),
   'deductions_open', coalesce((select sum(a.amount) from public.clinicos_doctor_earning_adjustments a where a.clinic_id=p_clinic and a.doctor_id=p_doctor and a.settled_at is null),0));
 r := r || jsonb_build_object('net_due', (r->>'payable_unpaid')::numeric - (r->>'deductions_open')::numeric);

 -- attendance
 if emp.id is not null then
  select jsonb_build_object(
    'present', count(*) filter (where a.status in ('present','late','half_day')),
    'late', count(*) filter (where a.status='late'),
    'absent', count(*) filter (where a.status='absent'),
    'leave', count(*) filter (where a.status='leave'),
    'late_minutes', coalesce(sum(a.late_minutes),0),
    'overtime_minutes', coalesce(sum(a.overtime_minutes),0),
    'hours', round(coalesce(sum(extract(epoch from (a.check_out-a.check_in))/3600),0)::numeric,1),
    'days', coalesce(jsonb_agg(jsonb_build_object('date',a.work_date,'status',a.status,'in',a.check_in,'out',a.check_out,'late',a.late_minutes) order by a.work_date desc) filter (where a.id is not null),'[]'::jsonb))
   into att from public.clinicos_attendance a where a.employee_id=emp.id and a.work_date between p_from and p_to;
  select jsonb_build_object(
    'deductions', coalesce(sum(coalesce(x.applied_amount,x.approved_amount,0)) filter (where x.kind<>'overtime' and x.status='approved'),0),
    'overtime', coalesce(sum(coalesce(x.applied_amount,x.approved_amount,0)) filter (where x.kind='overtime' and x.status='approved'),0),
    'pending', count(*) filter (where x.status='pending'),
    'list', coalesce(jsonb_agg(jsonb_build_object('date',x.work_date,'kind',x.kind,'minutes',x.minutes,'amount',coalesce(x.applied_amount,x.approved_amount,x.computed_amount),'status',x.status,'note',x.note) order by x.work_date desc),'[]'::jsonb))
   into adj from public.clinicos_attendance_adjustments x where x.employee_id=emp.id and x.work_date between p_from and p_to;
  select coalesce(jsonb_agg(jsonb_build_object('period',ru.period,'kind',l.kind,'amount',l.amount,'reason',l.reason) order by ru.period desc),'[]'::jsonb)
   into slips from public.clinicos_payslip_lines l join public.clinicos_payslips s on s.id=l.payslip_id join public.clinicos_payroll_runs ru on ru.id=s.run_id
   where s.employee_id=emp.id and ru.period between to_char(p_from,'YYYY-MM') and to_char(p_to,'YYYY-MM');
 end if;

 return jsonb_build_object(
  'doctor', jsonb_build_object('id',p_doctor,'name',name,'kind',kind,'model',cfg.model,'percentage',cfg.percentage,'fixed',cfg.fixed_amount,
     'deduct_lab',cfg.deduct_lab,'base_salary',case when boss or p_doctor=auth.uid() then emp.base_salary end,'job_title',emp.job_title,'has_employee',emp.id is not null),
  'show_money', show_money,
  'work', jsonb_build_object('cases',r->'cases','services',r->'services',
     'appointments',(select count(*) from public.clinicos_appointments ap where ap.clinic_id=p_clinic and ap.doctor_id=p_doctor and ap.status in ('checked_in','in_progress','completed') and (ap.starts_at at time zone tz)::date between p_from and p_to),
     'no_show',(select count(*) from public.clinicos_appointments ap where ap.clinic_id=p_clinic and ap.doctor_id=p_doctor and ap.status='no_show' and (ap.starts_at at time zone tz)::date between p_from and p_to)),
  'money', case when show_money then r - 'cases' - 'services' end,
  'items', case when show_money then items else (select coalesce(jsonb_agg(e - 'net' - 'share' - 'share_pending' - 'paid_pct'),'[]'::jsonb) from jsonb_array_elements(items) e) end,
  'attendance', att, 'adjustments', adj, 'payslip_lines', coalesce(slips,'[]'::jsonb));
end $$;
revoke all on function public.clinicos_doctor_profile(uuid,uuid,date,date) from public, anon;
grant execute on function public.clinicos_doctor_profile(uuid,uuid,date,date) to authenticated;

-- list of doctors for the owner's doctors page
create or replace function public.clinicos_doctors_overview(p_clinic uuid, p_from date, p_to date)
returns table(doctor_id uuid, name text, kind text, cases bigint, billed numeric, collected numeric, share_collected numeric, share_pending numeric, present_days bigint, absent_days bigint)
language plpgsql stable security definer set search_path='' as $$
declare tz text;
begin
 if not (public.clinicos_is_owner(p_clinic) or public.clinicos_has_perm(p_clinic,'payroll.manage')) then raise exception 'not permitted' using errcode='42501'; end if;
 tz := coalesce((select nullif(timezone,'') from public.clinicos_clinic_settings where clinic_id=p_clinic),'Africa/Cairo');
 return query
 with docs as (
  select distinct m.user_id from public.clinic_memberships m where m.clinic_id=p_clinic and m.active
   and (m.role in ('doctor','owner','medical_manager') or exists(select 1 from public.clinicos_compensation c where c.clinic_id=p_clinic and c.user_id=m.user_id)
        or exists(select 1 from public.clinicos_employees e where e.clinic_id=p_clinic and e.user_id=m.user_id and e.staff_type='doctor')))
 select d.user_id, (p->'doctor'->>'name'), (p->'doctor'->>'kind'),
  coalesce((p->'work'->>'cases')::bigint,0), coalesce((p->'money'->>'billed')::numeric,0), coalesce((p->'money'->>'collected')::numeric,0),
  coalesce((p->'money'->>'share_collected')::numeric,0), coalesce((p->'money'->>'share_pending')::numeric,0),
  coalesce((p->'attendance'->>'present')::bigint,0), coalesce((p->'attendance'->>'absent')::bigint,0)
 from docs d cross join lateral (select public.clinicos_doctor_profile(p_clinic, d.user_id, p_from, p_to) p) x
 where (p->'work'->>'cases')::int > 0 or exists(select 1 from public.clinicos_compensation c where c.clinic_id=p_clinic and c.user_id=d.user_id)
   or exists(select 1 from public.clinicos_employees e where e.clinic_id=p_clinic and e.user_id=d.user_id and e.staff_type='doctor')
 order by 5 desc;
end $$;
revoke all on function public.clinicos_doctors_overview(uuid,date,date) from public, anon;
grant execute on function public.clinicos_doctors_overview(uuid,date,date) to authenticated;
