-- Every staff booking must name a doctor when the branch has at least one practitioner,
-- so no appointment is left that no doctor can see (doctors may see only their own patients).
-- A doctor booking without choosing is booked for himself.

create or replace function public.clinicos_branch_has_practitioner(p_clinic uuid, p_branch uuid)
returns boolean language sql stable security definer set search_path to '' as $$
  select exists(select 1 from public.clinic_memberships m where m.clinic_id = p_clinic and m.active and (
      (m.role in ('doctor','medical_manager') and exists(select 1 from public.branch_access b where b.clinic_id = m.clinic_id and b.user_id = m.user_id and b.branch_id = p_branch))
   or (m.role in ('owner','deputy_owner') and m.practices)))
$$;
revoke all on function public.clinicos_branch_has_practitioner(uuid,uuid) from public, anon;
grant execute on function public.clinicos_branch_has_practitioner(uuid,uuid) to authenticated, service_role;

create or replace function public.clinicos_book_appointment(p_patient uuid, p_starts_at timestamp with time zone, p_ends_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_doctor uuid DEFAULT NULL::uuid, p_service uuid DEFAULT NULL::uuid, p_reason text DEFAULT NULL::text, p_notes text DEFAULT NULL::text, p_source text DEFAULT 'phone'::text)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
declare p record; v uuid; mins int; v_doc uuid := p_doctor;
begin
 select * into p from public.patients where id=p_patient;
 if p.id is null or not public.clinicos_can_access_branch(p.clinic_id,p.branch_id,true) or not public.clinicos_has_perm(p.clinic_id,'appointments.write') then raise exception 'booking not permitted' using errcode='42501'; end if;
 if v_doc is null and public.clinicos_is_practitioner(p.clinic_id,auth.uid(),p.branch_id) then v_doc := auth.uid(); end if;
 if v_doc is null and public.clinicos_branch_has_practitioner(p.clinic_id,p.branch_id) then raise exception 'doctor required' using errcode='22023'; end if;
 select default_appointment_minutes into mins from public.clinicos_clinic_settings where clinic_id=p.clinic_id;
 insert into public.clinicos_appointments(clinic_id,branch_id,patient_id,starts_at,ends_at,status,doctor_id,service_id,reason,notes,source)
 values(p.clinic_id,p.branch_id,p.id,p_starts_at,coalesce(p_ends_at,p_starts_at+make_interval(mins=>coalesce(mins,30))),'scheduled',v_doc,p_service,nullif(btrim(p_reason),''),nullif(btrim(p_notes),''),coalesce(p_source,'phone'))
 returning id into v;
 perform public.clinicos_log_audit(p.clinic_id,p.branch_id,'appointment.booked','appointment',v,null);
 return v;
end $function$;

create or replace function public.clinicos_confirm_booking(p_request uuid, p_starts_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_doctor uuid DEFAULT NULL::uuid)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
declare r public.clinicos_booking_requests%rowtype; pid uuid; appt uuid; mins int; dur int; is_new boolean := false; v_doc uuid;
begin
 select * into r from public.clinicos_booking_requests where id=p_request for update;
 if r.id is null or not public.clinicos_can_access_branch(r.clinic_id,r.branch_id,true) or not public.clinicos_has_perm(r.clinic_id,'appointments.write') or not public.clinicos_has_perm(r.clinic_id,'patients.write')
  then raise exception 'not permitted' using errcode='42501'; end if;
 if r.status<>'new' then raise exception 'request already handled' using errcode='22023'; end if;
 v_doc := coalesce(p_doctor, r.doctor_id);
 if v_doc is null and public.clinicos_is_practitioner(r.clinic_id,auth.uid(),r.branch_id) then v_doc := auth.uid(); end if;
 if v_doc is null and public.clinicos_branch_has_practitioner(r.clinic_id,r.branch_id) then raise exception 'doctor required' using errcode='22023'; end if;
 select id into pid from public.patients where clinic_id=r.clinic_id and branch_id=r.branch_id and (phone=r.phone or phone=regexp_replace(r.phone,'^\+?20','0')) order by created_at limit 1;
 if pid is null then
  insert into public.patients(clinic_id,branch_id,full_name,phone,referral_source,whatsapp_opt_in) values(r.clinic_id,r.branch_id,r.full_name,r.phone,'حجز أونلاين',r.consent_at is not null) returning id into pid;
  is_new := true;
 end if;
 if r.consent_at is not null and (is_new or (select consent_at from public.patients where id=pid) is null) then
  perform public.clinicos_write_patient_consent(r.clinic_id,pid,'given','online','عبر صفحة الحجز الأونلاين');
 end if;
 select default_appointment_minutes into mins from public.clinicos_clinic_settings where clinic_id=r.clinic_id;
 select duration_minutes into dur from public.clinicos_services where id=r.service_id;
 insert into public.clinicos_appointments(clinic_id,branch_id,patient_id,starts_at,ends_at,status,doctor_id,service_id,reason,notes,source)
 values(r.clinic_id,r.branch_id,pid,coalesce(p_starts_at,r.requested_start),coalesce(p_starts_at,r.requested_start)+make_interval(mins=>coalesce(dur,mins,30)),'confirmed',v_doc,r.service_id,'حجز أونلاين',r.notes,'website')
 returning id into appt;
 update public.clinicos_booking_requests set status='confirmed', appointment_id=appt, patient_id=pid, handled_by=auth.uid(), handled_at=now() where id=p_request;
 perform public.clinicos_log_audit(r.clinic_id,r.branch_id,'booking.confirmed','booking_request',p_request,jsonb_build_object('appointment',appt));
 return appt;
end $function$;
