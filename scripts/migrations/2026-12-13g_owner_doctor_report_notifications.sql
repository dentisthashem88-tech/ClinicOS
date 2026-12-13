-- ============ 1) Owner (or deputy) can also practise as a doctor ============
alter table public.clinic_memberships add column practices boolean not null default true;

create or replace function public.clinicos_is_practitioner(p_clinic uuid, p_user uuid, p_branch uuid) returns boolean
language sql stable security definer set search_path to '' as $$
  select exists(select 1 from public.clinic_memberships m where m.clinic_id = p_clinic and m.user_id = p_user and m.active and (
      (m.role in ('doctor','medical_manager') and exists(select 1 from public.branch_access b where b.clinic_id = m.clinic_id and b.user_id = m.user_id and b.branch_id = p_branch))
   or (m.role in ('owner','deputy_owner') and m.practices)))
$$;
revoke execute on function public.clinicos_is_practitioner(uuid, uuid, uuid) from public, anon;

create or replace function public.clinicos_set_practices(p_clinic uuid, p_on boolean) returns void
language plpgsql security definer set search_path to '' as $$
begin
  update public.clinic_memberships set practices = p_on where clinic_id = p_clinic and user_id = auth.uid() and active and role in ('owner','deputy_owner');
  if not found then raise exception 'owner only' using errcode = '42501'; end if;
  perform public.clinicos_log_audit(p_clinic, null, 'settings.practices', 'user', auth.uid(), jsonb_build_object('on', p_on));
end $$;
revoke execute on function public.clinicos_set_practices(uuid, boolean) from public, anon;
grant execute on function public.clinicos_set_practices(uuid, boolean) to authenticated;

create or replace function public.clinicos_my_practices(p_clinic uuid) returns boolean
language sql stable security definer set search_path to '' as $$
  select coalesce((select case when m.role in ('owner','deputy_owner') then m.practices else m.role in ('doctor','medical_manager') end
                   from public.clinic_memberships m where m.clinic_id = p_clinic and m.user_id = auth.uid() and m.active), false)
$$;
revoke execute on function public.clinicos_my_practices(uuid) from public, anon;
grant execute on function public.clinicos_my_practices(uuid) to authenticated;

create or replace function public.clinicos_list_appointment_doctors(p_clinic uuid, p_branch uuid)
 returns table(doctor_id uuid, label text) language plpgsql stable security definer set search_path to '' as $function$
begin
  if not exists(select 1 from public.clinic_memberships m
    where m.clinic_id=p_clinic and m.user_id=auth.uid() and m.active and public.clinicos_has_perm(m.clinic_id,'appointments.read'))
    or not public.clinicos_can_access_branch(p_clinic,p_branch,false)
  then raise exception 'appointment doctor list access denied' using errcode='42501'; end if;
  return query
  select m.user_id, coalesce((select e.full_name from public.clinicos_employees e where e.clinic_id = m.clinic_id and e.user_id = m.user_id and e.active limit 1), u.email::text)
  from public.clinic_memberships m join auth.users u on u.id=m.user_id
  where m.clinic_id=p_clinic and public.clinicos_is_practitioner(p_clinic, m.user_id, p_branch)
  order by 2, 1;
end $function$;

create or replace function public.clinicos_set_compensation(p_clinic uuid, p_branch uuid, p_user uuid, p_model text, p_percentage numeric, p_fixed numeric)
 returns uuid language plpgsql security definer set search_path to '' as $function$
declare v_id uuid;
begin
if not exists(select 1 from public.subscription_entitlements s where s.clinic_id=p_clinic and s.status in ('active','trial') and s.expires_at>now()) then raise exception 'subscription inactive: read-only mode' using errcode='42501';end if;
if auth.uid() is null or not exists(select 1 from public.clinic_memberships where clinic_id=p_clinic and user_id=auth.uid() and role='owner' and active) then raise exception 'Not authorized';end if;
if not exists(select 1 from public.branches where id=p_branch and clinic_id=p_clinic)
   or not exists(select 1 from public.clinic_memberships m where m.clinic_id=p_clinic and m.user_id=p_user and m.active
                 and (m.role in ('doctor','medical_manager') or (m.role in ('owner','deputy_owner') and m.practices))) then raise exception 'Doctor or branch unavailable';end if;
if p_model is null or p_percentage::text in ('NaN','Infinity','-Infinity') or p_fixed::text in ('NaN','Infinity','-Infinity') or p_model not in ('fixed','percent','mixed') or coalesce(p_percentage,0)<0 or coalesce(p_percentage,0)>100 or coalesce(p_fixed,0)<0 then raise exception 'Invalid compensation';end if;
if (p_model='fixed' and coalesce(p_fixed,0)<=0) or (p_model='percent' and coalesce(p_percentage,0)<=0) or (p_model='mixed' and (coalesce(p_percentage,0)<=0 or coalesce(p_fixed,0)<=0)) then raise exception 'Missing compensation';end if;
delete from public.clinicos_compensation where clinic_id=p_clinic and branch_id=p_branch and user_id=p_user;
insert into public.clinicos_compensation(clinic_id,branch_id,user_id,model,percentage,fixed_amount) values(p_clinic,p_branch,p_user,p_model,coalesce(p_percentage,0),coalesce(p_fixed,0)) returning id into v_id;
insert into public.clinicos_audit(clinic_id,actor_id,action,entity_type,entity_id) values(p_clinic,auth.uid(),'set_compensation','user',p_user);
return v_id;
end $function$;

create or replace function public.clinicos_record_doctor_earning(p_invoice_item uuid, p_doctor uuid)
 returns numeric language plpgsql security definer set search_path to '' as $function$
declare item public.clinicos_invoice_items%rowtype; invoice public.clinicos_invoices%rowtype;
 config public.clinicos_compensation%rowtype; base numeric; fixed numeric; rate numeric; due numeric;
begin
 select * into item from public.clinicos_invoice_items where id=p_invoice_item;
 if not found or not public.clinicos_can_access_branch(item.clinic_id,item.branch_id,true)
 or not exists(select 1 from public.clinic_memberships where clinic_id=item.clinic_id and user_id=auth.uid() and role='owner' and active)
 then raise exception 'earning recording denied' using errcode='42501';end if;
 select * into invoice from public.clinicos_invoices where id=item.invoice_id for update;
 if invoice.status<>'paid' or item.service_id is null then raise exception 'fully paid service line required' using errcode='22023';end if;
 if not public.clinicos_is_practitioner(item.clinic_id, p_doctor, item.branch_id) then raise exception 'doctor not assigned to branch' using errcode='42501';end if;
 select * into config from public.clinicos_compensation where clinic_id=item.clinic_id and branch_id=item.branch_id and user_id=p_doctor;
 if not found then raise exception 'doctor compensation missing' using errcode='22023';end if;
 base:=item.quantity*item.unit_price;
 fixed:=case when config.model in ('fixed','mixed') then config.fixed_amount*item.quantity else 0 end;
 rate:=case when config.model in ('percent','mixed') then config.percentage else 0 end;
 due:=round(fixed+base*rate/100,2);
 if due<=0 then raise exception 'positive earning required' using errcode='22023';end if;
 insert into public.clinicos_doctor_earnings(invoice_item_id,clinic_id,branch_id,doctor_id,basis,fixed_component,percentage,amount,recorded_by)
 values(item.id,item.clinic_id,item.branch_id,p_doctor,base,fixed,rate,due,auth.uid());
 insert into public.clinicos_audit(clinic_id,actor_id,action,entity_type,entity_id)
 values(item.clinic_id,auth.uid(),'record_doctor_earning','invoice_item',item.id);
 return due;
end $function$;

-- ============ 2) Owner report: what each doctor brought in, his share, paid and still due ============
create or replace function public.clinicos_doctor_earnings_report(p_clinic uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare tz text;
begin
  if not (public.clinicos_is_owner(p_clinic) or public.clinicos_has_perm(p_clinic, 'payroll.manage')) then raise exception 'not permitted' using errcode = '42501'; end if;
  select coalesce(timezone, 'Africa/Cairo') into tz from public.clinicos_clinic_settings where clinic_id = p_clinic;
  return jsonb_build_object(
    'collected', (select coalesce(sum(amount), 0) from public.clinicos_invoice_payments where clinic_id = p_clinic
                  and (created_at at time zone coalesce(tz,'Africa/Cairo'))::date between p_from and p_to),
    'doctors', coalesce((select jsonb_agg(x order by x.revenue desc) from (
      select e.doctor_id, coalesce((select em.full_name from public.clinicos_employees em where em.clinic_id = p_clinic and em.user_id = e.doctor_id limit 1), u.email) as name,
             count(*) services, sum(e.basis) revenue, sum(e.amount) share, sum(e.basis) - sum(e.amount) clinic_share,
             coalesce(sum(e.amount) filter (where e.paid_at is not null), 0) paid,
             coalesce(sum(e.amount) filter (where e.paid_at is null), 0) unpaid,
             (select coalesce(sum(o.amount), 0) from public.clinicos_doctor_earnings o where o.clinic_id = p_clinic and o.doctor_id = e.doctor_id and o.paid_at is null) unpaid_all_time
      from public.clinicos_doctor_earnings e join auth.users u on u.id = e.doctor_id
      where e.clinic_id = p_clinic and (e.recorded_at at time zone coalesce(tz,'Africa/Cairo'))::date between p_from and p_to
      group by e.doctor_id, u.email) x), '[]'::jsonb));
end $$;
revoke execute on function public.clinicos_doctor_earnings_report(uuid, date, date) from public, anon;
grant execute on function public.clinicos_doctor_earnings_report(uuid, date, date) to authenticated;

-- ============ 3) Notifications (in-app bell + web push to phone/computer) ============
create table public.clinicos_user_notifications (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null, title text not null, body text, link text, ref text,
  created_at timestamptz not null default now(), read_at timestamptz, push_sent_at timestamptz
);
create unique index clinicos_user_notifications_dedupe on public.clinicos_user_notifications(user_id, kind, ref) where ref is not null;
create index on public.clinicos_user_notifications(user_id, created_at desc);
create index on public.clinicos_user_notifications(clinic_id);
create index clinicos_user_notifications_unsent on public.clinicos_user_notifications(created_at) where push_sent_at is null;
alter table public.clinicos_user_notifications enable row level security;
create policy own_read on public.clinicos_user_notifications for select to authenticated using (user_id = (select auth.uid()));
revoke insert, update, delete on public.clinicos_user_notifications from anon, authenticated;
revoke select on public.clinicos_user_notifications from anon;

create table public.clinicos_push_subscriptions (
  endpoint text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  p256dh text not null, auth text not null, user_agent text,
  created_at timestamptz not null default now(), last_ok_at timestamptz
);
create index on public.clinicos_push_subscriptions(user_id);
alter table public.clinicos_push_subscriptions enable row level security;
create policy own_read on public.clinicos_push_subscriptions for select to authenticated using (user_id = (select auth.uid()));
revoke insert, update, delete on public.clinicos_push_subscriptions from anon, authenticated;
revoke select on public.clinicos_push_subscriptions from anon;

create or replace function public.clinicos_save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_ua text) returns void
language plpgsql security definer set search_path to '' as $$
begin
  if auth.uid() is null or p_endpoint !~ '^https://' or length(p_endpoint) > 1000 then raise exception 'invalid subscription' using errcode = '22023'; end if;
  insert into public.clinicos_push_subscriptions(endpoint, user_id, p256dh, auth, user_agent) values (p_endpoint, auth.uid(), p_p256dh, p_auth, left(p_ua, 300))
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, user_agent = excluded.user_agent;
end $$;
create or replace function public.clinicos_delete_push_subscription(p_endpoint text) returns void
language sql security definer set search_path to '' as $$ delete from public.clinicos_push_subscriptions where endpoint = p_endpoint and user_id = auth.uid() $$;
create or replace function public.clinicos_mark_notifications_read(p_ids uuid[] default null) returns void
language sql security definer set search_path to '' as $$
  update public.clinicos_user_notifications set read_at = now() where user_id = auth.uid() and read_at is null and (p_ids is null or id = any(p_ids))
$$;
revoke execute on function public.clinicos_save_push_subscription(text, text, text, text) from public, anon;
revoke execute on function public.clinicos_delete_push_subscription(text) from public, anon;
revoke execute on function public.clinicos_mark_notifications_read(uuid[]) from public, anon;
grant execute on function public.clinicos_save_push_subscription(text, text, text, text) to authenticated;
grant execute on function public.clinicos_delete_push_subscription(text) to authenticated;
grant execute on function public.clinicos_mark_notifications_read(uuid[]) to authenticated;

-- does a given user (not the caller) hold a permission?
create or replace function public.clinicos_user_has_perm(p_clinic uuid, p_user uuid, p_perm text) returns boolean
language sql stable security definer set search_path to '' as $$
  select exists(select 1 from public.clinic_memberships m where m.clinic_id = p_clinic and m.user_id = p_user and m.active
    and (m.role = 'owner' or coalesce((select o.granted from public.clinicos_member_permissions o where o.clinic_id = m.clinic_id and o.user_id = m.user_id and o.permission = p_perm),
                                      exists(select 1 from public.clinicos_role_permissions rp where rp.role = m.role and rp.permission = p_perm))))
$$;
revoke execute on function public.clinicos_user_has_perm(uuid, uuid, text) from public, anon, authenticated;

create or replace function public.clinicos_notify(p_clinic uuid, p_user uuid, p_kind text, p_title text, p_body text, p_link text, p_ref text) returns void
language sql security definer set search_path to '' as $$
  insert into public.clinicos_user_notifications(clinic_id, user_id, kind, title, body, link, ref) values (p_clinic, p_user, p_kind, p_title, p_body, p_link, p_ref)
  on conflict do nothing
$$;
revoke execute on function public.clinicos_notify(uuid, uuid, text, text, text, text, text) from public, anon, authenticated;

create or replace function public.clinicos_notify_perm(p_clinic uuid, p_branch uuid, p_perm text, p_except uuid, p_kind text, p_title text, p_body text, p_link text, p_ref text) returns void
language plpgsql security definer set search_path to '' as $$
declare u uuid;
begin
  for u in select m.user_id from public.clinic_memberships m where m.clinic_id = p_clinic and m.active and m.user_id is distinct from p_except
           and public.clinicos_user_has_perm(p_clinic, m.user_id, p_perm)
           and (p_branch is null or m.role in ('owner','deputy_owner') or exists(select 1 from public.branch_access b where b.clinic_id = p_clinic and b.user_id = m.user_id and b.branch_id = p_branch)) loop
    perform public.clinicos_notify(p_clinic, u, p_kind, p_title, p_body, p_link, p_ref);
  end loop;
end $$;
revoke execute on function public.clinicos_notify_perm(uuid, uuid, text, uuid, text, text, text, text, text) from public, anon, authenticated;

create or replace function public.clinicos_fmt_time(p_clinic uuid, p_ts timestamptz) returns text
language sql stable security definer set search_path to '' as $$
  select to_char(p_ts at time zone coalesce((select timezone from public.clinicos_clinic_settings where clinic_id = p_clinic), 'Africa/Cairo'), 'DD/MM HH12:MI ') ||
         case when extract(hour from p_ts at time zone coalesce((select timezone from public.clinicos_clinic_settings where clinic_id = p_clinic), 'Africa/Cairo')) < 12 then 'ص' else 'م' end
$$;

-- a) new online booking
create or replace function public.clinicos_trg_notify_booking() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
  perform public.clinicos_notify_perm(new.clinic_id, new.branch_id, 'appointments.write', null, 'booking', '🌐 حجز أونلاين جديد',
    new.full_name || ' — ' || public.clinicos_fmt_time(new.clinic_id, new.requested_start), '#/appointments', new.id::text);
  return new;
end $$;
create trigger clinicos_notify_booking after insert on public.clinicos_booking_requests for each row execute function public.clinicos_trg_notify_booking();

-- b) appointment booked / moved for a doctor
create or replace function public.clinicos_trg_notify_appointment() returns trigger
language plpgsql security definer set search_path to '' as $$
declare pname text;
begin
  if new.doctor_id is null or new.status in ('cancelled','canceled') then return new; end if;
  if tg_op = 'UPDATE' and new.doctor_id is not distinct from old.doctor_id and new.starts_at = old.starts_at then return new; end if;
  if new.doctor_id = auth.uid() then return new; end if;
  select full_name into pname from public.patients where id = new.patient_id;
  perform public.clinicos_notify(new.clinic_id, new.doctor_id, case when tg_op = 'INSERT' then 'appt_new' else 'appt_moved' end,
    case when tg_op = 'INSERT' then '📅 موعد جديد' else '🔁 موعد اتعدّل' end,
    coalesce(pname, 'مريض') || ' — ' || public.clinicos_fmt_time(new.clinic_id, new.starts_at),
    '#/appointments?date=' || to_char(new.starts_at at time zone 'Africa/Cairo', 'YYYY-MM-DD'), new.id::text || '@' || extract(epoch from new.starts_at)::bigint);
  return new;
end $$;
create trigger clinicos_notify_appointment after insert or update of doctor_id, starts_at on public.clinicos_appointments for each row execute function public.clinicos_trg_notify_appointment();

-- c) staff requests: leave / permissions and join requests
create or replace function public.clinicos_trg_notify_leave() returns trigger
language plpgsql security definer set search_path to '' as $$
declare ename text; kinds jsonb := '{"annual":"إجازة اعتيادية","sick":"إجازة مرضية","casual":"إجازة عارضة","unpaid":"إجازة بدون أجر","other":"إجازة","late_permission":"إذن تأخير","early_permission":"إذن انصراف مبكر"}';
begin
  select full_name into ename from public.clinicos_employees where id = new.employee_id;
  perform public.clinicos_notify_perm(new.clinic_id, null, 'attendance.manage', new.requested_by, 'leave', '🌴 طلب ' || coalesce(kinds->>new.kind, 'إجازة'),
    coalesce(ename, '') || ' — ' || to_char(new.starts_on, 'DD/MM') || case when new.ends_on <> new.starts_on then ' إلى ' || to_char(new.ends_on, 'DD/MM') else '' end,
    '#/hr', new.id::text);
  return new;
end $$;
create trigger clinicos_notify_leave after insert on public.clinicos_leave_requests for each row when (new.status = 'pending') execute function public.clinicos_trg_notify_leave();

create or replace function public.clinicos_trg_notify_join() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
  perform public.clinicos_notify_perm(new.clinic_id, null, 'staff.manage', new.user_id, 'join', '👥 طلب انضمام جديد',
    coalesce(new.full_name, '') || coalesce(' — ' || new.job_title, ''), '#/staff', new.id::text);
  return new;
end $$;
create trigger clinicos_notify_join after insert on public.clinicos_join_requests for each row execute function public.clinicos_trg_notify_join();

-- d) late/overtime items waiting for the owner: compute core usable by the scheduler
create or replace function public.clinicos_hr_compute_core(p_clinic uuid, p_from date, p_to date) returns integer
language plpgsql security definer set search_path to '' as $$
declare s public.clinicos_clinic_settings%rowtype; e record; a record; d date; tz text; shift_min numeric; mv numeric; n int := 0;
  late int; early int; ot int; first_day date; t date;
  excused_late boolean; excused_early boolean; on_leave boolean;
begin
  if p_to < p_from or p_to - p_from > 62 then raise exception 'invalid period' using errcode = '22023'; end if;
  select * into s from public.clinicos_clinic_settings where clinic_id = p_clinic;
  tz := coalesce(s.timezone, 'Africa/Cairo');
  t := (now() at time zone tz)::date;
  for e in select * from public.clinicos_employees where clinic_id = p_clinic and active and coalesce(base_salary, 0) > 0
             and shift_start is not null and shift_end is not null and shift_end > shift_start loop
    shift_min := extract(epoch from (e.shift_end - e.shift_start)) / 60;
    mv := e.base_salary / (s.hr_month_days * shift_min);
    for a in select * from public.clinicos_attendance where employee_id = e.id and work_date between p_from and p_to loop
      if a.status in ('leave','holiday','absent') or a.check_in is null then continue; end if;
      select exists(select 1 from public.clinicos_leave_requests l where l.employee_id = e.id and l.status = 'approved'
                    and a.work_date between l.starts_on and l.ends_on and l.kind in ('late_permission','annual','sick','casual','other','unpaid')) into excused_late;
      select exists(select 1 from public.clinicos_leave_requests l where l.employee_id = e.id and l.status = 'approved'
                    and a.work_date between l.starts_on and l.ends_on and l.kind in ('early_permission','annual','sick','casual','other','unpaid')) into excused_early;
      late := case when excused_late then 0 else greatest(0, (extract(epoch from ((a.check_in at time zone tz)::time - e.shift_start)) / 60)::int - coalesce(e.grace_minutes, 0)) end;
      early := 0; ot := 0;
      if a.check_out is not null then
        early := case when excused_early then 0 else greatest(0, (extract(epoch from (e.shift_end - (a.check_out at time zone tz)::time)) / 60)::int - coalesce(e.grace_minutes, 0)) end;
        ot := greatest(0, (extract(epoch from ((a.check_out at time zone tz)::time - e.shift_end)) / 60)::int);
        if ot < s.hr_overtime_min_minutes then ot := 0; end if;
      end if;
      perform public.clinicos_hr_upsert_adj(p_clinic, e.id, a.id, a.work_date, 'late', late, round(late * mv * s.hr_late_factor, 2));
      perform public.clinicos_hr_upsert_adj(p_clinic, e.id, a.id, a.work_date, 'early', early, round(early * mv * s.hr_early_factor, 2));
      perform public.clinicos_hr_upsert_adj(p_clinic, e.id, a.id, a.work_date, 'overtime', ot, round(ot * mv * s.hr_overtime_factor, 2));
      n := n + (late > 0)::int + (early > 0)::int + (ot > 0)::int;
    end loop;
    if s.hr_absence_deduct and e.user_id is not null then
      select min(work_date) into first_day from public.clinicos_attendance where employee_id = e.id and method = 'self';
      if first_day is not null then
        for d in select g::date from generate_series(greatest(p_from, first_day, coalesce(e.hire_date, p_from)), least(p_to, t - 1), interval '1 day') g loop
          if not (extract(dow from d)::int = any(coalesce(s.work_days, array[0,1,2,3,4,6]))) then continue; end if;
          if exists(select 1 from public.clinicos_attendance x where x.employee_id = e.id and x.work_date = d) then continue; end if;
          select exists(select 1 from public.clinicos_leave_requests l where l.employee_id = e.id and l.status = 'approved'
                        and d between l.starts_on and l.ends_on and l.kind in ('annual','sick','casual','other','unpaid')) into on_leave;
          if on_leave then continue; end if;
          perform public.clinicos_hr_upsert_adj(p_clinic, e.id, null, d, 'absence', shift_min::int, round(shift_min * mv, 2));
          n := n + 1;
        end loop;
      end if;
    end if;
  end loop;
  return n;
end $$;
revoke execute on function public.clinicos_hr_compute_core(uuid, date, date) from public, anon, authenticated;

create or replace function public.clinicos_hr_compute(p_clinic uuid, p_from date, p_to date) returns integer
language plpgsql security definer set search_path to '' as $$
begin
  if not (public.clinicos_has_perm(p_clinic, 'payroll.manage') or public.clinicos_has_perm(p_clinic, 'attendance.manage')) then
    raise exception 'not permitted' using errcode = '42501'; end if;
  return public.clinicos_hr_compute_core(p_clinic, p_from, p_to);
end $$;

create or replace function public.clinicos_hr_daily_notify() returns integer
language plpgsql security definer set search_path to '' as $$
declare c record; today date; n int; tot int := 0;
begin
  for c in select s.clinic_id, coalesce(s.timezone, 'Africa/Cairo') tz from public.clinicos_clinic_settings s
           where 'hr' = any(public.clinicos_clinic_modules_effective(s.clinic_id))
             and exists(select 1 from public.subscription_entitlements e where e.clinic_id = s.clinic_id and e.status in ('active','trial') and e.expires_at > now()) loop
    today := (now() at time zone c.tz)::date;
    perform public.clinicos_hr_compute_core(c.clinic_id, date_trunc('month', today)::date, today);
    select count(*) into n from public.clinicos_attendance_adjustments where clinic_id = c.clinic_id and status = 'pending';
    if n > 0 then
      perform public.clinicos_notify_perm(c.clinic_id, null, 'payroll.manage', null, 'hr_pending', '⏱️ خصومات وإضافي في انتظار قرارك',
        n || ' بند (تأخير / انصراف مبكر / غياب / إضافي) محتاج تأكيد أو إلغاء', '#/hr', to_char(today, 'YYYY-MM-DD'));
      tot := tot + 1;
    end if;
  end loop;
  return tot;
end $$;
revoke execute on function public.clinicos_hr_daily_notify() from public, anon, authenticated;

-- e) remind the doctor ~30 minutes before each appointment (run every minute)
create or replace function public.clinicos_appointment_soon_notify() returns integer
language plpgsql security definer set search_path to '' as $$
declare a record; n int := 0;
begin
  for a in select ap.*, p.full_name pname from public.clinicos_appointments ap left join public.patients p on p.id = ap.patient_id
           where ap.doctor_id is not null and ap.status not in ('cancelled','canceled','completed','no_show','checked_in')
             and ap.starts_at between now() + interval '25 minutes' and now() + interval '35 minutes' loop
    perform public.clinicos_notify(a.clinic_id, a.doctor_id, 'appt_soon', '⏰ موعدك بعد نص ساعة',
      coalesce(a.pname, 'مريض') || ' — ' || public.clinicos_fmt_time(a.clinic_id, a.starts_at), '#/appointments', a.id::text || '@' || extract(epoch from a.starts_at)::bigint);
    n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function public.clinicos_appointment_soon_notify() from public, anon, authenticated;
