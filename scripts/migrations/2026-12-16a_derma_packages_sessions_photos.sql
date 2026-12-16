-- Dermatology & aesthetics: session packages, aesthetic session records (laser/injection + face/body map), before/after photos.

insert into public.clinicos_modules(code,label_ar,description,sort,core) values
 ('packages','باكدج الجلسات','بيع باكدجات جلسات وخصمها جلسة جلسة',55,false),
 ('aesthetic','جلسات التجميل','سجل جلسة الليزر/الحقن وخريطة الوش والجسم',56,false),
 ('photos','صور قبل وبعد','صور المريض مقسّمة بالمنطقة والتاريخ',57,false)
on conflict (code) do update set label_ar=excluded.label_ar, description=excluded.description, sort=excluded.sort;

update public.clinicos_products set modules = (select array_agg(distinct m) from unnest(modules || array['packages','aesthetic','photos']) m)
 where code='derma';

insert into public.clinicos_permissions(code,label_ar,category,module) values
 ('packages.manage','إعداد الباكدجات (الأسماء والأسعار وعدد الجلسات)','finance','packages'),
 ('packages.sell','بيع وإلغاء باكدج للمريض','finance','packages'),
 ('packages.use','خصم جلسة من باكدج المريض','clinical','packages'),
 ('aesthetic.write','تسجيل جلسات الليزر والحقن','clinical','aesthetic')
on conflict (code) do update set label_ar=excluded.label_ar, category=excluded.category, module=excluded.module;

insert into public.clinicos_role_permissions(role,permission)
select r, p from (values
 ('deputy_owner','packages.manage'),('manager','packages.manage'),('branch_manager','packages.manage'),
 ('deputy_owner','packages.sell'),('manager','packages.sell'),('branch_manager','packages.sell'),('receptionist','packages.sell'),('accountant','packages.sell'),
 ('deputy_owner','packages.use'),('medical_manager','packages.use'),('doctor','packages.use'),('receptionist','packages.use'),('branch_manager','packages.use'),('manager','packages.use'),('staff','packages.use'),
 ('deputy_owner','aesthetic.write'),('medical_manager','aesthetic.write'),('doctor','aesthetic.write'),('staff','aesthetic.write')) v(r,p)
where not exists(select 1 from public.clinicos_role_permissions x where x.role=v.r and x.permission=v.p);

-- catalog
create table if not exists public.clinicos_packages (
 id uuid primary key default gen_random_uuid(),
 clinic_id uuid not null references public.clinics(id) on delete cascade,
 name text not null check (length(btrim(name)) between 1 and 120),
 service_id uuid references public.clinicos_services(id) on delete set null,
 sessions int not null check (sessions between 1 and 100),
 price numeric(12,2) not null check (price >= 0),
 valid_days int check (valid_days is null or valid_days between 1 and 3650),
 interval_days int check (interval_days is null or interval_days between 1 and 365),
 active boolean not null default true,
 created_at timestamptz not null default now());
alter table public.clinicos_packages enable row level security;
drop policy if exists pk_read on public.clinicos_packages;
create policy pk_read on public.clinicos_packages for select to authenticated using (
 exists(select 1 from public.clinic_memberships m where m.clinic_id=clinicos_packages.clinic_id and m.user_id=(select auth.uid()) and m.active));
drop policy if exists pk_ins on public.clinicos_packages;
create policy pk_ins on public.clinicos_packages for insert to authenticated with check (public.clinicos_has_perm(clinic_id,'packages.manage') and public.clinicos_clinic_writable(clinic_id));
drop policy if exists pk_upd on public.clinicos_packages;
create policy pk_upd on public.clinicos_packages for update to authenticated using (public.clinicos_has_perm(clinic_id,'packages.manage')) with check (public.clinicos_has_perm(clinic_id,'packages.manage') and public.clinicos_clinic_writable(clinic_id));
grant select, insert, update on public.clinicos_packages to authenticated;

-- sold packages
create table if not exists public.clinicos_patient_packages (
 id uuid primary key default gen_random_uuid(),
 clinic_id uuid not null, branch_id uuid not null, patient_id uuid not null,
 package_id uuid references public.clinicos_packages(id) on delete set null,
 name text not null, service_id uuid references public.clinicos_services(id) on delete set null,
 sessions_total int not null check (sessions_total between 1 and 100),
 sessions_used int not null default 0 check (sessions_used >= 0),
 price numeric(12,2) not null, discount numeric(12,2) not null default 0,
 invoice_item_id uuid, sold_by uuid references auth.users(id), doctor_id uuid,
 sold_at timestamptz not null default now(), expires_on date,
 status text not null default 'active' check (status in ('active','completed','cancelled')),
 cancel_reason text, cancelled_at timestamptz, cancelled_by uuid,
 foreign key (patient_id, clinic_id, branch_id) references public.patients(id, clinic_id, branch_id),
 check (sessions_used <= sessions_total));
create index if not exists clinicos_pp_patient on public.clinicos_patient_packages(patient_id);
alter table public.clinicos_patient_packages enable row level security;
drop policy if exists pp_read on public.clinicos_patient_packages;
create policy pp_read on public.clinicos_patient_packages for select to authenticated using (
 public.clinicos_can_access_branch(clinic_id, branch_id, false) and public.clinicos_patient_visible(clinic_id, patient_id)
 and (public.clinicos_has_perm(clinic_id,'packages.use') or public.clinicos_has_perm(clinic_id,'packages.sell') or public.clinicos_has_perm(clinic_id,'billing.read')));
grant select on public.clinicos_patient_packages to authenticated;

-- aesthetic session records
create table if not exists public.clinicos_aesthetic_sessions (
 id uuid primary key default gen_random_uuid(),
 clinic_id uuid not null, branch_id uuid not null, patient_id uuid not null,
 doctor_id uuid, performed_at timestamptz not null default now(),
 kind text not null default 'laser' check (kind in ('laser','injection','peel','skin','hair','other')),
 area text, device text, shots int check (shots is null or shots >= 0), fluence text, spot_size text, pulse text,
 skin_type text check (skin_type is null or skin_type in ('I','II','III','IV','V','VI')),
 product text, lot_number text, units numeric check (units is null or units >= 0),
 map_points jsonb not null default '[]'::jsonb check (jsonb_typeof(map_points)='array'),
 reaction text, notes text, patient_package_id uuid references public.clinicos_patient_packages(id) on delete set null,
 created_by uuid references auth.users(id), created_at timestamptz not null default now(),
 voided_at timestamptz, voided_by uuid, void_reason text,
 foreign key (patient_id, clinic_id, branch_id) references public.patients(id, clinic_id, branch_id));
create index if not exists clinicos_as_patient on public.clinicos_aesthetic_sessions(patient_id, performed_at desc);
alter table public.clinicos_aesthetic_sessions enable row level security;
drop policy if exists as_read on public.clinicos_aesthetic_sessions;
create policy as_read on public.clinicos_aesthetic_sessions for select to authenticated using (
 public.clinicos_can_access_branch(clinic_id, branch_id, false) and public.clinicos_patient_visible(clinic_id, patient_id)
 and (public.clinicos_has_perm(clinic_id,'clinical.read') or public.clinicos_has_perm(clinic_id,'aesthetic.write')));
grant select on public.clinicos_aesthetic_sessions to authenticated;

create table if not exists public.clinicos_package_usages (
 id uuid primary key default gen_random_uuid(),
 clinic_id uuid not null, patient_package_id uuid not null references public.clinicos_patient_packages(id) on delete cascade,
 aesthetic_session_id uuid references public.clinicos_aesthetic_sessions(id) on delete set null,
 used_at timestamptz not null default now(), used_by uuid references auth.users(id), note text,
 reversed_at timestamptz, reversed_by uuid, reverse_reason text);
create index if not exists clinicos_pu_pp on public.clinicos_package_usages(patient_package_id);
alter table public.clinicos_package_usages enable row level security;
drop policy if exists pu_read on public.clinicos_package_usages;
create policy pu_read on public.clinicos_package_usages for select to authenticated using (
 exists(select 1 from public.clinicos_patient_packages pp where pp.id=patient_package_id));
grant select on public.clinicos_package_usages to authenticated;

-- photo tags on patient files
alter table public.clinicos_patient_files add column if not exists photo_stage text check (photo_stage is null or photo_stage in ('before','after','progress'));
alter table public.clinicos_patient_files add column if not exists body_area text;
alter table public.clinicos_patient_files add column if not exists aesthetic_session_id uuid references public.clinicos_aesthetic_sessions(id) on delete set null;
alter table public.clinicos_patient_files add column if not exists taken_on date;

-- ===== RPCs =====
create or replace function public.clinicos_sell_package(p_patient uuid, p_package uuid, p_discount numeric default 0, p_doctor uuid default null)
returns uuid language plpgsql security definer set search_path to '' as $$
declare p record; k record; inv uuid; item uuid; v_id uuid; disc numeric := coalesce(p_discount,0);
begin
 select id, clinic_id, branch_id into p from public.patients where id=p_patient;
 if p.id is null or not public.clinicos_can_access_branch(p.clinic_id,p.branch_id,true) or not public.clinicos_has_perm(p.clinic_id,'packages.sell')
  or not public.clinicos_patient_visible(p.clinic_id,p.id) or not public.clinicos_clinic_writable(p.clinic_id) then raise exception 'packages not permitted' using errcode='42501'; end if;
 select * into k from public.clinicos_packages where id=p_package and clinic_id=p.clinic_id and active;
 if k.id is null then raise exception 'package not found' using errcode='22023'; end if;
 if disc < 0 or disc > k.price then raise exception 'invalid discount' using errcode='22023'; end if;
 if p_doctor is not null and not public.clinicos_is_practitioner(p.clinic_id,p_doctor,p.branch_id) then raise exception 'doctor not assigned to branch' using errcode='22023'; end if;
 inv := public.clinicos_open_patient_invoice(p.id);
 insert into public.clinicos_invoice_items(clinic_id,branch_id,invoice_id,description,quantity,unit_price,service_id,performed_by,list_price,discount_amount,discount_note,added_by)
 values(p.clinic_id,p.branch_id,inv,'باكدج: '||k.name||' ('||k.sessions||' جلسات)',1,k.price-disc,null,p_doctor,k.price,disc,case when disc>0 then 'خصم باكدج' end,auth.uid())
 returning id into item;
 insert into public.clinicos_patient_packages(clinic_id,branch_id,patient_id,package_id,name,service_id,sessions_total,price,discount,invoice_item_id,sold_by,doctor_id,expires_on)
 values(p.clinic_id,p.branch_id,p.id,k.id,k.name,k.service_id,k.sessions,k.price,disc,item,auth.uid(),p_doctor,
  case when k.valid_days is not null then (now() at time zone 'Africa/Cairo')::date + k.valid_days end)
 returning id into v_id;
 perform public.clinicos_log_audit(p.clinic_id,p.branch_id,'package.sold','patient_package',v_id,jsonb_build_object('name',k.name,'price',k.price,'discount',disc));
 return v_id;
end $$;

create or replace function public.clinicos_use_package_session(p_pp uuid, p_session uuid default null, p_note text default null)
returns integer language plpgsql security definer set search_path to '' as $$
declare pp record; v_left int;
begin
 select * into pp from public.clinicos_patient_packages where id=p_pp for update;
 if pp.id is null or not public.clinicos_can_access_branch(pp.clinic_id,pp.branch_id,true) or not public.clinicos_has_perm(pp.clinic_id,'packages.use')
  or not public.clinicos_patient_visible(pp.clinic_id,pp.patient_id) or not public.clinicos_clinic_writable(pp.clinic_id) then raise exception 'packages not permitted' using errcode='42501'; end if;
 if pp.status <> 'active' then raise exception 'package not active' using errcode='22023'; end if;
 if pp.expires_on is not null and pp.expires_on < (now() at time zone 'Africa/Cairo')::date then raise exception 'package expired' using errcode='22023'; end if;
 if pp.sessions_used >= pp.sessions_total then raise exception 'no sessions left' using errcode='22023'; end if;
 if p_session is not null and not exists(select 1 from public.clinicos_aesthetic_sessions where id=p_session and patient_id=pp.patient_id) then raise exception 'session not found' using errcode='22023'; end if;
 insert into public.clinicos_package_usages(clinic_id,patient_package_id,aesthetic_session_id,used_by,note) values(pp.clinic_id,pp.id,p_session,auth.uid(),nullif(btrim(p_note),''));
 update public.clinicos_patient_packages set sessions_used=sessions_used+1, status=case when sessions_used+1>=sessions_total then 'completed' else status end where id=pp.id;
 if p_session is not null then update public.clinicos_aesthetic_sessions set patient_package_id=pp.id where id=p_session; end if;
 v_left := pp.sessions_total - pp.sessions_used - 1;
 perform public.clinicos_log_audit(pp.clinic_id,pp.branch_id,'package.session_used','patient_package',pp.id,jsonb_build_object('left',v_left));
 return v_left;
end $$;

create or replace function public.clinicos_reverse_package_usage(p_usage uuid, p_reason text)
returns void language plpgsql security definer set search_path to '' as $$
declare u record; pp record;
begin
 select * into u from public.clinicos_package_usages where id=p_usage;
 if u.id is null then raise exception 'not found' using errcode='22023'; end if;
 select * into pp from public.clinicos_patient_packages where id=u.patient_package_id for update;
 if not public.clinicos_can_access_branch(pp.clinic_id,pp.branch_id,true) or not public.clinicos_has_perm(pp.clinic_id,'packages.sell') then raise exception 'packages not permitted' using errcode='42501'; end if;
 if nullif(btrim(p_reason),'') is null then raise exception 'reason required' using errcode='22023'; end if;
 if u.reversed_at is not null then raise exception 'already reversed' using errcode='22023'; end if;
 if pp.status='cancelled' then raise exception 'package not active' using errcode='22023'; end if;
 update public.clinicos_package_usages set reversed_at=now(), reversed_by=auth.uid(), reverse_reason=btrim(p_reason) where id=u.id;
 update public.clinicos_patient_packages set sessions_used=sessions_used-1, status='active' where id=pp.id;
 perform public.clinicos_log_audit(pp.clinic_id,pp.branch_id,'package.usage_reversed','patient_package',pp.id,null,btrim(p_reason));
end $$;

create or replace function public.clinicos_cancel_patient_package(p_pp uuid, p_reason text)
returns numeric language plpgsql security definer set search_path to '' as $$
declare pp record; v_rem numeric;
begin
 select * into pp from public.clinicos_patient_packages where id=p_pp for update;
 if pp.id is null or not public.clinicos_can_access_branch(pp.clinic_id,pp.branch_id,true) or not public.clinicos_has_perm(pp.clinic_id,'packages.sell') then raise exception 'packages not permitted' using errcode='42501'; end if;
 if nullif(btrim(p_reason),'') is null then raise exception 'reason required' using errcode='22023'; end if;
 if pp.status='cancelled' then raise exception 'package not active' using errcode='22023'; end if;
 v_rem := round((pp.price-pp.discount) * (pp.sessions_total-pp.sessions_used) / pp.sessions_total, 2);
 update public.clinicos_patient_packages set status='cancelled', cancel_reason=btrim(p_reason), cancelled_at=now(), cancelled_by=auth.uid() where id=pp.id;
 perform public.clinicos_log_audit(pp.clinic_id,pp.branch_id,'package.cancelled','patient_package',pp.id,jsonb_build_object('remaining_value',v_rem),btrim(p_reason));
 return v_rem;
end $$;

create or replace function public.clinicos_save_aesthetic_session(p_patient uuid, p_data jsonb, p_session uuid default null, p_use_package uuid default null)
returns uuid language plpgsql security definer set search_path to '' as $$
declare p record; v_id uuid := p_session; d jsonb := coalesce(p_data,'{}'::jsonb); v_doc uuid; v_st text;
begin
 select id, clinic_id, branch_id into p from public.patients where id=p_patient;
 if p.id is null or not public.clinicos_can_access_branch(p.clinic_id,p.branch_id,true) or not public.clinicos_has_perm(p.clinic_id,'aesthetic.write')
  or not public.clinicos_patient_visible(p.clinic_id,p.id) or not public.clinicos_clinic_writable(p.clinic_id) then raise exception 'aesthetic not permitted' using errcode='42501'; end if;
 v_doc := nullif(d->>'doctor_id','')::uuid;
 if v_doc is null and public.clinicos_is_practitioner(p.clinic_id, auth.uid(), p.branch_id) then v_doc := auth.uid(); end if;
 if v_doc is not null and not public.clinicos_is_practitioner(p.clinic_id,v_doc,p.branch_id) then raise exception 'doctor not assigned to branch' using errcode='22023'; end if;
 v_st := nullif(d->>'skin_type','');
 if jsonb_typeof(coalesce(d->'map_points','[]'::jsonb))<>'array' then raise exception 'invalid map' using errcode='22023'; end if;
 if v_id is null then
  insert into public.clinicos_aesthetic_sessions(clinic_id,branch_id,patient_id,doctor_id,performed_at,kind,area,device,shots,fluence,spot_size,pulse,skin_type,product,lot_number,units,map_points,reaction,notes,created_by)
  values(p.clinic_id,p.branch_id,p.id,v_doc,coalesce(nullif(d->>'performed_at','')::timestamptz,now()),coalesce(nullif(d->>'kind',''),'laser'),
   nullif(btrim(d->>'area'),''),nullif(btrim(d->>'device'),''),nullif(d->>'shots','')::int,nullif(btrim(d->>'fluence'),''),nullif(btrim(d->>'spot_size'),''),nullif(btrim(d->>'pulse'),''),
   v_st,nullif(btrim(d->>'product'),''),nullif(btrim(d->>'lot_number'),''),nullif(d->>'units','')::numeric,coalesce(d->'map_points','[]'::jsonb),
   nullif(btrim(d->>'reaction'),''),nullif(btrim(d->>'notes'),''),auth.uid())
  returning id into v_id;
  perform public.clinicos_log_audit(p.clinic_id,p.branch_id,'aesthetic.session_saved','aesthetic_session',v_id,jsonb_build_object('kind',d->>'kind','area',d->>'area'));
  if p_use_package is not null then perform public.clinicos_use_package_session(p_use_package, v_id, null); end if;
 else
  update public.clinicos_aesthetic_sessions set doctor_id=v_doc, kind=coalesce(nullif(d->>'kind',''),kind),
   area=nullif(btrim(d->>'area'),''), device=nullif(btrim(d->>'device'),''), shots=nullif(d->>'shots','')::int, fluence=nullif(btrim(d->>'fluence'),''),
   spot_size=nullif(btrim(d->>'spot_size'),''), pulse=nullif(btrim(d->>'pulse'),''), skin_type=v_st, product=nullif(btrim(d->>'product'),''),
   lot_number=nullif(btrim(d->>'lot_number'),''), units=nullif(d->>'units','')::numeric, map_points=coalesce(d->'map_points','[]'::jsonb),
   reaction=nullif(btrim(d->>'reaction'),''), notes=nullif(btrim(d->>'notes'),'')
  where id=v_id and patient_id=p.id and voided_at is null;
  if not found then raise exception 'session not found' using errcode='22023'; end if;
  perform public.clinicos_log_audit(p.clinic_id,p.branch_id,'aesthetic.session_edited','aesthetic_session',v_id,null);
 end if;
 return v_id;
end $$;

create or replace function public.clinicos_void_aesthetic_session(p_session uuid, p_reason text)
returns void language plpgsql security definer set search_path to '' as $$
declare s record;
begin
 select * into s from public.clinicos_aesthetic_sessions where id=p_session;
 if s.id is null or not public.clinicos_can_access_branch(s.clinic_id,s.branch_id,true) or not public.clinicos_has_perm(s.clinic_id,'aesthetic.write') then raise exception 'aesthetic not permitted' using errcode='42501'; end if;
 if nullif(btrim(p_reason),'') is null then raise exception 'reason required' using errcode='22023'; end if;
 update public.clinicos_aesthetic_sessions set voided_at=now(), voided_by=auth.uid(), void_reason=btrim(p_reason) where id=s.id and voided_at is null;
 perform public.clinicos_log_audit(s.clinic_id,s.branch_id,'aesthetic.session_voided','aesthetic_session',s.id,null,btrim(p_reason));
end $$;

create or replace function public.clinicos_tag_patient_photo(p_file uuid, p_stage text, p_area text, p_session uuid default null, p_taken date default null)
returns void language plpgsql security definer set search_path to '' as $$
declare f record;
begin
 select * into f from public.clinicos_patient_files where id=p_file and state<>'deleted';
 if f.id is null or not public.clinicos_can_access_branch(f.clinic_id,f.branch_id,true) or not public.clinicos_has_perm(f.clinic_id,'patients.write') then raise exception 'file upload not authorized' using errcode='42501'; end if;
 if p_stage is not null and p_stage not in ('before','after','progress') then raise exception 'invalid stage' using errcode='22023'; end if;
 if p_session is not null and not exists(select 1 from public.clinicos_aesthetic_sessions where id=p_session and patient_id=f.patient_id) then raise exception 'session not found' using errcode='22023'; end if;
 update public.clinicos_patient_files set photo_stage=p_stage, body_area=nullif(btrim(p_area),''), aesthetic_session_id=p_session, taken_on=coalesce(p_taken,(now() at time zone 'Africa/Cairo')::date) where id=f.id;
end $$;

revoke all on function public.clinicos_sell_package(uuid,uuid,numeric,uuid) from public, anon;
revoke all on function public.clinicos_use_package_session(uuid,uuid,text) from public, anon;
revoke all on function public.clinicos_reverse_package_usage(uuid,text) from public, anon;
revoke all on function public.clinicos_cancel_patient_package(uuid,text) from public, anon;
revoke all on function public.clinicos_save_aesthetic_session(uuid,jsonb,uuid,uuid) from public, anon;
revoke all on function public.clinicos_void_aesthetic_session(uuid,text) from public, anon;
revoke all on function public.clinicos_tag_patient_photo(uuid,text,text,uuid,date) from public, anon;
grant execute on function public.clinicos_sell_package(uuid,uuid,numeric,uuid) to authenticated;
grant execute on function public.clinicos_use_package_session(uuid,uuid,text) to authenticated;
grant execute on function public.clinicos_reverse_package_usage(uuid,text) to authenticated;
grant execute on function public.clinicos_cancel_patient_package(uuid,text) to authenticated;
grant execute on function public.clinicos_save_aesthetic_session(uuid,jsonb,uuid,uuid) to authenticated;
grant execute on function public.clinicos_void_aesthetic_session(uuid,text) to authenticated;
grant execute on function public.clinicos_tag_patient_photo(uuid,text,text,uuid,date) to authenticated;

-- a doctor who recorded an aesthetic session keeps seeing that patient
create or replace function public.clinicos_patient_visible(p_clinic uuid, p_patient uuid)
returns boolean language sql stable security definer set search_path to '' as $$
  select not public.clinicos_doctor_scoped(p_clinic)
    or exists(select 1 from public.clinicos_appointments a where a.patient_id = p_patient and a.doctor_id = (select auth.uid()))
    or exists(select 1 from public.clinicos_treatment_plans t where t.patient_id = p_patient and (t.doctor_id = (select auth.uid()) or t.created_by = (select auth.uid())))
    or exists(select 1 from public.clinicos_clinical_notes n where n.patient_id = p_patient and n.author_id = (select auth.uid()))
    or exists(select 1 from public.clinicos_aesthetic_sessions s where s.patient_id = p_patient and s.doctor_id = (select auth.uid()))
    or exists(select 1 from public.patients p where p.id = p_patient and p.created_by = (select auth.uid()))
$$;
