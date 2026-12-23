-- Short medical alert per patient for lists; detail only for staff with patients.medical_history.
CREATE OR REPLACE FUNCTION public.clinicos_patient_alerts(p_patients uuid[])
 RETURNS TABLE(patient_id uuid, detail text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 return query
 select m.patient_id,
   case when public.clinicos_has_perm(m.clinic_id,'patients.medical_history') then
     nullif(concat_ws(' · ',
       case when coalesce(array_length(m.allergies,1),0)>0 then '⚠️ حساسية: '||array_to_string(m.allergies,'، ') end,
       case when m.bleeding_disorder then '🩸 سيولة / مشكلة نزيف' end,
       case when m.is_pregnant then '🤰 حامل' end,
       case when coalesce(array_length(m.chronic_conditions,1),0)>0 then '🫀 '||array_to_string(m.chronic_conditions,'، ') end,
       case when coalesce(array_length(m.current_medications,1),0)>0 then '💊 '||array_to_string(m.current_medications,'، ') end),'')
   else '⚠️ عنده تنبيه طبي — بلّغ الطبيب' end
 from public.clinicos_patient_medical_profiles m
 where m.patient_id = any(p_patients[1:500])
   and public.clinicos_can_access_branch(m.clinic_id, m.branch_id, false)
   and public.clinicos_patient_visible(m.clinic_id, m.patient_id)
   and (coalesce(array_length(m.allergies,1),0)>0 or m.bleeding_disorder or m.is_pregnant
        or coalesce(array_length(m.chronic_conditions,1),0)>0 or coalesce(array_length(m.current_medications,1),0)>0);
end $function$
;
revoke all on function public.clinicos_patient_alerts(uuid[]) from public, anon;
grant execute on function public.clinicos_patient_alerts(uuid[]) to authenticated;
