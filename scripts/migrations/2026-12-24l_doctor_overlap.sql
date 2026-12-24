-- Prevent two active appointments for the same doctor at overlapping times (clinic can allow it)
alter table public.clinicos_clinic_settings add column if not exists allow_doctor_overlap boolean not null default false;

create or replace function public.clinicos_guard_doctor_overlap()
returns trigger language plpgsql security definer set search_path=public as $$
declare inactive text[] := array['cancelled','canceled','no_show','rescheduled']; x record;
begin
 if new.doctor_id is null or new.status = any(inactive) then return new; end if;
 if tg_op='UPDATE' and new.doctor_id is not distinct from old.doctor_id and new.starts_at=old.starts_at and new.ends_at=old.ends_at
    and not (old.status = any(inactive)) then return new; end if;
 if coalesce((select allow_doctor_overlap from public.clinicos_clinic_settings where clinic_id=new.clinic_id),false) then return new; end if;
 perform pg_advisory_xact_lock(hashtext('clinicos_doc_'||new.doctor_id::text));
 select a.starts_at into x from public.clinicos_appointments a
  where a.doctor_id=new.doctor_id and a.clinic_id=new.clinic_id and a.id<>new.id and not (a.status = any(inactive))
    and a.starts_at < new.ends_at and a.ends_at > new.starts_at limit 1;
 if found then raise exception 'doctor busy at this time' using errcode='23P01'; end if;
 return new;
end $$;

drop trigger if exists clinicos_doctor_overlap on public.clinicos_appointments;
create trigger clinicos_doctor_overlap before insert or update on public.clinicos_appointments
 for each row execute function public.clinicos_guard_doctor_overlap();

create or replace function public.clinicos_set_doctor_overlap(p_clinic uuid, p_on boolean)
returns void language plpgsql security definer set search_path=public as $$
begin
 if not public.clinicos_is_owner(p_clinic) then raise exception 'owner permission required' using errcode='42501'; end if;
 insert into public.clinicos_clinic_settings(clinic_id, allow_doctor_overlap) values(p_clinic, coalesce(p_on,false))
 on conflict (clinic_id) do update set allow_doctor_overlap=excluded.allow_doctor_overlap, updated_by=auth.uid(), updated_at=now();
 perform public.clinicos_log_audit(p_clinic,null,'settings.doctor_overlap','clinic',p_clinic,jsonb_build_object('allow',p_on));
end $$;
revoke all on function public.clinicos_set_doctor_overlap(uuid,boolean) from public, anon;
grant execute on function public.clinicos_set_doctor_overlap(uuid,boolean) to authenticated;
