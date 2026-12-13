-- Web push delivery: key storage (written only by the push-send edge function), claiming unsent notifications, the scheduler tick.
create table public.clinicos_push_keys (id int primary key check (id = 1), public_key text not null, private_key text not null, created_at timestamptz not null default now());
alter table public.clinicos_push_keys enable row level security;   -- no policies: only the service role (edge function) can touch it
revoke all on public.clinicos_push_keys from anon, authenticated;

create or replace function public.clinicos_push_public_key() returns text
language sql stable security definer set search_path to '' as $$ select public_key from public.clinicos_push_keys where id = 1 $$;
revoke execute on function public.clinicos_push_public_key() from public, anon;
grant execute on function public.clinicos_push_public_key() to authenticated;

-- claim a batch of unsent notifications (called by the edge function with the service role)
create or replace function public.clinicos_claim_push(p_limit int default 300)
returns table(id uuid, user_id uuid, title text, body text, link text)
language sql security definer set search_path to '' as $$
  update public.clinicos_user_notifications n set push_sent_at = now()
  where n.id in (select x.id from public.clinicos_user_notifications x where x.push_sent_at is null and x.created_at > now() - interval '2 hours'
                 order by x.created_at limit p_limit for update skip locked)
  returning n.id, n.user_id, n.title, n.body, n.link
$$;
revoke execute on function public.clinicos_claim_push(int) from public, anon, authenticated;
grant execute on function public.clinicos_claim_push(int) to service_role;

-- online booking: reception and owners only (doctors get "new appointment" once it is confirmed with them)
create or replace function public.clinicos_trg_notify_booking() returns trigger
language plpgsql security definer set search_path to '' as $$
declare u uuid;
begin
  for u in select m.user_id from public.clinic_memberships m where m.clinic_id = new.clinic_id and m.active and m.role not in ('doctor','medical_manager')
           and public.clinicos_user_has_perm(new.clinic_id, m.user_id, 'appointments.write')
           and (m.role in ('owner','deputy_owner') or exists(select 1 from public.branch_access b where b.clinic_id = new.clinic_id and b.user_id = m.user_id and b.branch_id = new.branch_id)) loop
    perform public.clinicos_notify(new.clinic_id, u, 'booking', '🌐 حجز أونلاين جديد',
      new.full_name || ' — ' || public.clinicos_fmt_time(new.clinic_id, new.requested_start), '#/appointments', new.id::text);
  end loop;
  return new;
end $$;

-- every minute: appointment reminders, then wake the push sender if anything is waiting for someone with a device
create or replace function public.clinicos_notify_tick(p_url text) returns void
language plpgsql security definer set search_path to '' as $$
begin
  perform public.clinicos_appointment_soon_notify();
  update public.clinicos_user_notifications n set push_sent_at = now()
   where n.push_sent_at is null and not exists(select 1 from public.clinicos_push_subscriptions s where s.user_id = n.user_id);
  if exists(select 1 from public.clinicos_user_notifications where push_sent_at is null and created_at > now() - interval '2 hours') then
    perform net.http_post(url := p_url, body := '{}'::jsonb, headers := '{"Content-Type":"application/json"}'::jsonb, timeout_milliseconds := 20000);
  end if;
end $$;
revoke execute on function public.clinicos_notify_tick(text) from public, anon, authenticated;

-- production scheduler (applied with execute_sql on naavtpfmnsvikvatiqxa):
-- select cron.schedule('clinicos-notify-tick', '* * * * *', $$select public.clinicos_notify_tick('https://naavtpfmnsvikvatiqxa.supabase.co/functions/v1/push-send')$$);
-- select cron.schedule('clinicos-hr-daily', '0 19 * * *', $$select public.clinicos_hr_daily_notify()$$);   -- 21:00 Cairo
