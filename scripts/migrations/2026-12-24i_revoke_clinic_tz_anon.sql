revoke all on function public.clinicos_clinic_tz(uuid) from public, anon;
grant execute on function public.clinicos_clinic_tz(uuid) to authenticated, service_role;
