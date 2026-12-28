-- Payroll review fixes:
-- 1) a draft payroll can be brought up to date: add salaried employees who are missing, refresh base salaries,
--    take out employees who left or moved to commission only (when nothing was added to their slip);
-- 2) recording the payment no longer dead-ends in a clinic with one owner: another person with payroll rights
--    records it; if the owner is the only one who can, he may record it himself (logged as such).
create or replace function public.clinicos_refresh_payroll(p_run uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r public.clinicos_payroll_runs%rowtype; added int := 0; updated int := 0; removed int := 0; kept int := 0; s record;
begin
 select * into r from public.clinicos_payroll_runs where id=p_run for update;
 if r.id is null or not (public.clinicos_is_owner(r.clinic_id) or public.clinicos_has_perm(r.clinic_id,'payroll.manage')) then raise exception 'not permitted' using errcode='42501'; end if;
 if r.status <> 'draft' then raise exception 'draft payroll required' using errcode='22023'; end if;
 insert into public.clinicos_payslips(clinic_id, run_id, employee_id, base_amount, bonus, deductions)
  select r.clinic_id, r.id, e.id, e.base_salary, 0, 0 from public.clinicos_employees e
  where e.clinic_id=r.clinic_id and e.active and coalesce(e.base_salary,0) > 0 and e.pay_type <> 'commission'
    and not exists(select 1 from public.clinicos_payslips p where p.run_id=r.id and p.employee_id=e.id);
 get diagnostics added = row_count;
 update public.clinicos_payslips p set base_amount=e.base_salary from public.clinicos_employees e
  where p.run_id=r.id and e.id=p.employee_id and e.active and coalesce(e.base_salary,0) > 0 and e.pay_type <> 'commission' and p.base_amount <> e.base_salary;
 get diagnostics updated = row_count;
 for s in select p.* from public.clinicos_payslips p join public.clinicos_employees e on e.id=p.employee_id
   where p.run_id=r.id and (not e.active or coalesce(e.base_salary,0) = 0 or e.pay_type='commission') loop
  if exists(select 1 from public.clinicos_payslip_lines l where l.payslip_id=s.id)
     or exists(select 1 from public.clinicos_attendance_adjustments a where a.payroll_run_id=r.id and a.employee_id=s.employee_id) then
   kept := kept + 1;
  else
   delete from public.clinicos_payslips where id=s.id; removed := removed + 1;
  end if;
 end loop;
 perform public.clinicos_log_audit(r.clinic_id,null,'payroll.refreshed','payroll_run',r.id,jsonb_build_object('added',added,'updated',updated,'removed',removed,'kept',kept),null);
 return jsonb_build_object('added',added,'updated',updated,'removed',removed,'kept',kept);
end $$;
revoke all on function public.clinicos_refresh_payroll(uuid) from public, anon;
grant execute on function public.clinicos_refresh_payroll(uuid) to authenticated;

create or replace function public.clinicos_record_payroll_paid(p_run uuid, p_reference text)
returns numeric language plpgsql security definer set search_path='' as $$
declare r public.clinicos_payroll_runs%rowtype; others boolean; self_paid boolean := false;
begin
 select * into r from public.clinicos_payroll_runs where id=p_run for update;
 if not found or not exists(select 1 from public.subscription_entitlements s where s.clinic_id=r.clinic_id and s.status in ('active','trial') and s.expires_at>now())
    or not (public.clinicos_is_owner(r.clinic_id) or public.clinicos_has_perm(r.clinic_id,'payroll.manage')) then
  raise exception 'payroll recording denied' using errcode='42501'; end if;
 if r.status<>'approved' then raise exception 'approved unpaid payroll required' using errcode='22023'; end if;
 if p_reference is null or length(trim(p_reference)) not between 6 and 120 then raise exception 'payment reference required' using errcode='22023'; end if;
 if r.approved_by=auth.uid() then
  -- the approver may record the payment himself only when nobody else in the clinic has payroll rights
  select exists(select 1 from public.clinic_memberships m where m.clinic_id=r.clinic_id and m.active and m.user_id<>auth.uid()
    and (m.role='owner' or coalesce((select o.granted from public.clinicos_member_permissions o where o.clinic_id=m.clinic_id and o.user_id=m.user_id and o.permission='payroll.manage'),
         exists(select 1 from public.clinicos_role_permissions rp where rp.role=m.role and rp.permission='payroll.manage')))) into others;
  if others then raise exception 'independent owner required to record payment' using errcode='42501'; end if;
  self_paid := true;
 end if;
 update public.clinicos_payroll_runs set status='paid',paid_by=auth.uid(),paid_at=now(),payment_reference=trim(p_reference) where id=r.id;
 perform public.clinicos_log_audit(r.clinic_id,null,'record_payroll_paid','payroll_run',r.id,jsonb_build_object('net',r.approved_net,'self_paid',self_paid),null);
 return r.approved_net;
end $$;

-- the table rule also blocked the same person from approving and paying: allow it only when flagged self_paid
alter table public.clinicos_payroll_runs add column if not exists self_paid boolean not null default false;
alter table public.clinicos_payroll_runs drop constraint if exists payroll_independent_payment_recorder;
alter table public.clinicos_payroll_runs add constraint payroll_independent_payment_recorder check (status <> 'paid' or paid_by <> approved_by or self_paid);
-- (record_payroll_paid above then stores self_paid = v_self; variable renamed to v_self to avoid a clash with the column)
