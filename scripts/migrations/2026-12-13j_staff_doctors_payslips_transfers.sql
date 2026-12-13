-- Doctors vs staff, pay type, doctor working days; attendance on behalf; payslip lines with reasons; monthly review & report;
-- doctor day-off (transfer / cancel appointments); permanent patient transfer between doctors with approval.

-- ================= 1) employees: type, pay, working days =================
alter table public.clinicos_employees
  add column staff_type text not null default 'staff' check (staff_type in ('staff','doctor')),
  add column pay_type text not null default 'salary' check (pay_type in ('salary','commission','both')),
  add column work_days int[] check (work_days is null or work_days <@ array[0,1,2,3,4,5,6]);
update public.clinicos_employees e set staff_type = 'doctor'
 where exists(select 1 from public.clinic_memberships m where m.clinic_id = e.clinic_id and m.user_id = e.user_id and m.role in ('doctor','medical_manager'));

-- leave kinds: an excused-but-unpaid day for doctors/staff
-- (kind 'unpaid' already exists; it is now deducted as an absence)

-- attendance compute: manual "absent" rows and unpaid leave are deducted; each person's own working days
create or replace function public.clinicos_hr_compute_core(p_clinic uuid, p_from date, p_to date) returns integer
language plpgsql security definer set search_path to '' as $$
declare s public.clinicos_clinic_settings%rowtype; e record; a record; d date; tz text; shift_min numeric; mv numeric; n int := 0;
  late int; early int; ot int; first_day date; t date; wd int[];
  excused_late boolean; excused_early boolean; paid_leave boolean;
begin
  if p_to < p_from or p_to - p_from > 62 then raise exception 'invalid period' using errcode = '22023'; end if;
  select * into s from public.clinicos_clinic_settings where clinic_id = p_clinic;
  tz := coalesce(s.timezone, 'Africa/Cairo');
  t := (now() at time zone tz)::date;
  for e in select * from public.clinicos_employees where clinic_id = p_clinic and active and coalesce(base_salary, 0) > 0 and pay_type <> 'commission'
             and shift_start is not null and shift_end is not null and shift_end > shift_start loop
    shift_min := extract(epoch from (e.shift_end - e.shift_start)) / 60;
    mv := e.base_salary / (s.hr_month_days * shift_min);
    wd := coalesce(e.work_days, s.work_days, array[0,1,2,3,4,6]);
    for a in select * from public.clinicos_attendance where employee_id = e.id and work_date between p_from and p_to loop
      select exists(select 1 from public.clinicos_leave_requests l where l.employee_id = e.id and l.status = 'approved'
                    and a.work_date between l.starts_on and l.ends_on and l.kind in ('annual','sick','casual','other')) into paid_leave;
      if a.status in ('leave','holiday') then continue; end if;
      if a.status = 'absent' then
        if s.hr_absence_deduct and not paid_leave then
          perform public.clinicos_hr_upsert_adj(p_clinic, e.id, a.id, a.work_date, 'absence', shift_min::int, round(shift_min * mv, 2)); n := n + 1;
        end if;
        continue;
      end if;
      if a.check_in is null then continue; end if;
      select exists(select 1 from public.clinicos_leave_requests l where l.employee_id = e.id and l.status = 'approved'
                    and a.work_date between l.starts_on and l.ends_on and l.kind in ('late_permission','annual','sick','casual','other')) into excused_late;
      select exists(select 1 from public.clinicos_leave_requests l where l.employee_id = e.id and l.status = 'approved'
                    and a.work_date between l.starts_on and l.ends_on and l.kind in ('early_permission','annual','sick','casual','other')) into excused_early;
      late := case when excused_late then 0 else greatest(0, (extract(epoch from ((a.check_in at time zone tz)::time - e.shift_start)) / 60)::int - coalesce(e.grace_minutes, 0)) end;
      early := 0; ot := 0;
      if a.check_out is not null then
        early := case when excused_early then 0 else greatest(0, (extract(epoch from (e.shift_end - (a.check_out at time zone tz)::time)) / 60)::int - coalesce(e.grace_minutes, 0)) end;
        ot := greatest(0, (extract(epoch from ((a.check_out at time zone tz)::time - e.shift_end)) / 60)::int);
        if ot < s.hr_overtime_min_minutes then ot := 0; end if;
      end if;
      perform public.clinicos_hr_upsert_adj(p_clinic, e.id, a.id, a.work_date, 'late', late, round(late * mv * s.hr_late_factor, 2));
      perform public.clinicos_hr_upsert_adj(p_clinic, e.id, a.id, a.work_date, 'early', early, round(early * mv * s.hr_early_factor, 2));
      perform public.clinicos_hr_upsert_adj(p_clinic, e.id, a.id, a.work_date, 'overtime', ot, round(ot * mv * s.hr_overtime_factor, 2));
      n := n + (late > 0)::int + (early > 0)::int + (ot > 0)::int;
    end loop;
    if s.hr_absence_deduct then
      select min(work_date) into first_day from public.clinicos_attendance where employee_id = e.id;
      if first_day is not null then
        for d in select g::date from generate_series(greatest(p_from, first_day, coalesce(e.hire_date, p_from)), least(p_to, t - 1), interval '1 day') g loop
          if not (extract(dow from d)::int = any(wd)) then continue; end if;
          if exists(select 1 from public.clinicos_attendance x where x.employee_id = e.id and x.work_date = d) then continue; end if;
          if exists(select 1 from public.clinicos_leave_requests l where l.employee_id = e.id and l.status = 'approved'
                    and d between l.starts_on and l.ends_on and l.kind in ('annual','sick','casual','other')) then continue; end if;
          perform public.clinicos_hr_upsert_adj(p_clinic, e.id, null, d, 'absence', shift_min::int, round(shift_min * mv, 2));
          n := n + 1;
        end loop;
      end if;
    end if;
  end loop;
  return n;
end $$;
revoke execute on function public.clinicos_hr_compute_core(uuid, date, date) from public, anon, authenticated;

-- owner / manager records attendance for someone right now (or marks an absence)
create or replace function public.clinicos_mark_attendance(p_employee uuid, p_action text, p_note text default null) returns void
language plpgsql security definer set search_path to '' as $$
declare e record; a public.clinicos_attendance%rowtype; tz text; local_now timestamp; late int := 0; early int := 0; ot int := 0; br uuid;
begin
  select * into e from public.clinicos_employees where id = p_employee;
  if e.id is null or not public.clinicos_has_perm(e.clinic_id, 'attendance.manage') then raise exception 'attendance management not permitted' using errcode = '42501'; end if;
  if p_action not in ('in','out','absent','clear') then raise exception 'invalid action' using errcode = '22023'; end if;
  select coalesce(timezone, 'Africa/Cairo') into tz from public.clinicos_clinic_settings where clinic_id = e.clinic_id;
  local_now := now() at time zone tz;
  br := coalesce(e.branch_id, (select id from public.branches where clinic_id = e.clinic_id and is_primary limit 1));
  if not public.clinicos_can_access_branch(e.clinic_id, br, true) then raise exception 'attendance management not permitted' using errcode = '42501'; end if;
  select * into a from public.clinicos_attendance where employee_id = e.id and work_date = local_now::date for update;
  if p_action = 'in' then
    if a.id is not null and a.check_in is not null then raise exception 'already checked in today' using errcode = '23505'; end if;
    if e.shift_start is not null then late := greatest(0, (extract(epoch from (local_now::time - e.shift_start)) / 60)::int - coalesce(e.grace_minutes, 0)); end if;
    if a.id is null then
      insert into public.clinicos_attendance(clinic_id, branch_id, employee_id, work_date, check_in, status, late_minutes, method, recorded_by, notes, proof)
      values (e.clinic_id, br, e.id, local_now::date, now(), case when late > 0 then 'late' else 'present' end, late, 'manual', auth.uid(), coalesce(nullif(btrim(p_note), ''), 'سجّلته الإدارة'), 'admin');
    else
      update public.clinicos_attendance set check_in = now(), status = case when late > 0 then 'late' else 'present' end, late_minutes = late, method = 'manual',
        recorded_by = auth.uid(), notes = coalesce(nullif(btrim(p_note), ''), 'سجّلته الإدارة'), proof = 'admin', corrected = true where id = a.id;
    end if;
  elsif p_action = 'out' then
    if a.id is null or a.check_in is null then raise exception 'no open check-in for today' using errcode = '22023'; end if;
    if a.check_out is not null then raise exception 'already checked out' using errcode = '22023'; end if;
    if now() - a.check_in < interval '2 minutes' then raise exception 'you just checked in' using errcode = '22023'; end if;
    if e.shift_end is not null then
      early := greatest(0, (extract(epoch from (e.shift_end - local_now::time)) / 60)::int - coalesce(e.grace_minutes, 0));
      ot := greatest(0, (extract(epoch from (local_now::time - e.shift_end)) / 60)::int);
    end if;
    update public.clinicos_attendance set check_out = now(), early_minutes = early, overtime_minutes = ot,
      notes = concat_ws(' — ', notes, nullif(btrim(p_note), '')) where id = a.id;
  elsif p_action = 'absent' then
    if a.id is null then
      insert into public.clinicos_attendance(clinic_id, branch_id, employee_id, work_date, status, method, recorded_by, notes)
      values (e.clinic_id, br, e.id, local_now::date, 'absent', 'manual', auth.uid(), coalesce(nullif(btrim(p_note), ''), 'غياب'));
    else
      update public.clinicos_attendance set status = 'absent', check_in = null, check_out = null, method = 'manual', recorded_by = auth.uid(), corrected = true,
        notes = coalesce(nullif(btrim(p_note), ''), 'غياب') where id = a.id;
    end if;
  else  -- clear today's record (mistake)
    delete from public.clinicos_attendance_adjustments where attendance_id = a.id and status = 'pending';
    delete from public.clinicos_attendance where id = a.id;
  end if;
  perform public.clinicos_log_audit(e.clinic_id, br, 'attendance.admin_' || p_action, 'employee', e.id, jsonb_build_object('note', p_note));
end $$;
revoke execute on function public.clinicos_mark_attendance(uuid, text, text) from public, anon;
grant execute on function public.clinicos_mark_attendance(uuid, text, text) to authenticated;

-- ================= 2) payslip lines with reasons, notes, monthly review & report =================
alter table public.clinicos_payslips add column note text check (length(note) <= 1000);

create table public.clinicos_payslip_lines (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  payslip_id uuid not null references public.clinicos_payslips(id) on delete cascade,
  kind text not null check (kind in ('bonus','deduction')),
  amount numeric(12,2) not null check (amount > 0),
  reason text not null check (length(btrim(reason)) between 2 and 300),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);
create index on public.clinicos_payslip_lines(payslip_id);
create index on public.clinicos_payslip_lines(clinic_id);
create index on public.clinicos_payslip_lines(created_by);
alter table public.clinicos_payslip_lines enable row level security;
create policy lines_read on public.clinicos_payslip_lines for select to authenticated using (
  public.clinicos_has_perm(clinic_id, 'payroll.manage')
  or exists(select 1 from public.clinicos_payslips s join public.clinicos_employees e on e.id = s.employee_id where s.id = payslip_id and e.user_id = (select auth.uid())));
revoke insert, update, delete on public.clinicos_payslip_lines from anon, authenticated;
revoke select on public.clinicos_payslip_lines from anon;

create or replace function public.clinicos_payslip_line(p_slip uuid, p_kind text, p_amount numeric, p_reason text, p_remove uuid default null) returns void
language plpgsql security definer set search_path to '' as $$
declare s record; l record;
begin
  select ps.*, r.status run_status into s from public.clinicos_payslips ps join public.clinicos_payroll_runs r on r.id = ps.run_id where ps.id = p_slip for update of ps;
  if s.id is null or not (public.clinicos_is_owner(s.clinic_id) or public.clinicos_has_perm(s.clinic_id, 'payroll.manage')) then raise exception 'not permitted' using errcode = '42501'; end if;
  if s.run_status <> 'draft' then raise exception 'draft payroll required' using errcode = '22023'; end if;
  if p_remove is not null then
    select * into l from public.clinicos_payslip_lines where id = p_remove and payslip_id = s.id;
    if l.id is null then return; end if;
    if l.kind = 'bonus' and s.base_amount + s.bonus - l.amount < s.deductions then raise exception 'deductions exceed salary for an employee — reduce them first' using errcode = '22023'; end if;
    update public.clinicos_payslips set bonus = bonus - case when l.kind = 'bonus' then l.amount else 0 end,
                                        deductions = deductions - case when l.kind = 'deduction' then l.amount else 0 end where id = s.id;
    delete from public.clinicos_payslip_lines where id = l.id;
    return;
  end if;
  if p_kind not in ('bonus','deduction') or p_amount is null or p_amount <= 0 or coalesce(length(btrim(p_reason)), 0) < 2 then raise exception 'amount and reason required' using errcode = '22023'; end if;
  if p_kind = 'deduction' and s.base_amount + s.bonus < s.deductions + p_amount then raise exception 'deductions exceed salary for an employee — reduce them first' using errcode = '22023'; end if;
  insert into public.clinicos_payslip_lines(clinic_id, payslip_id, kind, amount, reason, created_by) values (s.clinic_id, s.id, p_kind, round(p_amount, 2), btrim(p_reason), auth.uid());
  update public.clinicos_payslips set bonus = bonus + case when p_kind = 'bonus' then round(p_amount, 2) else 0 end,
                                      deductions = deductions + case when p_kind = 'deduction' then round(p_amount, 2) else 0 end where id = s.id;
  perform public.clinicos_log_audit(s.clinic_id, null, 'payroll.line_' || p_kind, 'payslip', s.id, jsonb_build_object('amount', p_amount), p_reason);
end $$;
revoke execute on function public.clinicos_payslip_line(uuid, text, numeric, text, uuid) from public, anon;
grant execute on function public.clinicos_payslip_line(uuid, text, numeric, text, uuid) to authenticated;

create or replace function public.clinicos_payslip_note(p_slip uuid, p_note text) returns void
language plpgsql security definer set search_path to '' as $$
declare s record;
begin
  select ps.*, r.status run_status into s from public.clinicos_payslips ps join public.clinicos_payroll_runs r on r.id = ps.run_id where ps.id = p_slip;
  if s.id is null or not (public.clinicos_is_owner(s.clinic_id) or public.clinicos_has_perm(s.clinic_id, 'payroll.manage')) then raise exception 'not permitted' using errcode = '42501'; end if;
  update public.clinicos_payslips set note = nullif(btrim(p_note), '') where id = s.id;   -- payslip freeze trigger keeps approved runs locked
end $$;
revoke execute on function public.clinicos_payslip_note(uuid, text) from public, anon;
grant execute on function public.clinicos_payslip_note(uuid, text) to authenticated;

create table public.clinicos_performance_reviews (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  employee_id uuid not null references public.clinicos_employees(id) on delete cascade,
  period text not null check (period ~ '^\d{4}-\d{2}$'),
  rating smallint check (rating between 1 and 5),
  strengths text check (length(strengths) <= 1500),
  improvements text check (length(improvements) <= 1500),
  notes text check (length(notes) <= 1500),
  reviewer uuid not null references auth.users(id),
  published_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (employee_id, period)
);
create index on public.clinicos_performance_reviews(clinic_id, period);
create index on public.clinicos_performance_reviews(reviewer);
alter table public.clinicos_performance_reviews enable row level security;
create policy reviews_read on public.clinicos_performance_reviews for select to authenticated using (
  public.clinicos_is_owner(clinic_id) or public.clinicos_has_perm(clinic_id, 'hr.manage') or public.clinicos_has_perm(clinic_id, 'attendance.manage')
  or (published_at is not null and exists(select 1 from public.clinicos_employees e where e.id = employee_id and e.user_id = (select auth.uid()))));
revoke insert, update, delete on public.clinicos_performance_reviews from anon, authenticated;
revoke select on public.clinicos_performance_reviews from anon;

create or replace function public.clinicos_save_review(p_employee uuid, p_period text, p_rating int, p_strengths text, p_improvements text, p_notes text, p_publish boolean) returns uuid
language plpgsql security definer set search_path to '' as $$
declare e record; v uuid; was timestamptz;
begin
  select * into e from public.clinicos_employees where id = p_employee;
  if e.id is null or not (public.clinicos_is_owner(e.clinic_id) or public.clinicos_has_perm(e.clinic_id, 'hr.manage') or public.clinicos_has_perm(e.clinic_id, 'attendance.manage'))
  then raise exception 'not permitted' using errcode = '42501'; end if;
  if e.user_id = auth.uid() then raise exception 'cannot review yourself' using errcode = '42501'; end if;
  select published_at into was from public.clinicos_performance_reviews where employee_id = e.id and period = p_period;
  insert into public.clinicos_performance_reviews(clinic_id, employee_id, period, rating, strengths, improvements, notes, reviewer, published_at)
  values (e.clinic_id, e.id, p_period, p_rating, nullif(btrim(p_strengths), ''), nullif(btrim(p_improvements), ''), nullif(btrim(p_notes), ''), auth.uid(), case when p_publish then now() end)
  on conflict (employee_id, period) do update set rating = excluded.rating, strengths = excluded.strengths, improvements = excluded.improvements, notes = excluded.notes,
    reviewer = excluded.reviewer, published_at = coalesce(public.clinicos_performance_reviews.published_at, excluded.published_at), updated_at = now()
  returning id into v;
  if p_publish and was is null and e.user_id is not null then
    perform public.clinicos_notify(e.clinic_id, e.user_id, 'review', '⭐ تقييم أدائك لشهر ' || p_period, 'افتح «حضوري وإجازاتي» ← تقرير الشهر', '#/hr', v::text);
  end if;
  return v;
end $$;
revoke execute on function public.clinicos_save_review(uuid, text, int, text, text, text, boolean) from public, anon;
grant execute on function public.clinicos_save_review(uuid, text, int, text, text, text, boolean) to authenticated;

-- the employee's own month (attendance, approved items, payslip with lines once approved, published review)
create or replace function public.clinicos_my_month_report(p_clinic uuid, p_month text) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare e record; m0 date; m1 date; slip record; r jsonb;
begin
  select * into e from public.clinicos_employees where clinic_id = p_clinic and user_id = auth.uid() and active order by staff_type limit 1;
  if e.id is null then return null; end if;
  m0 := to_date(p_month || '-01', 'YYYY-MM-DD'); m1 := (m0 + interval '1 month')::date - 1;
  select s.*, r.status run_status into slip from public.clinicos_payslips s join public.clinicos_payroll_runs r on r.id = s.run_id
   where s.employee_id = e.id and left(r.period, 7) = p_month and r.status <> 'draft' order by r.approved_at desc nulls last limit 1;
  r := jsonb_build_object(
    'employee', jsonb_build_object('name', e.full_name, 'job', e.job_title, 'pay_type', e.pay_type),
    'attendance', (select jsonb_build_object('days', count(*) filter (where check_in is not null), 'late_days', count(*) filter (where late_minutes > 0),
        'late_minutes', coalesce(sum(late_minutes), 0), 'early_minutes', coalesce(sum(early_minutes), 0), 'overtime_minutes', coalesce(sum(overtime_minutes), 0),
        'absent_days', count(*) filter (where status = 'absent'))
      from public.clinicos_attendance where employee_id = e.id and work_date between m0 and m1),
    'adjustments', coalesce((select jsonb_agg(jsonb_build_object('date', work_date, 'kind', kind, 'minutes', minutes, 'amount', coalesce(approved_amount, computed_amount), 'status', status, 'note', note) order by work_date)
      from public.clinicos_attendance_adjustments where employee_id = e.id and work_date between m0 and m1 and status <> 'waived'), '[]'::jsonb),
    'payslip', case when slip.id is null then null else jsonb_build_object('base', slip.base_amount, 'bonus', slip.bonus, 'deductions', slip.deductions,
      'net', slip.base_amount + slip.bonus - slip.deductions, 'status', slip.run_status, 'note', slip.note,
      'lines', coalesce((select jsonb_agg(jsonb_build_object('kind', kind, 'amount', amount, 'reason', reason) order by created_at) from public.clinicos_payslip_lines where payslip_id = slip.id), '[]'::jsonb)) end,
    'review', (select jsonb_build_object('rating', rating, 'strengths', strengths, 'improvements', improvements, 'notes', notes)
      from public.clinicos_performance_reviews where employee_id = e.id and period = p_month and published_at is not null));
  return r;
end $$;
revoke execute on function public.clinicos_my_month_report(uuid, text) from public, anon;
grant execute on function public.clinicos_my_month_report(uuid, text) to authenticated;

-- tell each employee when their payroll is approved
create or replace function public.clinicos_trg_payroll_approved() returns trigger
language plpgsql security definer set search_path to '' as $$
declare s record;
begin
  if new.status = 'approved' and old.status is distinct from 'approved' then
    for s in select ps.*, e.user_id, e.clinic_id ec from public.clinicos_payslips ps join public.clinicos_employees e on e.id = ps.employee_id where ps.run_id = new.id and e.user_id is not null loop
      perform public.clinicos_notify(new.clinic_id, s.user_id, 'payslip', '📄 كشف مرتب ' || new.period,
        'الصافي ' || to_char(s.base_amount + s.bonus - s.deductions, 'FM999G999G990D00') || ' — افتح «حضوري وإجازاتي» ← تقرير الشهر', '#/hr', new.id::text);
    end loop;
  end if;
  return new;
end $$;
create trigger clinicos_payroll_approved after update of status on public.clinicos_payroll_runs for each row execute function public.clinicos_trg_payroll_approved();

-- ================= 3) doctor day off: deduct (if salaried) and transfer / cancel that day's appointments =================
create or replace function public.clinicos_doctor_day_appointments(p_clinic uuid, p_doctor uuid, p_date date)
returns table(id uuid, starts_at timestamptz, patient text, phone text, status text)
language sql stable security definer set search_path to '' as $$
  select a.id, a.starts_at, p.full_name, p.phone, a.status from public.clinicos_appointments a join public.patients p on p.id = a.patient_id
  where a.clinic_id = p_clinic and a.doctor_id = p_doctor and a.status not in ('cancelled','canceled','completed','no_show')
    and (a.starts_at at time zone 'Africa/Cairo')::date = p_date and public.clinicos_has_perm(p_clinic, 'attendance.manage')
  order by a.starts_at
$$;
revoke execute on function public.clinicos_doctor_day_appointments(uuid, uuid, date) from public, anon;
grant execute on function public.clinicos_doctor_day_appointments(uuid, uuid, date) to authenticated;

create or replace function public.clinicos_doctor_day_off(p_clinic uuid, p_doctor uuid, p_date date, p_reason text, p_action text, p_to_doctor uuid default null) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare e record; a record; moved int := 0; cancelled int := 0; dname text;
begin
  if not public.clinicos_has_perm(p_clinic, 'attendance.manage') then raise exception 'attendance management not permitted' using errcode = '42501'; end if;
  if p_action not in ('transfer','cancel','keep') then raise exception 'invalid action' using errcode = '22023'; end if;
  if coalesce(length(btrim(p_reason)), 0) < 3 then raise exception 'reason required' using errcode = '22023'; end if;
  select * into e from public.clinicos_employees where clinic_id = p_clinic and user_id = p_doctor and active limit 1;
  -- excused but unpaid day (deducted only if the doctor has a salary)
  if e.id is not null and not exists(select 1 from public.clinicos_leave_requests where employee_id = e.id and status = 'approved' and p_date between starts_on and ends_on) then
    insert into public.clinicos_leave_requests(clinic_id, employee_id, kind, starts_on, ends_on, reason, status, requested_by, decided_by, decided_at, decision_note)
    values (p_clinic, e.id, 'unpaid', p_date, p_date, 'اعتذار: ' || btrim(p_reason), 'approved', auth.uid(), auth.uid(), now(), 'سجّلته الإدارة');
  end if;
  if p_action = 'transfer' then
    if p_to_doctor is null or p_to_doctor = p_doctor or not exists(select 1 from public.clinic_memberships m where m.clinic_id = p_clinic and m.user_id = p_to_doctor and m.active)
    then raise exception 'choose another doctor' using errcode = '22023'; end if;
  end if;
  for a in select * from public.clinicos_appointments x where x.clinic_id = p_clinic and x.doctor_id = p_doctor and x.status not in ('cancelled','canceled','completed','no_show')
           and (x.starts_at at time zone 'Africa/Cairo')::date = p_date for update loop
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
end $$;
revoke execute on function public.clinicos_doctor_day_off(uuid, uuid, date, text, text, uuid) from public, anon;
grant execute on function public.clinicos_doctor_day_off(uuid, uuid, date, text, text, uuid) to authenticated;

-- ================= 4) permanent patient transfer between doctors (request → summary → approval) =================
create table public.clinicos_doctor_transfers (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  patient_id uuid not null references public.patients(id) on delete cascade,
  from_doctor uuid not null references auth.users(id),
  to_doctor uuid not null references auth.users(id),
  reason text not null check (length(btrim(reason)) between 3 and 500),
  summary jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending','approved','rejected','cancelled')),
  requested_by uuid not null references auth.users(id),
  decided_by uuid references auth.users(id), decided_at timestamptz, decision_note text check (length(decision_note) <= 500),
  result jsonb,
  created_at timestamptz not null default now(),
  check (from_doctor <> to_doctor)
);
create index on public.clinicos_doctor_transfers(clinic_id, status);
create index on public.clinicos_doctor_transfers(patient_id);
create index on public.clinicos_doctor_transfers(from_doctor);
create index on public.clinicos_doctor_transfers(to_doctor);
create index on public.clinicos_doctor_transfers(requested_by);
create index on public.clinicos_doctor_transfers(decided_by);
create unique index clinicos_doctor_transfers_one_pending on public.clinicos_doctor_transfers(patient_id, from_doctor) where status = 'pending';
alter table public.clinicos_doctor_transfers enable row level security;
create policy transfers_read on public.clinicos_doctor_transfers for select to authenticated using (
  public.clinicos_is_owner(clinic_id) or public.clinicos_has_perm(clinic_id, 'staff.manage')
  or exists(select 1 from public.clinic_memberships m where m.clinic_id = clinicos_doctor_transfers.clinic_id and m.user_id = (select auth.uid()) and m.active and m.role in ('deputy_owner','medical_manager','manager'))
  or (select auth.uid()) in (from_doctor, to_doctor, requested_by));
revoke insert, update, delete on public.clinicos_doctor_transfers from anon, authenticated;
revoke select on public.clinicos_doctor_transfers from anon;

create or replace function public.clinicos_can_approve_transfer(p_clinic uuid) returns boolean
language sql stable security definer set search_path to '' as $$
  select public.clinicos_is_owner(p_clinic) or exists(select 1 from public.clinic_memberships m where m.clinic_id = p_clinic and m.user_id = auth.uid() and m.active and m.role in ('deputy_owner','medical_manager','manager'))
$$;
revoke execute on function public.clinicos_can_approve_transfer(uuid) from public, anon;
grant execute on function public.clinicos_can_approve_transfer(uuid) to authenticated;

create or replace function public.clinicos_patient_doctor_summary(p_patient uuid, p_doctor uuid) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare p record;
begin
  select * into p from public.patients where id = p_patient;
  if p.id is null or not public.clinicos_can_access_branch(p.clinic_id, p.branch_id, false) or not public.clinicos_patient_visible(p.clinic_id, p.id)
  then raise exception 'not permitted' using errcode = '42501'; end if;
  return jsonb_build_object(
    'done', coalesce((select jsonb_agg(jsonb_build_object('what', it.description, 'date', it.completed_at, 'value', round(it.quantity * it.unit_price - it.discount, 2)) order by it.completed_at)
      from public.clinicos_treatment_plan_items it join public.clinicos_treatment_plans t on t.id = it.plan_id
      where it.patient_id = p.id and it.status = 'done' and coalesce(t.doctor_id, it.completed_by) = p_doctor), '[]'::jsonb),
    'services_billed', coalesce((select sum(x.quantity * x.unit_price) from public.clinicos_invoice_items x join public.clinicos_invoices i on i.id = x.invoice_id
      where i.patient_id = p.id and x.performed_by = p_doctor and i.status <> 'void'), 0),
    'paid', coalesce((select sum(n.amount) from public.clinicos_net_invoice_payments n join public.clinicos_invoices i on i.id = n.invoice_id where i.patient_id = p.id), 0),
    'invoiced', coalesce((select sum(x.quantity * x.unit_price) from public.clinicos_invoice_items x join public.clinicos_invoices i on i.id = x.invoice_id where i.patient_id = p.id and i.status <> 'void'), 0),
    'open_plan_items', (select count(*) from public.clinicos_treatment_plan_items it join public.clinicos_treatment_plans t on t.id = it.plan_id
      where it.patient_id = p.id and t.doctor_id = p_doctor and it.status not in ('done','cancelled')),
    'open_plan_value', coalesce((select sum(it.quantity * it.unit_price - it.discount) from public.clinicos_treatment_plan_items it join public.clinicos_treatment_plans t on t.id = it.plan_id
      where it.patient_id = p.id and t.doctor_id = p_doctor and it.status not in ('done','cancelled')), 0),
    'future_appointments', (select count(*) from public.clinicos_appointments where patient_id = p.id and doctor_id = p_doctor and starts_at > now() and status not in ('cancelled','canceled','completed','no_show')),
    'last_note', (select left(note, 300) from public.clinicos_clinical_notes where patient_id = p.id and author_id = p_doctor order by created_at desc limit 1));
end $$;
revoke execute on function public.clinicos_patient_doctor_summary(uuid, uuid) from public, anon;
grant execute on function public.clinicos_patient_doctor_summary(uuid, uuid) to authenticated;

create or replace function public.clinicos_request_doctor_transfer(p_patient uuid, p_from uuid, p_to uuid, p_reason text) returns uuid
language plpgsql security definer set search_path to '' as $$
declare p record; v uuid; summ jsonb; pname text;
begin
  select * into p from public.patients where id = p_patient;
  if p.id is null or not public.clinicos_can_access_branch(p.clinic_id, p.branch_id, true) or not public.clinicos_patient_visible(p.clinic_id, p.id)
     or not (public.clinicos_has_perm(p.clinic_id, 'appointments.write') or public.clinicos_has_perm(p.clinic_id, 'clinical.write'))
  then raise exception 'not permitted' using errcode = '42501'; end if;
  if p_from = p_to or not public.clinicos_is_practitioner(p.clinic_id, p_to, p.branch_id) then raise exception 'choose another doctor' using errcode = '22023'; end if;
  summ := public.clinicos_patient_doctor_summary(p.id, p_from);
  insert into public.clinicos_doctor_transfers(clinic_id, patient_id, from_doctor, to_doctor, reason, summary, requested_by)
  values (p.clinic_id, p.id, p_from, p_to, btrim(p_reason), summ, auth.uid()) returning id into v;
  pname := p.full_name;
  -- approvers
  perform public.clinicos_notify(p.clinic_id, m.user_id, 'transfer', '🔁 طلب تحويل مريض لطبيب آخر', pname || ' — ' || btrim(p_reason), '#/patient/' || p.id || '?tab=transfer', v::text)
    from public.clinic_memberships m where m.clinic_id = p.clinic_id and m.active and m.user_id <> auth.uid() and m.role in ('owner','deputy_owner','medical_manager','manager');
  perform public.clinicos_log_audit(p.clinic_id, p.branch_id, 'patient.doctor_transfer_requested', 'patient', p.id, jsonb_build_object('from', p_from, 'to', p_to), p_reason);
  return v;
end $$;
revoke execute on function public.clinicos_request_doctor_transfer(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.clinicos_request_doctor_transfer(uuid, uuid, uuid, text) to authenticated;

create or replace function public.clinicos_decide_doctor_transfer(p_request uuid, p_approve boolean, p_note text default null) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare r record; appts int := 0; plans int := 0; lines int := 0; res jsonb; pname text;
begin
  select * into r from public.clinicos_doctor_transfers where id = p_request for update;
  if r.id is null or not public.clinicos_can_approve_transfer(r.clinic_id) then raise exception 'not permitted' using errcode = '42501'; end if;
  if r.status <> 'pending' then raise exception 'request already decided' using errcode = '22023'; end if;
  if not p_approve then
    update public.clinicos_doctor_transfers set status = 'rejected', decided_by = auth.uid(), decided_at = now(), decision_note = nullif(btrim(p_note), '') where id = r.id;
    perform public.clinicos_notify(r.clinic_id, r.requested_by, 'transfer_done', '❌ اترفض طلب تحويل المريض', coalesce(p_note, ''), '#/patient/' || r.patient_id, r.id::text || '@rej');
    return jsonb_build_object('status', 'rejected');
  end if;
  -- future appointments
  update public.clinicos_appointments set doctor_id = r.to_doctor where patient_id = r.patient_id and doctor_id = r.from_doctor and starts_at > now()
    and status not in ('cancelled','canceled','completed','no_show');
  get diagnostics appts = row_count;
  -- open treatment plans
  update public.clinicos_treatment_plans set doctor_id = r.to_doctor where patient_id = r.patient_id and doctor_id = r.from_doctor and status not in ('completed','cancelled');
  get diagnostics plans = row_count;
  -- remaining (not yet fully paid) billed work → new doctor; already-earned commissions stay with the old doctor
  update public.clinicos_invoice_items x set performed_by = r.to_doctor from public.clinicos_invoices i
   where i.id = x.invoice_id and i.patient_id = r.patient_id and x.performed_by = r.from_doctor and i.status in ('draft','issued','part_paid')
     and not exists(select 1 from public.clinicos_doctor_earnings e where e.invoice_item_id = x.id);
  get diagnostics lines = row_count;
  res := jsonb_build_object('appointments', appts, 'plans', plans, 'open_lines', lines);
  update public.clinicos_doctor_transfers set status = 'approved', decided_by = auth.uid(), decided_at = now(), decision_note = nullif(btrim(p_note), ''), result = res where id = r.id;
  select full_name into pname from public.patients where id = r.patient_id;
  perform public.clinicos_notify(r.clinic_id, r.to_doctor, 'transfer_done', '👨‍⚕️ مريض اتحوّل لك', pname || ' — ' || r.reason, '#/patient/' || r.patient_id, r.id::text || '@to');
  perform public.clinicos_notify(r.clinic_id, r.from_doctor, 'transfer_done', '🔁 مريض اتحوّل لطبيب تاني', pname, '#/patient/' || r.patient_id, r.id::text || '@from');
  if r.requested_by not in (r.to_doctor, r.from_doctor) then
    perform public.clinicos_notify(r.clinic_id, r.requested_by, 'transfer_done', '✅ اتوافق على تحويل المريض', pname, '#/patient/' || r.patient_id, r.id::text || '@req');
  end if;
  perform public.clinicos_log_audit(r.clinic_id, null, 'patient.doctor_transfer_approved', 'patient', r.patient_id, res, p_note);
  return res;
end $$;
revoke execute on function public.clinicos_decide_doctor_transfer(uuid, boolean, text) from public, anon;
grant execute on function public.clinicos_decide_doctor_transfer(uuid, boolean, text) to authenticated;
