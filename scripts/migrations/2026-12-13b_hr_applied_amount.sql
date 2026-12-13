-- Remember what was actually written into the payslip so later changes (waive/reduce) are reversed correctly.
alter table public.clinicos_attendance_adjustments add column applied_amount numeric(12,2);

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
    select coalesce(sum(applied_amount) filter (where kind = 'overtime'), 0), coalesce(sum(applied_amount) filter (where kind <> 'overtime'), 0)
      into prev_ot, prev_ded from public.clinicos_attendance_adjustments where payroll_run_id = p_run and employee_id = s.employee_id;
    update public.clinicos_attendance_adjustments set payroll_run_id = null, applied_amount = null where payroll_run_id = p_run and employee_id = s.employee_id;
    update public.clinicos_attendance_adjustments set payroll_run_id = p_run, applied_amount = approved_amount
      where employee_id = s.employee_id and status = 'approved' and coalesce(approved_amount, 0) > 0 and work_date between m0 and m1 and payroll_run_id is null;
    select coalesce(sum(applied_amount) filter (where kind = 'overtime'), 0), coalesce(sum(applied_amount) filter (where kind <> 'overtime'), 0)
      into new_ot, new_ded from public.clinicos_attendance_adjustments where payroll_run_id = p_run and employee_id = s.employee_id;
    if s.base_amount + s.bonus - prev_ot + new_ot < s.deductions - prev_ded + new_ded then
      raise exception 'deductions exceed salary for an employee — reduce them first' using errcode = '22023'; end if;
    update public.clinicos_payslips set bonus = bonus - prev_ot + new_ot, deductions = deductions - prev_ded + new_ded where id = s.id;
    tot_ot := tot_ot + new_ot; tot_ded := tot_ded + new_ded;
  end loop;
  perform public.clinicos_log_audit(r.clinic_id, null, 'payroll.attendance_applied', 'payroll_run', p_run, jsonb_build_object('overtime', tot_ot, 'deductions', tot_ded));
  return jsonb_build_object('overtime', tot_ot, 'deductions', tot_ded);
end $$;
