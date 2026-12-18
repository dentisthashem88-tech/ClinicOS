-- 2026-12-19a: bill at the branch where the patient is treated, sequential invoice numbers,
-- per-clinic phone country code, and country-aware WhatsApp numbers (+ optional platform sender).

-- 1) per-clinic phone country code (Egypt 20, Saudi 966, UAE 971 ...)
alter table public.clinicos_clinic_settings add column if not exists phone_country_code text not null default '20';

create or replace function public.clinicos_save_clinic_settings(p_clinic uuid, p_data jsonb)
returns void language plpgsql security definer set search_path to '' as $$
begin
 if not public.clinicos_has_perm(p_clinic,'settings.manage') then raise exception 'settings not permitted' using errcode='42501'; end if;
 if p_data ? 'whatsapp_template_lang' and coalesce(p_data->>'whatsapp_template_lang','') !~ '^[a-z]{2}(_[A-Z]{2})?$' then raise exception 'invalid template language' using errcode='22023'; end if;
 if p_data ? 'currency' and coalesce(p_data->>'currency','') !~ '^[A-Z]{3}$' then raise exception 'invalid currency' using errcode='22023'; end if;
 if p_data ? 'timezone' and not exists(select 1 from pg_catalog.pg_timezone_names where name = p_data->>'timezone') then raise exception 'invalid timezone' using errcode='22023'; end if;
 if p_data ? 'phone_country_code' and coalesce(p_data->>'phone_country_code','') !~ '^[1-9][0-9]{0,3}$' then raise exception 'invalid country code' using errcode='22023'; end if;
 update public.clinicos_clinic_settings set display_name=coalesce(p_data->>'display_name',display_name), phone=coalesce(p_data->>'phone',phone),
  address=coalesce(p_data->>'address',address), currency=coalesce(p_data->>'currency',currency), timezone=coalesce(p_data->>'timezone',timezone),
  phone_country_code=coalesce(p_data->>'phone_country_code',phone_country_code),
  default_appointment_minutes=coalesce((p_data->>'default_appointment_minutes')::int,default_appointment_minutes),
  reminders_enabled=coalesce((p_data->>'reminders_enabled')::boolean,reminders_enabled),
  reminder_hours=case when p_data ? 'reminder_hours' then array(select x::int from jsonb_array_elements_text(p_data->'reminder_hours') x) else reminder_hours end,
  whatsapp_phone_number_id=coalesce(p_data->>'whatsapp_phone_number_id',whatsapp_phone_number_id),
  whatsapp_template_name=coalesce(p_data->>'whatsapp_template_name',whatsapp_template_name),
  whatsapp_template_lang=coalesce(p_data->>'whatsapp_template_lang',whatsapp_template_lang),
  updated_by=auth.uid(), updated_at=now() where clinic_id=p_clinic;
 perform public.clinicos_log_audit(p_clinic,null,'settings.updated','clinic',p_clinic,p_data - 'whatsapp_token');
end $$;

-- 2) sequential invoice numbers per clinic per year: INV-2026-00001
create table if not exists public.clinicos_invoice_counters (
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  yr int not null, last_no int not null default 0, primary key (clinic_id, yr));
alter table public.clinicos_invoice_counters enable row level security;
revoke all on public.clinicos_invoice_counters from anon, authenticated;

create or replace function public.clinicos_next_invoice_number(p_clinic uuid)
returns text language plpgsql security definer set search_path to '' as $$
declare z text; y int; n int;
begin
  select timezone into z from public.clinicos_clinic_settings where clinic_id = p_clinic;
  y := extract(year from now() at time zone coalesce(z, 'Africa/Cairo'))::int;
  insert into public.clinicos_invoice_counters as c (clinic_id, yr, last_no) values (p_clinic, y, 1)
    on conflict (clinic_id, yr) do update set last_no = c.last_no + 1 returning last_no into n;
  return 'INV-' || y || '-' || lpad(n::text, 5, '0');
end $$;
revoke execute on function public.clinicos_next_invoice_number(uuid) from public, anon, authenticated;

-- 3) open draft invoice at the treating branch
drop function if exists public.clinicos_open_patient_invoice(uuid);
create function public.clinicos_open_patient_invoice(p_patient uuid, p_branch uuid default null)
returns uuid language plpgsql security definer set search_path to '' as $$
declare p record; v uuid; br uuid;
begin
  select id, clinic_id, branch_id into p from public.patients where id = p_patient;
  br := coalesce(p_branch, p.branch_id);
  if not exists(select 1 from public.branches where id = br and clinic_id = p.clinic_id) then raise exception 'not permitted' using errcode = '42501'; end if;
  select id into v from public.clinicos_invoices where patient_id = p.id and branch_id = br and status = 'draft' order by number desc limit 1 for update;
  if v is null then
    insert into public.clinicos_invoices(clinic_id, branch_id, patient_id, number, status)
    values (p.clinic_id, br, p.id, public.clinicos_next_invoice_number(p.clinic_id), 'draft') returning id into v;
  end if;
  return v;
end $$;
revoke execute on function public.clinicos_open_patient_invoice(uuid, uuid) from public, anon, authenticated;

-- 4) visit services priced and billed at the branch where the visit happens
drop function if exists public.clinicos_add_visit_service(uuid, uuid, numeric, numeric, numeric, text, boolean, text, uuid);
create function public.clinicos_add_visit_service(p_patient uuid, p_service uuid, p_quantity numeric, p_discount_percent numeric, p_discount_amount numeric,
  p_discount_note text, p_on_contract boolean, p_tooth text, p_doctor uuid, p_branch uuid default null)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare p record; svc record; inv uuid; cov uuid; perf uuid; qty numeric := coalesce(p_quantity, 1); gross numeric; disc numeric; unit numeric; item uuid; br uuid;
begin
  select id, clinic_id, branch_id into p from public.patients where id = p_patient;
  br := coalesce(p_branch, p.branch_id);
  if p.id is null or not public.clinicos_can_access_branch(p.clinic_id, br, true)
     or not (public.clinicos_can_access_branch(p.clinic_id, p.branch_id, true) or p.branch_id = any(public.clinicos_readable_patient_branches()))
     or not (public.clinicos_has_perm(p.clinic_id, 'clinical.write') or public.clinicos_has_perm(p.clinic_id, 'billing.write'))
     or not public.clinicos_patient_visible(p.clinic_id, p.id) then raise exception 'not permitted' using errcode = '42501'; end if;
  if qty <= 0 or qty > 100 then raise exception 'invalid quantity' using errcode = '22023'; end if;
  select s.name, bp.price into svc from public.clinicos_branch_service_prices bp join public.clinicos_services s on s.id = bp.service_id and s.active
   where bp.branch_id = br and bp.service_id = p_service;
  if svc.name is null then raise exception 'service not priced for invoice branch' using errcode = '22023'; end if;
  gross := round(svc.price * qty, 2);
  disc := coalesce(p_discount_amount, round(gross * coalesce(p_discount_percent, 0) / 100, 2), 0);
  if disc < 0 or disc > gross or coalesce(p_discount_percent, 0) not between 0 and 100 then raise exception 'invalid discount' using errcode = '22023'; end if;
  unit := round((gross - disc) / qty, 2); disc := gross - unit * qty;
  if coalesce(p_on_contract, true) then cov := public.clinicos_active_coverage(p.id); end if;
  if p_on_contract and cov is null then raise exception 'no active contract' using errcode = '22023'; end if;
  if p_on_contract is null and not public.clinicos_service_covered(cov, p_service) then cov := null; end if;
  perf := coalesce(p_doctor, case when public.clinicos_is_practitioner(p.clinic_id, auth.uid(), br) then auth.uid() end);
  if p_doctor is not null and not public.clinicos_is_practitioner(p.clinic_id, p_doctor, br) then raise exception 'doctor not assigned to branch' using errcode = '22023'; end if;
  inv := public.clinicos_open_patient_invoice(p.id, br);
  insert into public.clinicos_invoice_items(clinic_id, branch_id, invoice_id, description, quantity, unit_price, service_id, performed_by, list_price, discount_amount, discount_note, coverage_id, added_by)
  values (p.clinic_id, br, inv, svc.name || coalesce(' - سن ' || nullif(btrim(p_tooth), ''), ''), qty, unit, p_service, perf, svc.price, disc, nullif(btrim(p_discount_note), ''), cov, auth.uid())
  returning id into item;
  perform public.clinicos_log_audit(p.clinic_id, br, 'visit.service_added', 'invoice_item', item,
    jsonb_build_object('service', svc.name, 'list', svc.price, 'qty', qty, 'discount', disc, 'contract', cov is not null));
  return jsonb_build_object('item', item, 'invoice', inv, 'list_price', svc.price, 'discount', disc, 'net', unit * qty, 'on_contract', cov is not null);
end $$;
revoke execute on function public.clinicos_add_visit_service(uuid, uuid, numeric, numeric, numeric, text, boolean, text, uuid, uuid) from public, anon;
grant execute on function public.clinicos_add_visit_service(uuid, uuid, numeric, numeric, numeric, text, boolean, text, uuid, uuid) to authenticated;

-- 5) manual invoice: any branch the user works in, server-made sequential number
create or replace function public.clinicos_create_invoice(p_clinic uuid, p_branch uuid, p_patient uuid, p_number text)
returns uuid language plpgsql security definer set search_path to '' as $$
declare v_id uuid; pb uuid;
begin
if auth.uid() is null or not public.clinicos_can_access_branch(p_clinic,p_branch,true) or not exists(select 1 from public.clinic_memberships where clinic_id=p_clinic and user_id=auth.uid() and active and public.clinicos_has_perm(clinic_id,'billing.write')) then raise exception 'invoice access denied' using errcode='42501';end if;
if length(coalesce(p_number,''))>80 then raise exception 'invalid invoice number' using errcode='22023';end if;
select branch_id into pb from public.patients where id=p_patient and clinic_id=p_clinic;
if pb is null or not (public.clinicos_can_access_branch(p_clinic,pb,true) or pb = any(public.clinicos_readable_patient_branches())) or not public.clinicos_patient_visible(p_clinic,p_patient)
 then raise exception 'patient not in branch' using errcode='42501';end if;
insert into public.clinicos_invoices(clinic_id,branch_id,patient_id,number,status)
values(p_clinic,p_branch,p_patient,coalesce(nullif(btrim(p_number),''),public.clinicos_next_invoice_number(p_clinic)),'draft') returning id into v_id;
return v_id;
end $$;

-- 6) patient files can be added at the branch where the patient is seen
create or replace function public.clinicos_begin_patient_file(p_clinic uuid, p_branch uuid, p_patient uuid, p_category text, p_name text, p_mime text, p_size bigint, p_order uuid default null)
returns public.clinicos_patient_files language plpgsql security definer set search_path to '' as $$
declare entry public.clinicos_patient_files%rowtype;new_id uuid:=gen_random_uuid();actor uuid:=auth.uid(); pb uuid;
begin
 if actor is null or not public.clinicos_can_access_branch(p_clinic,p_branch,true)
 or not exists(select 1 from public.clinic_memberships where clinic_id=p_clinic and user_id=actor and active and public.clinicos_has_perm(clinic_id,'patients.write'))
 then raise exception 'file upload not authorized' using errcode='42501';end if;
 select branch_id into pb from public.patients where id=p_patient and clinic_id=p_clinic;
 if pb is null or not (public.clinicos_can_access_branch(p_clinic,pb,true) or pb = any(public.clinicos_readable_patient_branches()))
 then raise exception 'patient unavailable' using errcode='42501';end if;
 if p_category in ('lab','radiology') and not exists(select 1 from public.clinicos_lab_orders
 where id=p_order and clinic_id=p_clinic and patient_id=p_patient
 and order_kind=p_category and status<>'cancelled')
 then raise exception 'matching patient order required' using errcode='22023';end if;
 insert into public.clinicos_patient_files(id,clinic_id,branch_id,patient_id,order_id,category,file_name,mime_type,size_bytes,object_path,created_by)
 values(new_id,p_clinic,p_branch,p_patient,p_order,p_category,trim(p_name),p_mime,p_size,
 p_clinic::text||'/'||p_branch::text||'/'||p_patient::text||'/'||new_id::text,actor) returning * into entry;
 insert into public.clinicos_audit(clinic_id,actor_id,action,entity_type,entity_id) values(p_clinic,actor,'begin_file','patient_file',new_id);
 return entry;
end $$;

-- 7) WhatsApp sender: country-aware numbers; optional shared platform sender for clinics that didn't connect their own
create or replace function public.clinicos_dispatch_messages(p_limit integer default 50)
returns integer language plpgsql security definer set search_path to '' as $$
declare m record; tok text; s public.clinicos_clinic_settings%rowtype; req bigint; n int := 0; payload jsonb; to_num text; cc text;
  phone_id text; tpl text; tpl_lang text; ptok text; pphone text; ptpl text;
begin
 update public.clinicos_message_queue q set
   status = case when r.status_code between 200 and 299 then 'sent' when q.attempts>=3 then 'failed' else 'queued' end,
   sent_at = case when r.status_code between 200 and 299 then now() end,
   provider_ref = case when r.status_code between 200 and 299 then (r.content::jsonb->'messages'->0->>'id') end,
   last_error = case when r.status_code is null or r.status_code not between 200 and 299 then left(coalesce(r.error_msg, r.content),500) end,
   scheduled_for = case when r.status_code is null or r.status_code not between 200 and 299 then now()+interval '10 minutes' else q.scheduled_for end
 from net._http_response r where q.status='sending' and q.request_id=r.id;
 -- shared platform sender (all three secrets must be set in Vault to turn it on)
 select decrypted_secret into ptok from vault.decrypted_secrets where name='whatsapp_token_platform';
 select decrypted_secret into pphone from vault.decrypted_secrets where name='whatsapp_phone_id_platform';
 select decrypted_secret into ptpl from vault.decrypted_secrets where name='whatsapp_template_platform';
 for m in select * from public.clinicos_message_queue where status='queued' and scheduled_for<=now() and channel='whatsapp'
   order by scheduled_for limit p_limit for update skip locked loop
  select * into s from public.clinicos_clinic_settings where clinic_id=m.clinic_id;
  tok := null;
  select decrypted_secret into tok from vault.decrypted_secrets where name='whatsapp_token_'||m.clinic_id::text;
  phone_id := s.whatsapp_phone_number_id; tpl := s.whatsapp_template_name; tpl_lang := s.whatsapp_template_lang;
  if (tok is null or phone_id is null) and m.kind='reminder' and ptok is not null and pphone is not null and ptpl is not null then
    tok := ptok; phone_id := pphone; tpl := ptpl; tpl_lang := 'ar';
  end if;
  if tok is null or phone_id is null then
    if m.kind = 'test' then update public.clinicos_message_queue set status='failed', last_error='WhatsApp not connected: Phone Number ID or token missing' where id=m.id; end if;
    continue;
  end if;
  cc := coalesce(nullif(s.phone_country_code,''),'20');
  to_num := regexp_replace(coalesce(m.to_phone,''),'[^0-9]','','g');
  if to_num like '00%' then to_num := substr(to_num,3);
  elsif to_num like '0%' then to_num := cc || substr(to_num,2);
  elsif length(to_num) <= 10 then to_num := cc || to_num; end if;
  if m.kind = 'test' then
   payload := jsonb_build_object('messaging_product','whatsapp','to',to_num,'type','template','template',
     jsonb_build_object('name','hello_world','language',jsonb_build_object('code','en_US')));
  elsif tpl is not null and m.kind='reminder' then
   payload := jsonb_build_object('messaging_product','whatsapp','to',to_num,'type','template','template',jsonb_build_object('name',tpl,
     'language',jsonb_build_object('code',tpl_lang),'components',jsonb_build_array(jsonb_build_object('type','body','parameters',
     (select jsonb_agg(jsonb_build_object('type','text','text',x)) from jsonb_array_elements_text(m.template_params) x)))));
  else
   payload := jsonb_build_object('messaging_product','whatsapp','to',to_num,'type','text','text',jsonb_build_object('body',m.body));
  end if;
  select net.http_post(url:='https://graph.facebook.com/v20.0/'||phone_id||'/messages', body:=payload,
    headers:=jsonb_build_object('Authorization','Bearer '||tok,'Content-Type','application/json')) into req;
  update public.clinicos_message_queue set status='sending', request_id=req, attempts=attempts+1 where id=m.id;
  n := n+1;
 end loop;
 return n;
end $$;
