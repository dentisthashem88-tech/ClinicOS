-- Pricing covers the real doctor share: use the highest percentage any doctor in the branch actually gets
-- when it is above the setting; also report the monthly salaries so the owner can check the overhead covers them.
do $m$
declare d text;
begin
 d := pg_get_functiondef('public.clinicos_hourly_fixed_cost(uuid)'::regprocedure);
 if position('max_doctor_share' in d) > 0 then return; end if;
 d := replace(d, $a$'margin',ps.target_margin_percent,'doctor_share',ps.doctor_share_percent);$a$,
  $a$'margin',ps.target_margin_percent,
   'doctor_share',greatest(ps.doctor_share_percent, coalesce((select max(cp.percentage) from public.clinicos_compensation cp
      join public.clinic_memberships m on m.clinic_id=cp.clinic_id and m.user_id=cp.user_id and m.active
      where cp.clinic_id=v_c and (cp.branch_id=p_branch or cp.branch_id is null) and cp.model='percent'),0)),
   'doctor_share_setting',ps.doctor_share_percent,
   'max_doctor_share',(select max(cp.percentage) from public.clinicos_compensation cp
      join public.clinic_memberships m on m.clinic_id=cp.clinic_id and m.user_id=cp.user_id and m.active
      where cp.clinic_id=v_c and (cp.branch_id=p_branch or cp.branch_id is null) and cp.model='percent'),
   'salaries',coalesce((select sum(base_salary) from public.clinicos_employees where clinic_id=v_c and branch_id=p_branch and active),0),
   'manual',ps.manual_monthly_overhead is not null);$a$);
 if position('max_doctor_share' in d) = 0 then raise exception 'hourly_fixed_cost patch did not apply'; end if;
 execute d;
end $m$;
