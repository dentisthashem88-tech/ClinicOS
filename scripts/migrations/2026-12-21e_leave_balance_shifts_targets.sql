-- Leave balances, weekly shift roster, monthly targets with bonus to payslip.

alter table public.clinicos_employees add column if not exists annual_leave_days int not null default 21 check (annual_leave_days between 0 and 60);
alter table public.clinicos_employees add column if not exists casual_leave_days int not null default 6 check (casual_leave_days between 0 and 30);

-- days of a leave inside a year, counting only the employee's work days (all days if none set)
create or replace function public.clinicos_leave_days(p_from date, p_to date, p_work int[], p_year int)
returns int language sql immutable set search_path to '' as $$
 select count(*)::int from generate_series(greatest(p_from, make_date(p_year,1,1)), least(p_to, make_date(p_year,12,31)), interval '1 day') g(d)
 where p_work is null or cardinality(p_work)=0 or extract(dow from g.d)::int = any(p_work)
$$;

create or replace function public.clinicos_leave_balances(p_clinic uuid, p_year int default null)
returns table(employee_id uuid, full_name text, annual_total int, annual_used int, casual_total int, casual_used int, sick_used int, unpaid_used int, pending int)
language plpgsql stable security definer set search_path to '' as $$
declare y int := coalesce(p_year, extract(year from (now() at time zone 'Africa/Cairo'))::int); mgr boolean;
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
end $$;

-- ===== shift roster =====
create table if not exists public.clinicos_shift_roster (
 id uuid primary key default gen_random_uuid(),
 clinic_id uuid not null references public.clinics(id) on delete cascade,
 employee_id uuid not null references public.clinicos_employees(id) on delete cascade,
 work_date date not null,
 off boolean not null default false,
 start_time time, end_time time,
 note text check (coalesce(length(note),0) <= 120),
 updated_by uuid references auth.users(id), updated_at timestamptz not null default now(),
 unique (employee_id, work_date),
 check (off or (start_time is not null and end_time is not null)));
alter table public.clinicos_shift_roster enable row level security;
drop policy if exists sr_read on public.clinicos_shift_roster;
create policy sr_read on public.clinicos_shift_roster for select to authenticated using (
 exists(select 1 from public.clinic_memberships m where m.clinic_id=clinicos_shift_roster.clinic_id and m.user_id=(select auth.uid()) and m.active));
drop policy if exists sr_write on public.clinicos_shift_roster;
create policy sr_write on public.clinicos_shift_roster for all to authenticated
 using (public.clinicos_has_perm(clinic_id,'attendance.manage'))
 with check (public.clinicos_has_perm(clinic_id,'attendance.manage') and public.clinicos_clinic_writable(clinic_id)
   and exists(select 1 from public.clinicos_employees e where e.id=employee_id and e.clinic_id=clinicos_shift_roster.clinic_id));
grant select, insert, update, delete on public.clinicos_shift_roster to authenticated;

-- the week's roster as names/times every member can see (no salaries)
create or replace function public.clinicos_week_roster(p_clinic uuid, p_from date)
returns table(employee_id uuid, full_name text, job_title text, staff_type text, phone text, work_date date, off boolean, start_time time, end_time time, source text, note text)
language plpgsql stable security definer set search_path to '' as $$
begin
 if not exists(select 1 from public.clinic_memberships m where m.clinic_id=p_clinic and m.user_id=auth.uid() and m.active) then raise exception 'not permitted' using errcode='42501'; end if;
 return query
 select e.id, e.full_name, e.job_title, e.staff_type, case when public.clinicos_has_perm(p_clinic,'attendance.manage') then e.phone end, g.d::date,
  case when lv.id is not null then true when r.id is not null then r.off else not (e.work_days is null or cardinality(e.work_days)=0 or extract(dow from g.d)::int = any(e.work_days)) end,
  case when lv.id is null then coalesce(r.start_time, e.shift_start) end, case when lv.id is null then coalesce(r.end_time, e.shift_end) end,
  case when lv.id is not null then 'leave' when r.id is not null then 'roster' else 'default' end,
  case when lv.id is not null then 'إجازة' else r.note end
 from public.clinicos_employees e cross join generate_series(p_from, p_from+6, interval '1 day') g(d)
 left join public.clinicos_shift_roster r on r.employee_id=e.id and r.work_date=g.d::date
 left join lateral (select l.id from public.clinicos_leave_requests l where l.employee_id=e.id and l.status='approved' and l.kind in ('annual','sick','casual','unpaid','other')
   and g.d::date between l.starts_on and l.ends_on limit 1) lv on true
 where e.clinic_id=p_clinic and e.active
 order by e.staff_type nulls last, e.full_name, g.d;
end $$;

-- ===== targets =====
create table if not exists public.clinicos_targets (
 id uuid primary key default gen_random_uuid(),
 clinic_id uuid not null references public.clinics(id) on delete cascade,
 employee_id uuid not null references public.clinicos_employees(id) on delete cascade,
 month date not null check (extract(day from month)=1),
 metric text not null check (metric in ('bookings','visits','revenue','new_patients','followups_booked')),
 target numeric(12,2) not null check (target > 0),
 bonus numeric(12,2) not null default 0 check (bonus >= 0),
 note text check (coalesce(length(note),0) <= 200),
 applied_at timestamptz, applied_by uuid,
 created_by uuid references auth.users(id), created_at timestamptz not null default now(),
 unique (employee_id, month, metric));
alter table public.clinicos_targets enable row level security;
drop policy if exists tg_read on public.clinicos_targets;
create policy tg_read on public.clinicos_targets for select to authenticated using (
 public.clinicos_has_perm(clinic_id,'hr.read') or exists(select 1 from public.clinicos_employees e where e.id=employee_id and e.user_id=(select auth.uid())));
drop policy if exists tg_ins on public.clinicos_targets;
create policy tg_ins on public.clinicos_targets for insert to authenticated with check (public.clinicos_has_perm(clinic_id,'hr.manage') and public.clinicos_clinic_writable(clinic_id)
 and exists(select 1 from public.clinicos_employees e where e.id=employee_id and e.clinic_id=clinicos_targets.clinic_id));
drop policy if exists tg_upd on public.clinicos_targets;
create policy tg_upd on public.clinicos_targets for update to authenticated using (public.clinicos_has_perm(clinic_id,'hr.manage') and applied_at is null) with check (public.clinicos_has_perm(clinic_id,'hr.manage'));
drop policy if exists tg_del on public.clinicos_targets;
create policy tg_del on public.clinicos_targets for delete to authenticated using (public.clinicos_has_perm(clinic_id,'hr.manage') and applied_at is null);
grant select, insert, update, delete on public.clinicos_targets to authenticated;

create or replace function public.clinicos_target_progress(p_clinic uuid, p_month date)
returns table(target_id uuid, employee_id uuid, full_name text, user_id uuid, metric text, target numeric, bonus numeric, actual numeric, applied_at timestamptz, note text)
language plpgsql stable security definer set search_path to '' as $$
declare m0 date := date_trunc('month', p_month)::date; t0 timestamptz; t1 timestamptz; mgr boolean;
begin
 mgr := public.clinicos_has_perm(p_clinic,'hr.read');
 if not mgr and not exists(select 1 from public.clinicos_employees e where e.clinic_id=p_clinic and e.user_id=auth.uid()) then raise exception 'not permitted' using errcode='42501'; end if;
 t0 := (m0::timestamp) at time zone 'Africa/Cairo'; t1 := ((m0 + interval '1 month')::timestamp) at time zone 'Africa/Cairo';
 return query
 select t.id, e.id, e.full_name, e.user_id, t.metric, t.target, t.bonus,
  case t.metric
   when 'bookings' then (select count(*) from public.clinicos_appointments a where a.clinic_id=p_clinic and a.created_by=e.user_id and a.created_at>=t0 and a.created_at<t1 and a.status not in ('cancelled','canceled'))::numeric
   when 'visits' then (select count(*) from public.clinicos_appointments a where a.clinic_id=p_clinic and a.doctor_id=e.user_id and a.starts_at>=t0 and a.starts_at<t1 and a.status in ('checked_in','in_progress','completed'))::numeric
   when 'revenue' then (select coalesce(sum(ii.quantity*ii.unit_price),0) from public.clinicos_invoice_items ii join public.clinicos_invoices i on i.id=ii.invoice_id
       where ii.clinic_id=p_clinic and ii.performed_by=e.user_id and i.status not in ('draft','void') and i.issued_at>=t0 and i.issued_at<t1)
   when 'new_patients' then (select count(*) from public.patients p where p.clinic_id=p_clinic and p.created_by=e.user_id and p.created_at>=t0 and p.created_at<t1)::numeric
   when 'followups_booked' then (select count(*) from public.clinicos_patient_followups f where f.clinic_id=p_clinic and f.created_by=e.user_id and f.outcome='booked' and f.created_at>=t0 and f.created_at<t1)::numeric
  end,
  t.applied_at, t.note
 from public.clinicos_targets t join public.clinicos_employees e on e.id=t.employee_id
 where t.clinic_id=p_clinic and t.month=m0 and (mgr or e.user_id=auth.uid())
 order by e.full_name, t.metric;
end $$;

-- add the bonus of a reached target to the employee's draft payslip of that month
create or replace function public.clinicos_apply_target_bonus(p_target uuid)
returns void language plpgsql security definer set search_path to '' as $$
declare t record; pr record; v_slip uuid; v_actual numeric;
 lbl text;
begin
 select * into t from public.clinicos_targets where id=p_target for update;
 if t.id is null or not (public.clinicos_is_owner(t.clinic_id) or public.clinicos_has_perm(t.clinic_id,'payroll.manage')) then raise exception 'not permitted' using errcode='42501'; end if;
 if t.applied_at is not null then raise exception 'bonus already applied' using errcode='22023'; end if;
 if t.bonus <= 0 then raise exception 'no bonus set' using errcode='22023'; end if;
 select actual into v_actual from public.clinicos_target_progress(t.clinic_id, t.month) where target_id=t.id;
 if coalesce(v_actual,0) < t.target then raise exception 'target not reached' using errcode='22023'; end if;
 select * into pr from public.clinicos_payroll_runs where clinic_id=t.clinic_id and period=to_char(t.month,'YYYY-MM');
 if pr.id is null then raise exception 'payroll run not created' using errcode='22023'; end if;
 select id into v_slip from public.clinicos_payslips where run_id=pr.id and employee_id=t.employee_id;
 if v_slip is null then raise exception 'payslip not found' using errcode='22023'; end if;
 lbl := case t.metric when 'bookings' then 'حجوزات' when 'visits' then 'كشوفات' when 'revenue' then 'إيراد' when 'new_patients' then 'مرضى جداد' else 'متابعات' end;
 perform public.clinicos_payslip_line(v_slip, 'bonus', t.bonus, 'مكافأة تحقيق هدف ' || lbl || ' (' || trim(to_char(v_actual,'FM999999990')) || ' من ' || trim(to_char(t.target,'FM999999990')) || ')');
 update public.clinicos_targets set applied_at=now(), applied_by=auth.uid() where id=t.id;
end $$;

revoke all on function public.clinicos_leave_balances(uuid,int) from public, anon;
revoke all on function public.clinicos_week_roster(uuid,date) from public, anon;
revoke all on function public.clinicos_target_progress(uuid,date) from public, anon;
revoke all on function public.clinicos_apply_target_bonus(uuid) from public, anon;
grant execute on function public.clinicos_leave_balances(uuid,int) to authenticated;
grant execute on function public.clinicos_week_roster(uuid,date) to authenticated;
grant execute on function public.clinicos_target_progress(uuid,date) to authenticated;
grant execute on function public.clinicos_apply_target_bonus(uuid) to authenticated;
