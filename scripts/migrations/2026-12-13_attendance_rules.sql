-- Attendance rules: geofenced / QR check-in, late-early-overtime-absence adjustments, owner approval, payroll link.

-- ---------- helpers ----------
create or replace function public.clinicos_is_owner(p_clinic uuid) returns boolean
language sql stable security definer set search_path to '' as $$
  select exists(select 1 from public.clinic_memberships m where m.clinic_id = p_clinic and m.user_id = auth.uid() and m.active and m.role = 'owner')
$$;
revoke execute on function public.clinicos_is_owner(uuid) from public, anon;
grant execute on function public.clinicos_is_owner(uuid) to authenticated;

create or replace function public.clinicos_distance_m(lat1 double precision, lng1 double precision, lat2 double precision, lng2 double precision)
returns double precision language sql immutable set search_path to '' as $$
  select 2 * 6371000 * asin(sqrt(power(sin(radians(lat2 - lat1) / 2), 2)
       + cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2)))
$$;

-- ---------- per-branch check-in settings (kept apart from branches so the QR token is not readable by staff) ----------
create table public.clinicos_branch_checkin (
  branch_id uuid primary key references public.branches(id) on delete cascade,
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  geo_lat double precision check (geo_lat between -90 and 90),
  geo_lng double precision check (geo_lng between -180 and 180),
  geo_radius_m integer not null default 150 check (geo_radius_m between 20 and 2000),
  token text not null default encode(extensions.gen_random_bytes(12), 'hex'),
  require_location boolean not null default false,
  require_qr boolean not null default false,
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now()
);
create index on public.clinicos_branch_checkin(clinic_id);
create index on public.clinicos_branch_checkin(updated_by);
alter table public.clinicos_branch_checkin enable row level security;
create policy manage_read on public.clinicos_branch_checkin for select to authenticated
  using (public.clinicos_has_perm(clinic_id, 'settings.manage') or public.clinicos_has_perm(clinic_id, 'attendance.manage'));
revoke insert, update, delete on public.clinicos_branch_checkin from anon, authenticated;
revoke select on public.clinicos_branch_checkin from anon;

create or replace function public.clinicos_set_branch_checkin(p_branch uuid, p_data jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare c uuid; r public.clinicos_branch_checkin%rowtype;
begin
  select clinic_id into c from public.branches where id = p_branch;
  if c is null or not public.clinicos_has_perm(c, 'settings.manage') then raise exception 'settings not permitted' using errcode = '42501'; end if;
  insert into public.clinicos_branch_checkin(branch_id, clinic_id) values (p_branch, c) on conflict (branch_id) do nothing;
  update public.clinicos_branch_checkin set
    geo_lat = case when p_data ? 'geo_lat' then (p_data->>'geo_lat')::double precision else geo_lat end,
    geo_lng = case when p_data ? 'geo_lng' then (p_data->>'geo_lng')::double precision else geo_lng end,
    geo_radius_m = coalesce((p_data->>'geo_radius_m')::int, geo_radius_m),
    require_location = coalesce((p_data->>'require_location')::boolean, require_location),
    require_qr = coalesce((p_data->>'require_qr')::boolean, require_qr),
    token = case when coalesce((p_data->>'rotate_token')::boolean, false) then encode(extensions.gen_random_bytes(12), 'hex') else token end,
    updated_by = auth.uid(), updated_at = now()
  where branch_id = p_branch returning * into r;
  if r.require_location and (r.geo_lat is null or r.geo_lng is null) then raise exception 'set the branch location first' using errcode = '22023'; end if;
  perform public.clinicos_log_audit(c, p_branch, 'settings.branch_checkin', 'branch', p_branch, p_data - 'geo_lat' - 'geo_lng');
  return to_jsonb(r);
end $$;
revoke execute on function public.clinicos_set_branch_checkin(uuid, jsonb) from public, anon;
grant execute on function public.clinicos_set_branch_checkin(uuid, jsonb) to authenticated;

-- what the employee's phone needs to know before checking in (never the token)
create or replace function public.clinicos_branch_checkin_rules(p_branch uuid) returns jsonb
language sql stable security definer set search_path to '' as $$
  select jsonb_build_object('require_location', coalesce(k.require_location, false) and k.geo_lat is not null,
                            'require_qr', coalesce(k.require_qr, false), 'radius_m', coalesce(k.geo_radius_m, 150))
  from public.branches b left join public.clinicos_branch_checkin k on k.branch_id = b.id
  where b.id = p_branch and public.clinicos_can_access_branch(b.clinic_id, b.id, false)
$$;
revoke execute on function public.clinicos_branch_checkin_rules(uuid) from public, anon;
grant execute on function public.clinicos_branch_checkin_rules(uuid) to authenticated;

-- ---------- HR policy ----------
alter table public.clinicos_clinic_settings
  add column hr_late_factor numeric(4,2) not null default 1 check (hr_late_factor between 0 and 5),
  add column hr_early_factor numeric(4,2) not null default 1 check (hr_early_factor between 0 and 5),
  add column hr_overtime_factor numeric(4,2) not null default 1.5 check (hr_overtime_factor between 0 and 5),
  add column hr_overtime_min_minutes integer not null default 15 check (hr_overtime_min_minutes between 0 and 240),
  add column hr_month_days integer not null default 26 check (hr_month_days between 15 and 31),
  add column hr_absence_deduct boolean not null default true;

create or replace function public.clinicos_save_hr_policy(p_clinic uuid, p_data jsonb) returns void
language plpgsql security definer set search_path to '' as $$
begin
  if not public.clinicos_is_owner(p_clinic) then raise exception 'owner only' using errcode = '42501'; end if;
  update public.clinicos_clinic_settings set
    hr_late_factor = coalesce((p_data->>'hr_late_factor')::numeric, hr_late_factor),
    hr_early_factor = coalesce((p_data->>'hr_early_factor')::numeric, hr_early_factor),
    hr_overtime_factor = coalesce((p_data->>'hr_overtime_factor')::numeric, hr_overtime_factor),
    hr_overtime_min_minutes = coalesce((p_data->>'hr_overtime_min_minutes')::int, hr_overtime_min_minutes),
    hr_month_days = coalesce((p_data->>'hr_month_days')::int, hr_month_days),
    hr_absence_deduct = coalesce((p_data->>'hr_absence_deduct')::boolean, hr_absence_deduct),
    updated_by = auth.uid(), updated_at = now()
  where clinic_id = p_clinic;
  perform public.clinicos_log_audit(p_clinic, null, 'settings.hr_policy', 'clinic', p_clinic, p_data);
end $$;
revoke execute on function public.clinicos_save_hr_policy(uuid, jsonb) from public, anon;
grant execute on function public.clinicos_save_hr_policy(uuid, jsonb) to authenticated;

-- ---------- attendance: location proof + early/overtime ----------
alter table public.clinicos_attendance
  add column check_in_lat double precision, add column check_in_lng double precision, add column check_in_dist_m integer,
  add column check_out_lat double precision, add column check_out_lng double precision, add column check_out_dist_m integer,
  add column proof text, add column early_minutes integer not null default 0, add column overtime_minutes integer not null default 0;

-- permission requests (late arrival / early leave) reuse leave requests
alter table public.clinicos_leave_requests drop constraint clinicos_leave_requests_kind_check;
alter table public.clinicos_leave_requests add constraint clinicos_leave_requests_kind_check
  check (kind = any (array['annual','sick','casual','unpaid','other','late_permission','early_permission']));

-- shared verification for check-in / check-out
create or replace function public.clinicos_verify_presence(p_branch uuid, p_lat double precision, p_lng double precision, p_accuracy double precision, p_token text)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare k public.clinicos_branch_checkin%rowtype; d double precision; proof text := 'self';
begin
  select * into k from public.clinicos_branch_checkin where branch_id = p_branch;
  if k.require_qr then
    if p_token is null or p_token <> k.token then raise exception 'scan the clinic QR code to check in' using errcode = '42501'; end if;
    proof := 'qr';
  end if;
  if p_lat is not null and k.geo_lat is not null then d := public.clinicos_distance_m(k.geo_lat, k.geo_lng, p_lat, p_lng); end if;
  if k.require_location and k.geo_lat is not null then
    if p_lat is null then raise exception 'location required: allow location access' using errcode = '42501'; end if;
    if d > k.geo_radius_m + least(coalesce(p_accuracy, 0), 100) then
      raise exception 'you are % m away from the clinic', round(d) using errcode = '42501'; end if;
    proof := case when proof = 'qr' then 'qr+gps' else 'gps' end;
  end if;
  return jsonb_build_object('proof', proof, 'dist', round(d));
end $$;
revoke execute on function public.clinicos_verify_presence(uuid, double precision, double precision, double precision, text) from public, anon, authenticated;

drop function if exists public.clinicos_check_in(uuid, uuid);
create function public.clinicos_check_in(p_clinic uuid, p_branch uuid, p_lat double precision default null, p_lng double precision default null,
  p_accuracy double precision default null, p_token text default null) returns uuid
language plpgsql security definer set search_path to '' as $$
declare e record; v uuid; tz text; local_now timestamp; late int := 0; pr jsonb;
begin
  select * into e from public.clinicos_employees where clinic_id = p_clinic and user_id = auth.uid() and active;
  if e.id is null or not public.clinicos_can_access_branch(p_clinic, p_branch, true) or not public.clinicos_has_perm(p_clinic, 'attendance.record')
    then raise exception 'check-in not permitted' using errcode = '42501'; end if;
  pr := public.clinicos_verify_presence(p_branch, p_lat, p_lng, p_accuracy, p_token);
  select coalesce(timezone, 'Africa/Cairo') into tz from public.clinicos_clinic_settings where clinic_id = p_clinic;
  local_now := now() at time zone coalesce(tz, 'Africa/Cairo');
  if e.shift_start is not null then late := greatest(0, (extract(epoch from (local_now::time - e.shift_start)) / 60)::int - coalesce(e.grace_minutes, 0)); end if;
  insert into public.clinicos_attendance(clinic_id, branch_id, employee_id, work_date, check_in, status, late_minutes, method, recorded_by,
                                         check_in_lat, check_in_lng, check_in_dist_m, proof)
  values (p_clinic, p_branch, e.id, local_now::date, now(), case when late > 0 then 'late' else 'present' end, late, 'self', auth.uid(),
          p_lat, p_lng, (pr->>'dist')::int, pr->>'proof')
  on conflict (employee_id, work_date) do nothing returning id into v;
  if v is null then raise exception 'already checked in today' using errcode = '23505'; end if;
  return v;
end $$;
revoke execute on function public.clinicos_check_in(uuid, uuid, double precision, double precision, double precision, text) from public, anon;
grant execute on function public.clinicos_check_in(uuid, uuid, double precision, double precision, double precision, text) to authenticated;

drop function if exists public.clinicos_check_out(uuid);
create function public.clinicos_check_out(p_clinic uuid, p_lat double precision default null, p_lng double precision default null,
  p_accuracy double precision default null, p_token text default null) returns void
language plpgsql security definer set search_path to '' as $$
declare e record; tz text; a public.clinicos_attendance%rowtype; local_now timestamp; pr jsonb; early int := 0; ot int := 0;
begin
  select * into e from public.clinicos_employees where clinic_id = p_clinic and user_id = auth.uid() and active;
  if e.id is null then raise exception 'not an employee' using errcode = '42501'; end if;
  select coalesce(timezone, 'Africa/Cairo') into tz from public.clinicos_clinic_settings where clinic_id = p_clinic;
  local_now := now() at time zone coalesce(tz, 'Africa/Cairo');
  select * into a from public.clinicos_attendance where employee_id = e.id and work_date = local_now::date and check_out is null and check_in is not null for update;
  if a.id is null then raise exception 'no open check-in for today' using errcode = '22023'; end if;
  if now() - a.check_in < interval '2 minutes' then raise exception 'you just checked in' using errcode = '22023'; end if;
  pr :=public.clinicos_verify_presence(a.branch_id, p_lat, p_lng, p_accuracy, p_token);
  if e.shift_end is not null then
    early := greatest(0, (extract(epoch from (e.shift_end - local_now::time)) / 60)::int - coalesce(e.grace_minutes, 0));
    ot := greatest(0, (extract(epoch from (local_now::time - e.shift_end)) / 60)::int);
  end if;
  update public.clinicos_attendance set check_out = now(), check_out_lat = p_lat, check_out_lng = p_lng, check_out_dist_m = (pr->>'dist')::int,
    early_minutes = early, overtime_minutes = ot where id = a.id;
end $$;
revoke execute on function public.clinicos_check_out(uuid, double precision, double precision, double precision, text) from public, anon;
grant execute on function public.clinicos_check_out(uuid, double precision, double precision, double precision, text) to authenticated;

-- ---------- adjustments ----------
create table public.clinicos_attendance_adjustments (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  employee_id uuid not null references public.clinicos_employees(id) on delete cascade,
  attendance_id uuid references public.clinicos_attendance(id) on delete cascade,
  work_date date not null,
  kind text not null check (kind in ('late','early','overtime','absence')),
  minutes integer not null default 0 check (minutes >= 0),
  computed_amount numeric(12,2) not null check (computed_amount >= 0),
  approved_amount numeric(12,2) check (approved_amount >= 0),
  status text not null default 'pending' check (status in ('pending','approved','waived')),
  note text check (length(note) <= 300),
  decided_by uuid references auth.users(id), decided_at timestamptz,
  payroll_run_id uuid references public.clinicos_payroll_runs(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (employee_id, work_date, kind)
);
create index on public.clinicos_attendance_adjustments(clinic_id, work_date);
create index on public.clinicos_attendance_adjustments(attendance_id);
create index on public.clinicos_attendance_adjustments(payroll_run_id);
create index on public.clinicos_attendance_adjustments(decided_by);
alter table public.clinicos_attendance_adjustments enable row level security;
create policy read_adj on public.clinicos_attendance_adjustments for select to authenticated using (
  public.clinicos_has_perm(clinic_id, 'payroll.manage') or public.clinicos_has_perm(clinic_id, 'attendance.manage')
  or exists (select 1 from public.clinicos_employees e where e.id = employee_id and e.user_id = (select auth.uid())));
revoke insert, update, delete on public.clinicos_attendance_adjustments from anon, authenticated;
revoke select on public.clinicos_attendance_adjustments from anon;

-- (re)compute suggestions for a period; decided rows are never touched
create or replace function public.clinicos_hr_compute(p_clinic uuid, p_from date, p_to date) returns integer
language plpgsql security definer set search_path to '' as $$
declare s public.clinicos_clinic_settings%rowtype; e record; a record; d date; tz text; shift_min numeric; mv numeric; n int := 0;
  late int; early int; ot int; first_day date; t date;
  excused_late boolean; excused_early boolean; on_leave boolean;
begin
  if not (public.clinicos_has_perm(p_clinic, 'payroll.manage') or public.clinicos_has_perm(p_clinic, 'attendance.manage')) then
    raise exception 'not permitted' using errcode = '42501'; end if;
  if p_to < p_from or p_to - p_from > 62 then raise exception 'invalid period' using errcode = '22023'; end if;
  select * into s from public.clinicos_clinic_settings where clinic_id = p_clinic;
  tz := coalesce(s.timezone, 'Africa/Cairo');
  t := (now() at time zone tz)::date;

  for e in select * from public.clinicos_employees where clinic_id = p_clinic and active and coalesce(base_salary, 0) > 0
             and shift_start is not null and shift_end is not null and shift_end > shift_start loop
    shift_min := extract(epoch from (e.shift_end - e.shift_start)) / 60;
    mv := e.base_salary / (s.hr_month_days * shift_min);     -- value of one working minute

    for a in select * from public.clinicos_attendance where employee_id = e.id and work_date between p_from and p_to loop
      if a.status in ('leave','holiday','absent') or a.check_in is null then continue; end if;
      select exists(select 1 from public.clinicos_leave_requests l where l.employee_id = e.id and l.status = 'approved'
                    and a.work_date between l.starts_on and l.ends_on and l.kind in ('late_permission','annual','sick','casual','other','unpaid')) into excused_late;
      select exists(select 1 from public.clinicos_leave_requests l where l.employee_id = e.id and l.status = 'approved'
                    and a.work_date between l.starts_on and l.ends_on and l.kind in ('early_permission','annual','sick','casual','other','unpaid')) into excused_early;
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

    -- absences: only for employees who check in themselves, only on clinic working days since they started using check-in
    if s.hr_absence_deduct and e.user_id is not null then
      select min(work_date) into first_day from public.clinicos_attendance where employee_id = e.id and method = 'self';
      if first_day is not null then
        for d in select g::date from generate_series(greatest(p_from, first_day, coalesce(e.hire_date, p_from)), least(p_to, t - 1), interval '1 day') g loop
          if not (extract(dow from d)::int = any(coalesce(s.work_days, array[0,1,2,3,4,6]))) then continue; end if;
          if exists(select 1 from public.clinicos_attendance x where x.employee_id = e.id and x.work_date = d) then continue; end if;
          select exists(select 1 from public.clinicos_leave_requests l where l.employee_id = e.id and l.status = 'approved'
                        and d between l.starts_on and l.ends_on and l.kind in ('annual','sick','casual','other','unpaid')) into on_leave;
          if on_leave then continue; end if;
          perform public.clinicos_hr_upsert_adj(p_clinic, e.id, null, d, 'absence', shift_min::int, round(shift_min * mv, 2));
          n := n + 1;
        end loop;
      end if;
    end if;
  end loop;
  return n;
end $$;

create or replace function public.clinicos_hr_upsert_adj(p_clinic uuid, p_emp uuid, p_att uuid, p_date date, p_kind text, p_min int, p_amount numeric)
returns void language plpgsql security definer set search_path to '' as $$
begin
  if p_min <= 0 or p_amount <= 0 then
    delete from public.clinicos_attendance_adjustments where employee_id = p_emp and work_date = p_date and kind = p_kind and status = 'pending';
    return;
  end if;
  insert into public.clinicos_attendance_adjustments(clinic_id, employee_id, attendance_id, work_date, kind, minutes, computed_amount)
  values (p_clinic, p_emp, p_att, p_date, p_kind, p_min, p_amount)
  on conflict (employee_id, work_date, kind) do update set minutes = excluded.minutes, computed_amount = excluded.computed_amount, attendance_id = excluded.attendance_id
    where public.clinicos_attendance_adjustments.status = 'pending';
end $$;
revoke execute on function public.clinicos_hr_upsert_adj(uuid, uuid, uuid, date, text, int, numeric) from public, anon, authenticated;
revoke execute on function public.clinicos_hr_compute(uuid, date, date) from public, anon;
grant execute on function public.clinicos_hr_compute(uuid, date, date) to authenticated;

-- owner decision: approve (optionally with another amount = reduce), or waive
create or replace function public.clinicos_hr_decide(p_ids uuid[], p_action text, p_amount numeric default null, p_note text default null) returns integer
language plpgsql security definer set search_path to '' as $$
declare r record; n int := 0;
begin
  if p_action not in ('approve','waive','reopen') then raise exception 'invalid action' using errcode = '22023'; end if;
  if p_amount is not null and p_amount < 0 then raise exception 'invalid amount' using errcode = '22023'; end if;
  for r in select x.*, pr.status run_status from public.clinicos_attendance_adjustments x
           left join public.clinicos_payroll_runs pr on pr.id = x.payroll_run_id where x.id = any(p_ids) for update of x loop
    if not public.clinicos_is_owner(r.clinic_id) then raise exception 'owner only' using errcode = '42501'; end if;
    if r.run_status is not null and r.run_status <> 'draft' then raise exception 'already in an approved payroll' using errcode = '22023'; end if;
    update public.clinicos_attendance_adjustments set
      status = case p_action when 'approve' then 'approved' when 'waive' then 'waived' else 'pending' end,
      approved_amount = case p_action when 'approve' then coalesce(p_amount, r.computed_amount) when 'waive' then 0 else null end,
      note = coalesce(nullif(btrim(p_note), ''), note),
      decided_by = case when p_action = 'reopen' then null else auth.uid() end,
      decided_at = case when p_action = 'reopen' then null else now() end
    where id = r.id;
    n := n + 1;
  end loop;
  if n > 0 then perform public.clinicos_log_audit(r.clinic_id, null, 'hr.adjustments_' || p_action, 'attendance_adjustment', null,
                  jsonb_build_object('count', n, 'amount', p_amount), p_note); end if;
  return n;
end $$;
revoke execute on function public.clinicos_hr_decide(uuid[], text, numeric, text) from public, anon;
grant execute on function public.clinicos_hr_decide(uuid[], text, numeric, text) to authenticated;

-- put approved adjustments of the run's month into its draft payslips (idempotent: re-running replaces what it added before)
create or replace function public.clinicos_hr_apply_to_payroll(p_run uuid) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare r public.clinicos_payroll_runs%rowtype; m0 date; m1 date; s record; prev_ot numeric; prev_ded numeric; new_ot numeric; new_ded numeric; tot_ot numeric := 0; tot_ded numeric := 0;
begin
  select * into r from public.clinicos_payroll_runs where id = p_run for update;
  if r.id is null or not (public.clinicos_is_owner(r.clinic_id) or public.clinicos_has_perm(r.clinic_id, 'payroll.manage')) then
    raise exception 'not permitted' using errcode = '42501'; end if;
  if r.status <> 'draft' then raise exception 'draft payroll required' using errcode = '22023'; end if;
  m0 := to_date(left(r.period, 7) || '-01', 'YYYY-MM-DD'); m1 := (m0 + interval '1 month')::date - 1;
  for s in select * from public.clinicos_payslips where run_id = p_run for update loop
    select coalesce(sum(approved_amount) filter (where kind = 'overtime'), 0), coalesce(sum(approved_amount) filter (where kind <> 'overtime'), 0)
      into prev_ot, prev_ded from public.clinicos_attendance_adjustments where payroll_run_id = p_run and employee_id = s.employee_id;
    update public.clinicos_attendance_adjustments set payroll_run_id = null where payroll_run_id = p_run and employee_id = s.employee_id;
    update public.clinicos_attendance_adjustments set payroll_run_id = p_run
      where employee_id = s.employee_id and status = 'approved' and work_date between m0 and m1 and payroll_run_id is null;
    select coalesce(sum(approved_amount) filter (where kind = 'overtime'), 0), coalesce(sum(approved_amount) filter (where kind <> 'overtime'), 0)
      into new_ot, new_ded from public.clinicos_attendance_adjustments where payroll_run_id = p_run and employee_id = s.employee_id;
    if s.base_amount + s.bonus - prev_ot + new_ot < s.deductions - prev_ded + new_ded then
      raise exception 'deductions exceed salary for an employee — reduce them first' using errcode = '22023'; end if;
    update public.clinicos_payslips set bonus = bonus - prev_ot + new_ot, deductions = deductions - prev_ded + new_ded where id = s.id;
    tot_ot := tot_ot + new_ot; tot_ded := tot_ded + new_ded;
  end loop;
  perform public.clinicos_log_audit(r.clinic_id, null, 'payroll.attendance_applied', 'payroll_run', p_run, jsonb_build_object('overtime', tot_ot, 'deductions', tot_ded));
  return jsonb_build_object('overtime', tot_ot, 'deductions', tot_ded);
end $$;
revoke execute on function public.clinicos_hr_apply_to_payroll(uuid) from public, anon;
grant execute on function public.clinicos_hr_apply_to_payroll(uuid) to authenticated;
