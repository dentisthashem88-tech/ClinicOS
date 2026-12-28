-- One place for how every employee and doctor is paid: salary, commission (percent / fixed / mixed, after lab or not),
-- and what each one is due for the month. Saving keeps the employee file and the commission rule in step.
create or replace function public.clinicos_pay_overview(p_clinic uuid, p_branch uuid, p_month date)
returns table(employee_id uuid, user_id uuid, name text, job_title text, staff_type text, pay_type text, base_salary numeric,
  model text, percentage numeric, fixed_amount numeric, deduct_lab boolean, mismatch text,
  cases bigint, commission numeric, commission_pending numeric, att_deductions numeric, overtime numeric, bonuses numeric, slip_deductions numeric, total numeric)
language plpgsql stable security definer set search_path='' as $$
declare f date := date_trunc('month', p_month)::date; t date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
begin
 if not (public.clinicos_is_owner(p_clinic) or public.clinicos_has_perm(p_clinic,'payroll.manage')) then raise exception 'not permitted' using errcode='42501'; end if;
 return query
 with people as (
  select e.id eid, e.user_id uid, e.full_name nm, e.job_title jt, e.staff_type st, e.pay_type pt, coalesce(e.base_salary,0) sal
   from public.clinicos_employees e where e.clinic_id=p_clinic and e.active
  union all
  select null, m.user_id, coalesce((select u.raw_user_meta_data->>'full_name' from auth.users u where u.id=m.user_id),(select u.email::text from auth.users u where u.id=m.user_id)),
   'طبيب', 'doctor', 'commission', 0
   from public.clinic_memberships m where m.clinic_id=p_clinic and m.active
    and (m.role in ('doctor','medical_manager') or exists(select 1 from public.clinicos_compensation c where c.clinic_id=p_clinic and c.user_id=m.user_id))
    and not exists(select 1 from public.clinicos_employees e where e.clinic_id=p_clinic and e.user_id=m.user_id and e.active)),
 x as (
  select pp.*, c.model cm, c.percentage cp, c.fixed_amount cf, coalesce(c.deduct_lab,false) cl,
   case when pp.uid is not null and (c.id is not null and (c.percentage>0 or c.fixed_amount>0)) then public.clinicos_doctor_profile(p_clinic, pp.uid, f, t) end prof
  from people pp left join lateral (select * from public.clinicos_compensation c where c.clinic_id=p_clinic and c.user_id=pp.uid
     order by (c.branch_id=p_branch) desc limit 1) c on true)
 select x.eid, x.uid, x.nm, x.jt, x.st,
  case when x.cm is not null and (x.cp>0 or x.cf>0) and x.sal>0 then 'both'
       when x.cm is not null and (x.cp>0 or x.cf>0) then 'commission' when x.sal>0 then 'salary' else coalesce(x.pt,'salary') end,
  x.sal, x.cm, x.cp, x.cf, x.cl,
  case when x.eid is not null and x.pt='salary' and x.cm is not null and (x.cp>0 or x.cf>0) then 'ملفه مكتوب «مرتب» وعليه كمان نسبة — اختار نظام واحد'
       when x.eid is not null and x.pt='commission' and x.sal>0 then 'ملفه مكتوب «نسبة» وعليه كمان مرتب'
       when x.eid is not null and x.pt in ('commission','both') and (x.cm is null or (x.cp=0 and x.cf=0)) then 'مكتوب إنه بالنسبة ومفيش نسبة متحددة له' end,
  coalesce((x.prof->'work'->>'cases')::bigint,0),
  coalesce((x.prof->'money'->>'share_collected')::numeric,0), coalesce((x.prof->'money'->>'share_pending')::numeric,0),
  coalesce((select sum(coalesce(a.applied_amount,a.approved_amount,0)) from public.clinicos_attendance_adjustments a where a.employee_id=x.eid and a.status='approved' and a.kind<>'overtime' and a.work_date between f and t),0),
  coalesce((select sum(coalesce(a.applied_amount,a.approved_amount,0)) from public.clinicos_attendance_adjustments a where a.employee_id=x.eid and a.status='approved' and a.kind='overtime' and a.work_date between f and t),0),
  coalesce((select sum(l.amount) from public.clinicos_payslip_lines l join public.clinicos_payslips s on s.id=l.payslip_id join public.clinicos_payroll_runs r on r.id=s.run_id
     where s.employee_id=x.eid and l.kind='bonus' and r.period=to_char(f,'YYYY-MM')),0),
  coalesce((select sum(l.amount) from public.clinicos_payslip_lines l join public.clinicos_payslips s on s.id=l.payslip_id join public.clinicos_payroll_runs r on r.id=s.run_id
     where s.employee_id=x.eid and l.kind='deduction' and r.period=to_char(f,'YYYY-MM')),0),
  0::numeric
 from x order by (x.st='doctor') desc, x.nm;
end $$;
revoke all on function public.clinicos_pay_overview(uuid,uuid,date) from public, anon;
grant execute on function public.clinicos_pay_overview(uuid,uuid,date) to authenticated;

-- Save one person's pay: system (salary / commission / both), salary, commission rule. Commission rules stay owner-only.
create or replace function public.clinicos_set_pay(p_clinic uuid, p_branch uuid, p_employee uuid, p_user uuid, p_pay_type text,
  p_salary numeric, p_model text, p_percentage numeric, p_fixed numeric, p_deduct_lab boolean)
returns void language plpgsql security definer set search_path='' as $$
declare e public.clinicos_employees%rowtype; owner boolean := public.clinicos_is_owner(p_clinic); wants_comm boolean; br uuid;
begin
 if not (owner or public.clinicos_has_perm(p_clinic,'payroll.manage')) or not public.clinicos_clinic_writable(p_clinic) then raise exception 'not permitted' using errcode='42501'; end if;
 if p_pay_type not in ('salary','commission','both') then raise exception 'invalid pay type' using errcode='22023'; end if;
 if coalesce(p_salary,0) < 0 or coalesce(p_percentage,0) < 0 or coalesce(p_percentage,0) > 100 or coalesce(p_fixed,0) < 0 then raise exception 'invalid pay values' using errcode='22023'; end if;
 if p_pay_type in ('salary','both') and coalesce(p_salary,0) <= 0 then raise exception 'salary required' using errcode='22023'; end if;
 wants_comm := p_pay_type in ('commission','both');
 if p_employee is not null then
  select * into e from public.clinicos_employees where id=p_employee and clinic_id=p_clinic for update;
  if e.id is null then raise exception 'not found' using errcode='22023'; end if;
  update public.clinicos_employees set pay_type=p_pay_type, base_salary=case when p_pay_type='commission' then 0 else p_salary end where id=e.id;
  p_user := coalesce(p_user, e.user_id);
 elsif p_pay_type <> 'commission' then raise exception 'salary needs an employee file' using errcode='22023';
 end if;
 if p_user is not null and (wants_comm or exists(select 1 from public.clinicos_compensation c where c.clinic_id=p_clinic and c.user_id=p_user)) then
  if not owner then raise exception 'owner permission required' using errcode='42501'; end if;
  if wants_comm then
   if p_model not in ('percent','fixed','mixed') or (p_model='percent' and coalesce(p_percentage,0)<=0) or (p_model='fixed' and coalesce(p_fixed,0)<=0)
      or (p_model='mixed' and (coalesce(p_percentage,0)<=0 or coalesce(p_fixed,0)<=0)) then raise exception 'Missing compensation' using errcode='22023'; end if;
   if not exists(select 1 from public.clinic_memberships m where m.clinic_id=p_clinic and m.user_id=p_user and m.active) then raise exception 'not found' using errcode='22023'; end if;
   -- apply the same rule in this branch and every branch where the person already has one
   for br in select distinct b from (select p_branch b union select c.branch_id from public.clinicos_compensation c where c.clinic_id=p_clinic and c.user_id=p_user) z loop
    delete from public.clinicos_compensation where clinic_id=p_clinic and branch_id=br and user_id=p_user;
    insert into public.clinicos_compensation(clinic_id,branch_id,user_id,model,percentage,fixed_amount,deduct_lab)
    values(p_clinic,br,p_user,p_model,case when p_model='fixed' then 0 else p_percentage end,case when p_model='percent' then 0 else p_fixed end,coalesce(p_deduct_lab,false));
   end loop;
  else
   delete from public.clinicos_compensation where clinic_id=p_clinic and user_id=p_user;
  end if;
 end if;
 perform public.clinicos_log_audit(p_clinic,p_branch,'pay.set','employee',coalesce(p_employee,p_user),
  jsonb_build_object('pay_type',p_pay_type,'salary',p_salary,'model',p_model,'percentage',p_percentage,'fixed',p_fixed,'deduct_lab',p_deduct_lab),null);
end $$;
revoke all on function public.clinicos_set_pay(uuid,uuid,uuid,uuid,text,numeric,text,numeric,numeric,boolean) from public, anon;
grant execute on function public.clinicos_set_pay(uuid,uuid,uuid,uuid,text,numeric,text,numeric,numeric,boolean) to authenticated;
