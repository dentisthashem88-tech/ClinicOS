-- Owner switch: doctor commission after lab cost.
CREATE OR REPLACE FUNCTION public.clinicos_set_compensation_lab(p_clinic uuid, p_branch uuid, p_user uuid, p_deduct boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if not (public.clinicos_is_owner(p_clinic) or public.clinicos_has_perm(p_clinic,'payroll.manage')) or not public.clinicos_can_access_branch(p_clinic,p_branch,true) then raise exception 'not permitted' using errcode='42501'; end if;
 update public.clinicos_compensation set deduct_lab=coalesce(p_deduct,false) where clinic_id=p_clinic and branch_id=p_branch and user_id=p_user;
 if not found then raise exception 'doctor compensation missing' using errcode='22023'; end if;
 perform public.clinicos_log_audit(p_clinic,p_branch,'compensation.lab_flag','member',p_user,jsonb_build_object('deduct_lab',p_deduct));
end $function$
;
revoke all on function public.clinicos_set_compensation_lab(uuid,uuid,uuid,boolean) from public, anon;
grant execute on function public.clinicos_set_compensation_lab(uuid,uuid,uuid,boolean) to authenticated;
