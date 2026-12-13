-- Delete an employee file entered by mistake (only when it has no attendance, leave, payroll or adjustment history).
create or replace function public.clinicos_delete_employee(p_employee uuid) returns void
language plpgsql security definer set search_path to '' as $$
declare e public.clinicos_employees%rowtype;
begin
  select * into e from public.clinicos_employees where id = p_employee for update;
  if e.id is null or not public.clinicos_has_perm(e.clinic_id, 'hr.manage') or not public.clinicos_clinic_writable(e.clinic_id) then
    raise exception 'not permitted' using errcode = '42501'; end if;
  if exists(select 1 from public.clinicos_attendance where employee_id = e.id)
     or exists(select 1 from public.clinicos_payslips where employee_id = e.id)
     or exists(select 1 from public.clinicos_leave_requests where employee_id = e.id)
     or exists(select 1 from public.clinicos_attendance_adjustments where employee_id = e.id) then
    raise exception 'employee has history' using errcode = '22023'; end if;
  delete from public.clinicos_employees where id = e.id;
  perform public.clinicos_log_audit(e.clinic_id, e.branch_id, 'hr.employee_deleted', 'employee', e.id, jsonb_build_object('name', e.full_name));
end $$;
revoke execute on function public.clinicos_delete_employee(uuid) from public, anon;
grant execute on function public.clinicos_delete_employee(uuid) to authenticated;
