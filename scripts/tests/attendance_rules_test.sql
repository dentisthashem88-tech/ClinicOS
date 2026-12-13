-- Rollback-only test for attendance rules. Run on staging. Ends with an exception so nothing is kept.
do $t$
declare
  c uuid := '754566d2-5b1d-40ab-9ce5-fef4e65b453e';
  b uuid := '9d95a21d-96e8-494d-aeea-5502d6a525bc';
  own uuid := '195e5fc1-2eb9-4600-aeaf-f696fdd0200e';
  stf uuid := gen_random_uuid();
  emp uuid; run uuid; tok text; j jsonb; n int; ok boolean; v numeric; ids uuid[]; log text := '';
begin
  insert into auth.users(id, aud, role, email) values (stf, 'authenticated', 'authenticated', 'qa-att-' || left(stf::text, 8) || '@example.test');
  insert into public.clinic_memberships(clinic_id, user_id, role) values (c, stf, 'receptionist');
  insert into public.branch_access(clinic_id, branch_id, user_id) values (c, b, stf);
  insert into public.clinicos_employees(clinic_id, user_id, full_name, job_title, base_salary, shift_start, shift_end, grace_minutes, active, branch_id)
    values (c, stf, 'QA attendance emp', 'QA', 10400, '09:00', '17:00', 15, true, b) returning id into emp;
  update public.clinicos_clinic_settings set timezone = 'Africa/Cairo' where clinic_id = c;

  -- ===== owner configures branch =====
  perform set_config('request.jwt.claims', json_build_object('sub', own, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  j := public.clinicos_set_branch_checkin(b, '{"geo_lat":30.0444,"geo_lng":31.2357,"geo_radius_m":150,"require_location":true,"require_qr":true}');
  tok := j->>'token';
  if length(tok) <> 24 then raise exception 'T1 token'; end if;
  select token into tok from public.clinicos_branch_checkin where branch_id = b;   -- owner can read via RLS
  if tok is null then raise exception 'T2 owner read'; end if;
  log := log || 'owner-config ok; ';

  -- ===== staff: no token visibility, check-in rules =====
  perform set_config('request.jwt.claims', json_build_object('sub', stf, 'role', 'authenticated')::text, true);
  select count(*) into n from public.clinicos_branch_checkin;
  if n <> 0 then raise exception 'T3 staff can read token'; end if;
  j := public.clinicos_branch_checkin_rules(b);
  if not (j->>'require_qr')::boolean or not (j->>'require_location')::boolean or j ? 'token' then raise exception 'T4 rules %', j; end if;
  begin perform public.clinicos_set_branch_checkin(b, '{"require_qr":false}'); raise exception 'T5 staff set'; exception when insufficient_privilege then null; end;
  begin perform public.clinicos_check_in(c, b, 30.0444, 31.2357, 10, null); raise exception 'T6 no token'; exception when insufficient_privilege then null; end;
  begin perform public.clinicos_check_in(c, b, 30.0444, 31.2357, 10, 'bad'); raise exception 'T7 bad token'; exception when insufficient_privilege then null; end;
  begin perform public.clinicos_check_in(c, b, null, null, null, tok); raise exception 'T8 no gps'; exception when insufficient_privilege then null; end;
  begin perform public.clinicos_check_in(c, b, 30.0600, 31.2357, 10, tok); raise exception 'T9 far'; exception when insufficient_privilege then null; end;   -- ~1.7 km
  perform public.clinicos_check_in(c, b, 30.0450, 31.2360, 20, tok);    -- ~70 m
  select proof into log from public.clinicos_attendance where employee_id = emp and check_out is null;
  if log is distinct from 'qr+gps' then raise exception 'T10 proof %', log; end if;
  log := 'checkin ok; ';
  begin perform public.clinicos_check_out(c, 30.0600, 31.2357, 10, tok); raise exception 'T11 far out'; exception when insufficient_privilege then null; end;
  perform public.clinicos_check_out(c, 30.0445, 31.2358, 10, tok);
  select count(*) into n from public.clinicos_attendance where employee_id = emp and check_out is not null and check_out_dist_m < 50;
  if n <> 1 then raise exception 'T12 checkout'; end if;
  begin perform public.clinicos_hr_compute(c, '2026-12-01', '2026-12-10'); raise exception 'T13 staff compute'; exception when insufficient_privilege then null; end;
  log := log || 'checkout ok; ';

  -- ===== history for computation (as postgres) =====
  execute 'reset role';
  delete from public.clinicos_attendance where employee_id = emp;
  insert into public.clinicos_attendance(clinic_id, branch_id, employee_id, work_date, check_in, check_out, status, method) values
    (c, b, emp, '2026-12-01', '2026-12-01 09:45+02', '2026-12-01 17:00+02', 'late', 'self'),
    (c, b, emp, '2026-12-02', '2026-12-02 09:00+02', '2026-12-02 16:00+02', 'present', 'self'),
    (c, b, emp, '2026-12-03', '2026-12-03 09:00+02', '2026-12-03 18:00+02', 'present', 'self'),
    (c, b, emp, '2026-12-06', '2026-12-06 10:00+02', '2026-12-06 17:00+02', 'late', 'self'),
    (c, b, emp, '2026-12-08', '2026-12-08 09:10+02', '2026-12-08 17:10+02', 'present', 'self'),
    (c, b, emp, '2026-12-09', '2026-12-09 09:00+02', '2026-12-09 17:00+02', 'present', 'self'),
    (c, b, emp, '2026-12-10', '2026-12-10 09:00+02', '2026-12-10 17:00+02', 'present', 'self');
  insert into public.clinicos_leave_requests(clinic_id, employee_id, kind, starts_on, ends_on, status, requested_by) values
    (c, emp, 'late_permission', '2026-12-06', '2026-12-06', 'approved', stf),
    (c, emp, 'annual', '2026-12-07', '2026-12-07', 'approved', stf);

  -- ===== owner computes =====
  perform set_config('request.jwt.claims', json_build_object('sub', own, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  perform public.clinicos_hr_compute(c, '2026-12-01', '2026-12-10');
  select string_agg(work_date || ':' || kind || ':' || minutes || ':' || computed_amount, ' ' order by work_date, kind) into log
    from public.clinicos_attendance_adjustments where employee_id = emp;
  if log is distinct from '2026-12-01:late:30:25.00 2026-12-02:early:45:37.50 2026-12-03:overtime:60:75.00 2026-12-05:absence:480:400.00' then
    raise exception 'T14 compute => %', log; end if;
  perform public.clinicos_hr_compute(c, '2026-12-01', '2026-12-10');    -- idempotent
  select count(*) into n from public.clinicos_attendance_adjustments where employee_id = emp;
  if n <> 4 then raise exception 'T15 idempotent %', n; end if;

  -- staff sees own rows but cannot decide
  perform set_config('request.jwt.claims', json_build_object('sub', stf, 'role', 'authenticated')::text, true);
  select array_agg(id) into ids from public.clinicos_attendance_adjustments;
  if cardinality(ids) <> 4 then raise exception 'T16 staff sees own'; end if;
  begin perform public.clinicos_hr_decide(ids, 'waive'); raise exception 'T17 staff decide'; exception when insufficient_privilege then null; end;

  -- owner: approve late + overtime, reduce early to 20, waive absence
  perform set_config('request.jwt.claims', json_build_object('sub', own, 'role', 'authenticated')::text, true);
  perform public.clinicos_hr_decide(array(select id from public.clinicos_attendance_adjustments where employee_id = emp and kind in ('late','overtime')), 'approve');
  perform public.clinicos_hr_decide(array(select id from public.clinicos_attendance_adjustments where employee_id = emp and kind = 'early'), 'approve', 20, 'first time');
  perform public.clinicos_hr_decide(array(select id from public.clinicos_attendance_adjustments where employee_id = emp and kind = 'absence'), 'waive', null, 'excused');
  -- recompute must not touch decided rows
  perform public.clinicos_hr_compute(c, '2026-12-01', '2026-12-10');
  select string_agg(kind || ':' || status || ':' || approved_amount, ' ' order by kind) into log from public.clinicos_attendance_adjustments where employee_id = emp;
  if log is distinct from 'absence:waived:0.00 early:approved:20.00 late:approved:25.00 overtime:approved:75.00' then raise exception 'T18 decide => %', log; end if;

  -- payroll
  execute 'reset role';
  insert into public.clinicos_payroll_runs(clinic_id, period, status) values (c, '2026-12', 'draft') returning id into run;
  insert into public.clinicos_payslips(clinic_id, run_id, employee_id, base_amount, bonus, deductions) values (c, run, emp, 10400, 100, 10);
  execute 'set local role authenticated';
  j := public.clinicos_hr_apply_to_payroll(run);
  j := public.clinicos_hr_apply_to_payroll(run);   -- second run must not double count
  select bonus || '/' || deductions into log from public.clinicos_payslips where run_id = run and employee_id = emp;
  if log is distinct from '175.00/55.00' then raise exception 'T19 payroll => % %', log, j; end if;
  -- reopen + waive late after applying, re-apply subtracts
  perform public.clinicos_hr_decide(array(select id from public.clinicos_attendance_adjustments where employee_id = emp and kind = 'late'), 'waive');
  perform public.clinicos_hr_apply_to_payroll(run);
  select bonus || '/' || deductions into log from public.clinicos_payslips where run_id = run and employee_id = emp;
  if log is distinct from '175.00/30.00' then raise exception 'T20 reapply => %', log; end if;

  -- approved run locks decisions
  execute 'reset role';
  update public.clinicos_payroll_runs set status = 'approved', approved_by = own, approved_at = now() where id = run;
  execute 'set local role authenticated';
  begin perform public.clinicos_hr_decide(array(select id from public.clinicos_attendance_adjustments where employee_id = emp and kind = 'overtime'), 'waive');
    raise exception 'T21 locked'; exception when sqlstate '22023' then null; end;
  begin perform public.clinicos_hr_apply_to_payroll(run); raise exception 'T22 approved run'; exception when sqlstate '22023' then null; end;

  -- policy: owner only
  perform public.clinicos_save_hr_policy(c, '{"hr_overtime_factor":2}');
  perform set_config('request.jwt.claims', json_build_object('sub', stf, 'role', 'authenticated')::text, true);
  begin perform public.clinicos_save_hr_policy(c, '{"hr_overtime_factor":3}'); raise exception 'T23 staff policy'; exception when insufficient_privilege then null; end;

  execute 'reset role';
  raise exception 'ALL_PASSED';
end $t$;
