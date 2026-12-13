-- Visit services recorded by the doctor -> priced invoice lines with discount, contract-or-patient per line,
-- automatic doctor commission when the invoice is fully paid, contract accounting notes + required-documents checklist.

-- ---------- invoice lines ----------
alter table public.clinicos_invoice_items
  add column performed_by uuid references auth.users(id),
  add column list_price numeric(12,2) check (list_price >= 0),
  add column discount_amount numeric(12,2) not null default 0 check (discount_amount >= 0),
  add column discount_note text check (length(discount_note) <= 200),
  add column coverage_id uuid references public.clinicos_patient_coverages(id),
  add column added_by uuid references auth.users(id),
  add column added_at timestamptz default now();
create index on public.clinicos_invoice_items(performed_by);
create index on public.clinicos_invoice_items(coverage_id);
create index on public.clinicos_invoice_items(added_by);
alter table public.clinicos_doctor_earnings add column auto boolean not null default false;

-- ---------- contracts: accounting method + documents checklist ----------
alter table public.clinicos_payer_contracts
  add column accounting_method text check (length(accounting_method) <= 2000),
  add column requires_preauth boolean not null default false;

create table public.clinicos_contract_documents (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  contract_id uuid not null references public.clinicos_payer_contracts(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 160),
  required boolean not null default true,
  sort int not null default 0,
  created_at timestamptz not null default now()
);
create index on public.clinicos_contract_documents(contract_id);
create index on public.clinicos_contract_documents(clinic_id);
alter table public.clinicos_contract_documents enable row level security;
create policy docs_read on public.clinicos_contract_documents for select to authenticated
  using (public.clinicos_has_perm(clinic_id, 'insurance.manage') or public.clinicos_has_perm(clinic_id, 'billing.read') or public.clinicos_has_perm(clinic_id, 'claims.manage'));
create policy docs_insert on public.clinicos_contract_documents for insert to authenticated
  with check (public.clinicos_has_perm(clinic_id, 'insurance.manage') and public.clinicos_clinic_writable(clinic_id)
              and exists(select 1 from public.clinicos_payer_contracts c where c.id = contract_id and c.clinic_id = clinicos_contract_documents.clinic_id));
create policy docs_update on public.clinicos_contract_documents for update to authenticated
  using (public.clinicos_has_perm(clinic_id, 'insurance.manage') and public.clinicos_clinic_writable(clinic_id))
  with check (public.clinicos_has_perm(clinic_id, 'insurance.manage'));
create policy docs_delete on public.clinicos_contract_documents for delete to authenticated
  using (public.clinicos_has_perm(clinic_id, 'insurance.manage') and public.clinicos_clinic_writable(clinic_id));
revoke all on public.clinicos_contract_documents from anon;

create table public.clinicos_invoice_document_checks (
  invoice_id uuid not null references public.clinicos_invoices(id) on delete cascade,
  document_id uuid not null references public.clinicos_contract_documents(id) on delete cascade,
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  checked_by uuid not null references auth.users(id),
  checked_at timestamptz not null default now(),
  primary key (invoice_id, document_id)
);
create index on public.clinicos_invoice_document_checks(document_id);
create index on public.clinicos_invoice_document_checks(clinic_id);
create index on public.clinicos_invoice_document_checks(checked_by);
alter table public.clinicos_invoice_document_checks enable row level security;
create policy checks_read on public.clinicos_invoice_document_checks for select to authenticated
  using (public.clinicos_has_perm(clinic_id, 'billing.read') or public.clinicos_has_perm(clinic_id, 'claims.manage'));
revoke insert, update, delete on public.clinicos_invoice_document_checks from anon, authenticated;
revoke select on public.clinicos_invoice_document_checks from anon;

-- ---------- helpers ----------
create or replace function public.clinicos_active_coverage(p_patient uuid) returns uuid
language sql stable security definer set search_path to '' as $$
  select pc.id from public.clinicos_patient_coverages pc join public.clinicos_payer_contracts ct on ct.id = pc.contract_id
  where pc.patient_id = p_patient and pc.active and pc.valid_from <= current_date and (pc.valid_to is null or pc.valid_to >= current_date)
    and ct.status = 'active' and ct.starts_on <= current_date and (ct.ends_on is null or ct.ends_on >= current_date)
  order by pc.created_at desc limit 1
$$;
revoke execute on function public.clinicos_active_coverage(uuid) from public, anon, authenticated;

create or replace function public.clinicos_service_covered(p_coverage uuid, p_service uuid) returns boolean
language sql stable security definer set search_path to '' as $$
  select p_coverage is not null and not coalesce((select cs.excluded from public.clinicos_payer_contract_services cs
    join public.clinicos_patient_coverages pc on pc.contract_id = cs.contract_id where pc.id = p_coverage and cs.service_id = p_service), false)
$$;
revoke execute on function public.clinicos_service_covered(uuid, uuid) from public, anon, authenticated;

-- the patient's open (draft) invoice in its branch, created on demand
create or replace function public.clinicos_open_patient_invoice(p_patient uuid) returns uuid
language plpgsql security definer set search_path to '' as $$
declare p record; v uuid;
begin
  select id, clinic_id, branch_id into p from public.patients where id = p_patient;
  select id into v from public.clinicos_invoices where patient_id = p.id and branch_id = p.branch_id and status = 'draft' order by number desc limit 1 for update;
  if v is null then
    insert into public.clinicos_invoices(clinic_id, branch_id, patient_id, number, status)
    values (p.clinic_id, p.branch_id, p.id, 'INV-' || to_char(now() at time zone 'Africa/Cairo', 'YYMMDD') || '-' || upper(substr(md5(random()::text), 1, 5)), 'draft')
    returning id into v;
  end if;
  return v;
end $$;
revoke execute on function public.clinicos_open_patient_invoice(uuid) from public, anon, authenticated;

-- ---------- doctor (or reception) records a performed service ----------
create or replace function public.clinicos_add_visit_service(p_patient uuid, p_service uuid, p_quantity numeric default 1,
  p_discount_percent numeric default null, p_discount_amount numeric default null, p_discount_note text default null,
  p_on_contract boolean default null, p_tooth text default null, p_doctor uuid default null) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare p record; svc record; inv uuid; cov uuid; perf uuid; qty numeric := coalesce(p_quantity, 1); gross numeric; disc numeric; unit numeric; item uuid;
begin
  select id, clinic_id, branch_id into p from public.patients where id = p_patient;
  if p.id is null or not public.clinicos_can_access_branch(p.clinic_id, p.branch_id, true)
     or not (public.clinicos_has_perm(p.clinic_id, 'clinical.write') or public.clinicos_has_perm(p.clinic_id, 'billing.write'))
     or not public.clinicos_patient_visible(p.clinic_id, p.id) then raise exception 'not permitted' using errcode = '42501'; end if;
  if qty <= 0 or qty > 100 then raise exception 'invalid quantity' using errcode = '22023'; end if;
  select s.name, bp.price into svc from public.clinicos_branch_service_prices bp join public.clinicos_services s on s.id = bp.service_id and s.active
   where bp.branch_id = p.branch_id and bp.service_id = p_service;
  if svc.name is null then raise exception 'service not priced for invoice branch' using errcode = '22023'; end if;
  gross := round(svc.price * qty, 2);
  disc := coalesce(p_discount_amount, round(gross * coalesce(p_discount_percent, 0) / 100, 2), 0);
  if disc < 0 or disc > gross or coalesce(p_discount_percent, 0) not between 0 and 100 then raise exception 'invalid discount' using errcode = '22023'; end if;
  unit := round((gross - disc) / qty, 2); disc := gross - unit * qty;
  -- contract or patient
  if coalesce(p_on_contract, true) then cov := public.clinicos_active_coverage(p.id); end if;
  if p_on_contract and cov is null then raise exception 'no active contract' using errcode = '22023'; end if;
  if p_on_contract is null and not public.clinicos_service_covered(cov, p_service) then cov := null; end if;
  -- who performed it
  perf := coalesce(p_doctor, case when public.clinicos_is_practitioner(p.clinic_id, auth.uid(), p.branch_id) then auth.uid() end);
  if p_doctor is not null and not public.clinicos_is_practitioner(p.clinic_id, p_doctor, p.branch_id) then raise exception 'doctor not assigned to branch' using errcode = '22023'; end if;
  inv := public.clinicos_open_patient_invoice(p.id);
  insert into public.clinicos_invoice_items(clinic_id, branch_id, invoice_id, description, quantity, unit_price, service_id, performed_by, list_price, discount_amount, discount_note, coverage_id, added_by)
  values (p.clinic_id, p.branch_id, inv, svc.name || coalesce(' - سن ' || nullif(btrim(p_tooth), ''), ''), qty, unit, p_service, perf, svc.price, disc, nullif(btrim(p_discount_note), ''), cov, auth.uid())
  returning id into item;
  perform public.clinicos_log_audit(p.clinic_id, p.branch_id, 'visit.service_added', 'invoice_item', item,
    jsonb_build_object('service', svc.name, 'list', svc.price, 'qty', qty, 'discount', disc, 'contract', cov is not null));
  return jsonb_build_object('item', item, 'invoice', inv, 'list_price', svc.price, 'discount', disc, 'net', unit * qty, 'on_contract', cov is not null);
end $$;
revoke execute on function public.clinicos_add_visit_service(uuid, uuid, numeric, numeric, numeric, text, boolean, text, uuid) from public, anon;
grant execute on function public.clinicos_add_visit_service(uuid, uuid, numeric, numeric, numeric, text, boolean, text, uuid) to authenticated;

-- edit a line on an open invoice: discount, contract/patient, doctor
create or replace function public.clinicos_update_visit_item(p_item uuid, p_discount_amount numeric default null, p_discount_note text default null,
  p_on_contract boolean default null, p_doctor uuid default null) returns void
language plpgsql security definer set search_path to '' as $$
declare it public.clinicos_invoice_items%rowtype; inv record; gross numeric; unit numeric; disc numeric; cov uuid;
begin
  select * into it from public.clinicos_invoice_items where id = p_item for update;
  select * into inv from public.clinicos_invoices where id = it.invoice_id;
  if it.id is null or not public.clinicos_can_access_branch(it.clinic_id, it.branch_id, true)
     or not (public.clinicos_has_perm(it.clinic_id, 'billing.write') or (it.added_by = auth.uid() and public.clinicos_has_perm(it.clinic_id, 'clinical.write')))
  then raise exception 'not permitted' using errcode = '42501'; end if;
  if inv.status <> 'draft' then raise exception 'invoice items locked after issuance' using errcode = '22023'; end if;
  if p_discount_amount is not null then
    gross := round(coalesce(it.list_price, it.unit_price) * it.quantity, 2);
    if p_discount_amount < 0 or p_discount_amount > gross then raise exception 'invalid discount' using errcode = '22023'; end if;
    unit := round((gross - p_discount_amount) / it.quantity, 2); disc := gross - unit * it.quantity;
    update public.clinicos_invoice_items set list_price = coalesce(list_price, unit_price), unit_price = unit, discount_amount = disc,
      discount_note = coalesce(nullif(btrim(p_discount_note), ''), discount_note) where id = it.id;
  end if;
  if p_on_contract is not null then
    cov := case when p_on_contract then public.clinicos_active_coverage(inv.patient_id) end;
    if p_on_contract and cov is null then raise exception 'no active contract' using errcode = '22023'; end if;
    update public.clinicos_invoice_items set coverage_id = cov where id = it.id;
  end if;
  if p_doctor is not null then
    if not public.clinicos_is_practitioner(it.clinic_id, p_doctor, it.branch_id) then raise exception 'doctor not assigned to branch' using errcode = '22023'; end if;
    update public.clinicos_invoice_items set performed_by = p_doctor where id = it.id;
  end if;
  perform public.clinicos_log_audit(it.clinic_id, it.branch_id, 'visit.service_updated', 'invoice_item', it.id,
    jsonb_build_object('discount', p_discount_amount, 'on_contract', p_on_contract, 'doctor', p_doctor));
end $$;
revoke execute on function public.clinicos_update_visit_item(uuid, numeric, text, boolean, uuid) from public, anon;
grant execute on function public.clinicos_update_visit_item(uuid, numeric, text, boolean, uuid) to authenticated;

create or replace function public.clinicos_remove_visit_item(p_item uuid) returns void
language plpgsql security definer set search_path to '' as $$
declare it public.clinicos_invoice_items%rowtype;
begin
  select * into it from public.clinicos_invoice_items where id = p_item;
  if it.id is null or not public.clinicos_can_access_branch(it.clinic_id, it.branch_id, true)
     or not (public.clinicos_has_perm(it.clinic_id, 'billing.write') or (it.added_by = auth.uid() and public.clinicos_has_perm(it.clinic_id, 'clinical.write')))
  then raise exception 'not permitted' using errcode = '42501'; end if;
  if exists(select 1 from public.clinicos_treatment_plan_items where invoice_item_id = it.id) then raise exception 'linked to a treatment plan item' using errcode = '22023'; end if;
  delete from public.clinicos_invoice_items where id = it.id;   -- the items guard refuses this unless the invoice is still a draft
  perform public.clinicos_log_audit(it.clinic_id, it.branch_id, 'visit.service_removed', 'invoice_item', it.id, jsonb_build_object('description', it.description));
end $$;
revoke execute on function public.clinicos_remove_visit_item(uuid) from public, anon;
grant execute on function public.clinicos_remove_visit_item(uuid) to authenticated;

-- what is open on this patient's file (for the doctor, who cannot read invoices)
create or replace function public.clinicos_patient_open_charges(p_patient uuid)
returns table(item_id uuid, invoice_id uuid, description text, quantity numeric, list_price numeric, discount_amount numeric, discount_note text,
              net numeric, on_contract boolean, payer_name text, doctor_name text, added_at timestamptz, mine boolean)
language sql stable security definer set search_path to '' as $$
  select it.id, it.invoice_id, it.description, it.quantity, coalesce(it.list_price, it.unit_price), it.discount_amount, it.discount_note,
         it.quantity * it.unit_price, it.coverage_id is not null, py.name,
         coalesce((select e.full_name from public.clinicos_employees e where e.clinic_id = it.clinic_id and e.user_id = it.performed_by limit 1), (select u.email::text from auth.users u where u.id = it.performed_by)),
         it.added_at, it.added_by = auth.uid()
  from public.clinicos_invoice_items it
  join public.clinicos_invoices i on i.id = it.invoice_id and i.status = 'draft'
  join public.patients p on p.id = i.patient_id
  left join public.clinicos_patient_coverages pc on pc.id = it.coverage_id
  left join public.clinicos_payer_contracts ct on ct.id = pc.contract_id
  left join public.clinicos_payers py on py.id = ct.payer_id
  where i.patient_id = p_patient and public.clinicos_can_access_branch(p.clinic_id, p.branch_id, false)
    and (public.clinicos_has_perm(p.clinic_id, 'clinical.read') or public.clinicos_has_perm(p.clinic_id, 'billing.read'))
    and public.clinicos_patient_visible(p.clinic_id, p.id)
  order by it.added_at
$$;
revoke execute on function public.clinicos_patient_open_charges(uuid) from public, anon;
grant execute on function public.clinicos_patient_open_charges(uuid) to authenticated;

-- ---------- coverage estimate: only lines marked "on contract" (legacy invoices without marks: all lines) ----------
create or replace function public.clinicos_invoice_coverage_estimate(p_invoice uuid, p_coverage uuid)
 returns jsonb language plpgsql stable security definer set search_path to '' as $function$
declare inv record; cov record; ct record; v_total numeric := 0; v_covered numeric := 0; it record; cs record; used numeric; marked boolean;
begin
 select * into inv from public.clinicos_invoices where id=p_invoice;
 select * into cov from public.clinicos_patient_coverages where id=p_coverage;
 if inv.id is null or cov.id is null or cov.patient_id<>inv.patient_id or not (public.clinicos_has_perm(inv.clinic_id,'claims.manage') or public.clinicos_has_perm(inv.clinic_id,'billing.read'))
  then raise exception 'coverage estimate not permitted' using errcode='42501'; end if;
 select * into ct from public.clinicos_payer_contracts where id=cov.contract_id;
 select exists(select 1 from public.clinicos_invoice_items where invoice_id=p_invoice and coverage_id is not null) into marked;
 for it in select * from public.clinicos_invoice_items where invoice_id=p_invoice loop
  v_total := v_total + it.quantity*it.unit_price;
  if marked and it.coverage_id is distinct from p_coverage then continue; end if;
  select * into cs from public.clinicos_payer_contract_services where contract_id=ct.id and service_id=it.service_id;
  if not coalesce(cs.excluded,false) then
   v_covered := v_covered + round(it.quantity*coalesce(cs.contract_price,it.unit_price)*(1-ct.discount_percent/100)*coalesce(cs.coverage_percent,ct.default_coverage_percent)/100,2);
  end if;
 end loop;
 if ct.annual_limit_per_patient is not null then
  select coalesce(sum(coalesce(approved_amount,claimed_amount)),0) into used from public.clinicos_claims
   where coverage_id=p_coverage and status not in ('rejected','cancelled') and created_at>=date_trunc('year',now());
  v_covered := least(v_covered, greatest(ct.annual_limit_per_patient-used,0));
 end if;
 v_covered := least(v_covered, v_total);
 return jsonb_build_object('invoice_total',v_total,'payer_share',v_covered,'patient_share',v_total-v_covered,
  'contract_active', ct.status='active' and ct.starts_on<=current_date and (ct.ends_on is null or ct.ends_on>=current_date)
   and cov.active and cov.valid_from<=current_date and (cov.valid_to is null or cov.valid_to>=current_date));
end $function$;

-- ---------- required documents: tick per invoice, enforced before a claim ----------
create or replace function public.clinicos_set_invoice_document(p_invoice uuid, p_document uuid, p_checked boolean) returns void
language plpgsql security definer set search_path to '' as $$
declare inv record; doc record;
begin
  select * into inv from public.clinicos_invoices where id = p_invoice;
  select * into doc from public.clinicos_contract_documents where id = p_document;
  if inv.id is null or doc.id is null or doc.clinic_id <> inv.clinic_id or not public.clinicos_can_access_branch(inv.clinic_id, inv.branch_id, true)
     or not (public.clinicos_has_perm(inv.clinic_id, 'billing.write') or public.clinicos_has_perm(inv.clinic_id, 'claims.manage'))
  then raise exception 'not permitted' using errcode = '42501'; end if;
  if p_checked then
    insert into public.clinicos_invoice_document_checks(invoice_id, document_id, clinic_id, checked_by) values (inv.id, doc.id, inv.clinic_id, auth.uid()) on conflict do nothing;
  else
    delete from public.clinicos_invoice_document_checks where invoice_id = inv.id and document_id = doc.id;
  end if;
end $$;
revoke execute on function public.clinicos_set_invoice_document(uuid, uuid, boolean) from public, anon;
grant execute on function public.clinicos_set_invoice_document(uuid, uuid, boolean) to authenticated;

create or replace function public.clinicos_create_claim(p_invoice uuid, p_coverage uuid, p_preauth text default null)
 returns uuid language plpgsql security definer set search_path to '' as $function$
declare inv record; cov record; est jsonb; v uuid; num bigint; missing text; ctr record;
begin
 select * into inv from public.clinicos_invoices where id=p_invoice;
 select * into cov from public.clinicos_patient_coverages where id=p_coverage;
 if inv.id is null or cov.id is null or not public.clinicos_can_access_branch(inv.clinic_id,inv.branch_id,true) or not public.clinicos_has_perm(inv.clinic_id,'claims.manage')
  then raise exception 'claim not permitted' using errcode='42501'; end if;
 if inv.status not in ('issued','part_paid','paid') then raise exception 'invoice must be issued first' using errcode='22023'; end if;
 select * into ctr from public.clinicos_payer_contracts where id = cov.contract_id;
 if ctr.requires_preauth and nullif(btrim(p_preauth),'') is null then raise exception 'preauthorization number required' using errcode='22023'; end if;
 select string_agg(d.name, '، ' order by d.sort, d.name) into missing from public.clinicos_contract_documents d
  where d.contract_id = cov.contract_id and d.required
    and not exists(select 1 from public.clinicos_invoice_document_checks c where c.invoice_id = p_invoice and c.document_id = d.id);
 if missing is not null then raise exception 'missing contract documents: %', missing using errcode='22023'; end if;
 est := public.clinicos_invoice_coverage_estimate(p_invoice,p_coverage);
 if not (est->>'contract_active')::boolean then raise exception 'contract or coverage not active' using errcode='22023'; end if;
 if (est->>'payer_share')::numeric<=0 then raise exception 'nothing covered by this contract' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtext('claim_no:'||inv.clinic_id::text));
 select coalesce(max(claim_number),0)+1 into num from public.clinicos_claims where clinic_id=inv.clinic_id;
 insert into public.clinicos_claims(clinic_id,branch_id,payer_id,contract_id,coverage_id,patient_id,invoice_id,claim_number,claimed_amount,preauth_number,created_by)
 select inv.clinic_id,inv.branch_id,ct.payer_id,ct.id,cov.id,inv.patient_id,inv.id,num,(est->>'payer_share')::numeric,nullif(btrim(p_preauth),''),auth.uid()
 from public.clinicos_payer_contracts ct where ct.id=cov.contract_id returning id into v;
 perform public.clinicos_log_audit(inv.clinic_id,inv.branch_id,'claim.created','claim',v,est);
 return v;
end $function$;

-- ---------- patient type at registration / switch to clinic patient ----------
create or replace function public.clinicos_link_patient_contract(p_patient uuid, p_contract uuid, p_member text default null, p_relation text default 'self', p_valid_to date default null)
returns uuid language plpgsql security definer set search_path to '' as $$
declare p record; v uuid;
begin
  select id, clinic_id, branch_id into p from public.patients where id = p_patient;
  if p.id is null or not public.clinicos_can_access_branch(p.clinic_id, p.branch_id, true)
     or not (public.clinicos_has_perm(p.clinic_id, 'patients.write') or public.clinicos_has_perm(p.clinic_id, 'insurance.manage'))
  then raise exception 'not permitted' using errcode = '42501'; end if;
  if not exists(select 1 from public.clinicos_payer_contracts where id = p_contract and clinic_id = p.clinic_id and status = 'active') then raise exception 'contract or coverage not active' using errcode = '22023'; end if;
  update public.clinicos_patient_coverages set active = false, valid_to = least(coalesce(valid_to, current_date), current_date) where patient_id = p.id and active;
  insert into public.clinicos_patient_coverages(clinic_id, patient_id, contract_id, member_number, relation, valid_from, valid_to)
  values (p.clinic_id, p.id, p_contract, nullif(btrim(p_member), ''), coalesce(nullif(p_relation, ''), 'self'), current_date, p_valid_to) returning id into v;
  perform public.clinicos_log_audit(p.clinic_id, p.branch_id, 'patient.contract_linked', 'patient', p.id, jsonb_build_object('contract', p_contract));
  return v;
end $$;
create or replace function public.clinicos_make_clinic_patient(p_patient uuid) returns void
language plpgsql security definer set search_path to '' as $$
declare p record;
begin
  select id, clinic_id, branch_id into p from public.patients where id = p_patient;
  if p.id is null or not public.clinicos_can_access_branch(p.clinic_id, p.branch_id, true)
     or not (public.clinicos_has_perm(p.clinic_id, 'patients.write') or public.clinicos_has_perm(p.clinic_id, 'insurance.manage'))
  then raise exception 'not permitted' using errcode = '42501'; end if;
  update public.clinicos_patient_coverages set active = false, valid_to = least(coalesce(valid_to, current_date), current_date) where patient_id = p.id and active;
  update public.clinicos_invoice_items it set coverage_id = null from public.clinicos_invoices i
   where i.id = it.invoice_id and i.patient_id = p.id and i.status = 'draft' and it.coverage_id is not null;
  perform public.clinicos_log_audit(p.clinic_id, p.branch_id, 'patient.made_clinic_patient', 'patient', p.id, '{}'::jsonb);
end $$;
create or replace function public.clinicos_patient_payer(p_patient uuid) returns jsonb
language sql stable security definer set search_path to '' as $$
  select coalesce((select jsonb_build_object('coverage_id', pc.id, 'payer', py.name, 'contract_id', ct.id, 'coverage_percent', ct.default_coverage_percent,
                   'member_number', pc.member_number, 'requires_preauth', ct.requires_preauth)
    from public.clinicos_patient_coverages pc join public.clinicos_payer_contracts ct on ct.id = pc.contract_id join public.clinicos_payers py on py.id = ct.payer_id
    where pc.id = public.clinicos_active_coverage(p_patient)
      and exists(select 1 from public.patients p where p.id = p_patient and public.clinicos_can_access_branch(p.clinic_id, p.branch_id, false))), 'null'::jsonb)
$$;
revoke execute on function public.clinicos_link_patient_contract(uuid, uuid, text, text, date) from public, anon;
revoke execute on function public.clinicos_make_clinic_patient(uuid) from public, anon;
revoke execute on function public.clinicos_patient_payer(uuid) from public, anon;
grant execute on function public.clinicos_link_patient_contract(uuid, uuid, text, text, date) to authenticated;
grant execute on function public.clinicos_make_clinic_patient(uuid) to authenticated;
grant execute on function public.clinicos_patient_payer(uuid) to authenticated;

-- active contracts list for the registration form (reception has no insurance.manage)
create or replace function public.clinicos_contract_choices(p_clinic uuid) returns table(contract_id uuid, label text, coverage_percent numeric)
language sql stable security definer set search_path to '' as $$
  select ct.id, py.name || coalesce(' — ' || ct.reference, ''), ct.default_coverage_percent
  from public.clinicos_payer_contracts ct join public.clinicos_payers py on py.id = ct.payer_id
  where ct.clinic_id = p_clinic and ct.status = 'active' and ct.starts_on <= current_date and (ct.ends_on is null or ct.ends_on >= current_date)
    and exists(select 1 from public.clinic_memberships m where m.clinic_id = p_clinic and m.user_id = auth.uid() and m.active)
  order by 2
$$;
revoke execute on function public.clinicos_contract_choices(uuid) from public, anon;
grant execute on function public.clinicos_contract_choices(uuid) to authenticated;

-- ---------- treatment plan completion keeps price/discount/doctor on the invoice line ----------
create or replace function public.clinicos_complete_plan_item(p_item uuid, p_invoice uuid default null)
 returns uuid language plpgsql security definer set search_path to '' as $function$
declare i public.clinicos_treatment_plan_items%rowtype; v_inv public.clinicos_invoices%rowtype; v_line uuid; doc uuid; cov uuid;
begin
 select * into i from public.clinicos_treatment_plan_items where id=p_item for update;
 if not found or not public.clinicos_can_access_branch(i.clinic_id,i.branch_id,true) or not public.clinicos_has_perm(i.clinic_id,'treatment_plans.write')
  then raise exception 'treatment plan access denied' using errcode='42501'; end if;
 if i.status in ('done','cancelled') then raise exception 'item already closed' using errcode='22023'; end if;
 if not exists(select 1 from public.clinicos_treatment_plans where id=i.plan_id and status in ('accepted','in_progress'))
  then raise exception 'plan must be accepted before treatment' using errcode='22023'; end if;
 if p_invoice is not null then
  select * into v_inv from public.clinicos_invoices where id=p_invoice;
  if not found or v_inv.patient_id<>i.patient_id or v_inv.branch_id<>i.branch_id or v_inv.status<>'draft' then raise exception 'invoice must be a draft for the same patient and branch' using errcode='22023'; end if;
  if not public.clinicos_has_perm(i.clinic_id,'billing.write') then raise exception 'billing not permitted' using errcode='42501'; end if;
  v_line := public.clinicos_add_invoice_item(p_invoice, i.description || coalesce(' - سن '||i.tooth,''), i.quantity, round((i.quantity*i.unit_price-i.discount)/i.quantity,2));
  select coalesce(t.doctor_id, case when public.clinicos_is_practitioner(i.clinic_id, auth.uid(), i.branch_id) then auth.uid() end) into doc from public.clinicos_treatment_plans t where t.id = i.plan_id;
  cov := public.clinicos_active_coverage(i.patient_id);
  if not public.clinicos_service_covered(cov, i.service_id) then cov := null; end if;
  update public.clinicos_invoice_items set service_id=i.service_id, list_price=i.unit_price, discount_amount=round(i.quantity*i.unit_price,2)-quantity*unit_price,
    performed_by=doc, coverage_id=cov, added_by=auth.uid() where id=v_line;
 end if;
 update public.clinicos_treatment_plan_items set status='done', completed_by=auth.uid(), completed_at=now(), invoice_item_id=v_line where id=p_item;
 update public.clinicos_treatment_plans set status='in_progress' where id=i.plan_id and status='accepted';
 perform public.clinicos_log_audit(i.clinic_id,i.branch_id,'treatment_plan.item_done','treatment_plan_item',p_item,jsonb_build_object('invoice_item',v_line));
 return v_line;
end $function$;

-- ---------- automatic doctor commission once the invoice is fully paid ----------
create or replace function public.clinicos_trg_auto_commission() returns trigger
language plpgsql security definer set search_path to '' as $$
declare it record; cfg public.clinicos_compensation%rowtype; base numeric; fixed numeric; rate numeric; due numeric;
begin
  if new.status = 'paid' and old.status is distinct from 'paid' then
    for it in select * from public.clinicos_invoice_items x where x.invoice_id = new.id and x.performed_by is not null and x.service_id is not null
              and not exists(select 1 from public.clinicos_doctor_earnings e where e.invoice_item_id = x.id) loop
      select * into cfg from public.clinicos_compensation where clinic_id = it.clinic_id and branch_id = it.branch_id and user_id = it.performed_by;
      if cfg.id is null then continue; end if;
      base := it.quantity * it.unit_price;
      fixed := case when cfg.model in ('fixed','mixed') then cfg.fixed_amount * it.quantity else 0 end;
      rate := case when cfg.model in ('percent','mixed') then cfg.percentage else 0 end;
      due := round(fixed + base * rate / 100, 2);
      if due <= 0 then continue; end if;
      insert into public.clinicos_doctor_earnings(invoice_item_id, clinic_id, branch_id, doctor_id, basis, fixed_component, percentage, amount, recorded_by, auto)
      values (it.id, it.clinic_id, it.branch_id, it.performed_by, base, fixed, rate, due, coalesce(auth.uid(), it.performed_by), true);
    end loop;
  elsif old.status = 'paid' and new.status is distinct from 'paid' then
    delete from public.clinicos_doctor_earnings e using public.clinicos_invoice_items x
     where x.id = e.invoice_item_id and x.invoice_id = new.id and e.auto and e.paid_at is null;
  end if;
  return new;
end $$;
create trigger clinicos_auto_commission after update of status on public.clinicos_invoices for each row execute function public.clinicos_trg_auto_commission();

-- ---------- a paid claim is recorded as an "insurance" payment on the invoice (closes it, fires commission) ----------
create or replace function public.clinicos_trg_claim_paid() returns trigger
language plpgsql security definer set search_path to '' as $$
declare v_total numeric; v_paid numeric; amt numeric; st text;
begin
  if new.status = 'paid' and old.status is distinct from 'paid' and coalesce(new.paid_amount, 0) > 0 then
    select status into st from public.clinicos_invoices where id = new.invoice_id for update;
    if st not in ('issued','part_paid') then return new; end if;
    select coalesce(sum(quantity*unit_price),0) into v_total from public.clinicos_invoice_items where invoice_id = new.invoice_id;
    select coalesce(sum(amount),0) into v_paid from public.clinicos_net_invoice_payments where invoice_id = new.invoice_id;
    amt := least(new.paid_amount, v_total - v_paid);
    if amt <= 0 then return new; end if;
    insert into public.clinicos_invoice_payments(clinic_id, branch_id, invoice_id, amount, method, reference)
    values (new.clinic_id, new.branch_id, new.invoice_id, amt, 'insurance', 'CLAIM-' || new.claim_number || ' ' || coalesce(new.payment_reference, ''));
    update public.clinicos_invoices set status = case when v_paid + amt >= v_total then 'paid' else 'part_paid' end where id = new.invoice_id;
  end if;
  return new;
end $$;
create trigger clinicos_claim_paid after update of status on public.clinicos_claims for each row execute function public.clinicos_trg_claim_paid();
