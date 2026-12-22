-- Egyptian Tax Authority (ETA) e-invoice for contract claims (B2B: the contract party is the receiver).
-- The document is built here; it is signed on the clinic computer with the eSeal token (local signer)
-- and submitted by the eta-submit edge function with the clinic's ETA API credentials (kept in Vault).

create table if not exists public.clinicos_eta_settings (
 clinic_id uuid primary key references public.clinics(id) on delete cascade,
 enabled boolean not null default false,
 env text not null default 'preprod' check (env in ('preprod','prod')),
 taxpayer_rin text check (taxpayer_rin ~ '^[0-9]{9}$'),
 taxpayer_name text check (length(taxpayer_name) <= 200),
 activity_code text check (activity_code ~ '^[0-9]{4}$'),
 branch_code text not null default '0',
 country text not null default 'EG',
 governate text, region_city text, street text, building_number text,
 signer_url text not null default 'http://localhost:7789',
 has_credentials boolean not null default false,
 updated_by uuid references auth.users(id), updated_at timestamptz not null default now());
alter table public.clinicos_eta_settings enable row level security;
drop policy if exists eta_s_read on public.clinicos_eta_settings;
create policy eta_s_read on public.clinicos_eta_settings for select to authenticated using (
 public.clinicos_has_perm(clinic_id,'settings.manage') or public.clinicos_has_perm(clinic_id,'claims.manage'));
drop policy if exists eta_s_write on public.clinicos_eta_settings;
create policy eta_s_write on public.clinicos_eta_settings for all to authenticated
 using (public.clinicos_has_perm(clinic_id,'settings.manage'))
 with check (public.clinicos_has_perm(clinic_id,'settings.manage') and public.clinicos_clinic_writable(clinic_id));
grant select, insert on public.clinicos_eta_settings to authenticated;
grant update (enabled, env, taxpayer_rin, taxpayer_name, activity_code, branch_code, country, governate, region_city, street, building_number, signer_url, updated_by, updated_at)
 on public.clinicos_eta_settings to authenticated;

-- receiver data of the contract party
alter table public.clinicos_payers add column if not exists tax_rin text check (tax_rin ~ '^[0-9]{9}$');
alter table public.clinicos_payers add column if not exists country text not null default 'EG';
alter table public.clinicos_payers add column if not exists governate text;
alter table public.clinicos_payers add column if not exists region_city text;
alter table public.clinicos_payers add column if not exists street text;
alter table public.clinicos_payers add column if not exists building_number text;

-- item codes registered on the ETA portal (EGS) and the tax of each service
alter table public.clinicos_services add column if not exists eta_item_type text not null default 'EGS' check (eta_item_type in ('EGS','GS1'));
alter table public.clinicos_services add column if not exists eta_item_code text;
alter table public.clinicos_services add column if not exists eta_unit text not null default 'EA';
alter table public.clinicos_services add column if not exists eta_tax_subtype text not null default 'V003';
alter table public.clinicos_services add column if not exists eta_tax_rate numeric(5,2) not null default 0 check (eta_tax_rate between 0 and 100);

create table if not exists public.clinicos_einvoices (
 id uuid primary key default gen_random_uuid(),
 clinic_id uuid not null references public.clinics(id) on delete cascade,
 claim_id uuid not null unique references public.clinicos_claims(id) on delete cascade,
 internal_id text not null,
 env text not null,
 document jsonb not null,
 total numeric(14,2) not null,
 status text not null default 'prepared' check (status in ('prepared','submitted','valid','invalid','rejected','cancelled')),
 submission_uuid text, eta_uuid text, eta_long_id text,
 errors jsonb,
 created_by uuid references auth.users(id), created_at timestamptz not null default now(),
 submitted_at timestamptz, checked_at timestamptz);
alter table public.clinicos_einvoices enable row level security;
drop policy if exists ei_read on public.clinicos_einvoices;
create policy ei_read on public.clinicos_einvoices for select to authenticated using (
 public.clinicos_has_perm(clinic_id,'claims.manage') or public.clinicos_has_perm(clinic_id,'reports.financial'));
grant select on public.clinicos_einvoices to authenticated;

-- store / replace the clinic's ETA API credentials in Vault (never readable from the app)
create or replace function public.clinicos_eta_set_credentials(p_clinic uuid, p_client_id text, p_client_secret text)
returns void language plpgsql security definer set search_path to '' as $$
declare v_name text := 'eta:' || p_clinic::text; v_id uuid; v_secret text;
begin
 if not public.clinicos_has_perm(p_clinic,'settings.manage') then raise exception 'not permitted' using errcode='42501'; end if;
 if coalesce(length(trim(p_client_id)),0) < 8 or coalesce(length(trim(p_client_secret)),0) < 8 then raise exception 'invalid credentials' using errcode='22023'; end if;
 v_secret := jsonb_build_object('client_id', trim(p_client_id), 'client_secret', trim(p_client_secret))::text;
 select id into v_id from vault.secrets where name = v_name;
 if v_id is null then perform vault.create_secret(v_secret, v_name, 'ETA API credentials');
 else perform vault.update_secret(v_id, v_secret); end if;
 insert into public.clinicos_eta_settings(clinic_id, has_credentials, updated_by) values (p_clinic, true, auth.uid())
  on conflict (clinic_id) do update set has_credentials = true, updated_by = auth.uid(), updated_at = now();
 perform public.clinicos_log_audit(p_clinic, null, 'eta.credentials', 'clinic', p_clinic, '{}'::jsonb, null);
end $$;
revoke all on function public.clinicos_eta_set_credentials(uuid,text,text) from public, anon;
grant execute on function public.clinicos_eta_set_credentials(uuid,text,text) to authenticated;

-- service role only: credentials for the submit function
create or replace function public.clinicos_eta_credentials(p_clinic uuid)
returns jsonb language sql stable security definer set search_path to '' as $$
 select decrypted_secret::jsonb from vault.decrypted_secrets where name = 'eta:' || p_clinic::text
$$;
revoke all on function public.clinicos_eta_credentials(uuid) from public, anon, authenticated;
grant execute on function public.clinicos_eta_credentials(uuid) to service_role;

-- build the ETA invoice document of a claim (the contract party's share), store it, return it for signing
create or replace function public.clinicos_eta_prepare(p_claim uuid)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare cl record; st record; py record; ct record; inv record; it record; cs record; sv record;
 marked boolean; v_lines jsonb := '[]'::jsonb; v_raw numeric := 0; v_target numeric; v_factor numeric;
 v_sales numeric := 0; v_tax numeric := 0; v_n int := 0; v_line numeric; v_unit numeric; v_q numeric; v_st numeric; v_tx numeric;
 v_doc jsonb; v_id uuid; v_ex record; tmp jsonb := '[]'::jsonb; r jsonb; v_sum_lines numeric := 0; i int;
begin
 select * into cl from public.clinicos_claims where id = p_claim;
 if cl.id is null or not public.clinicos_has_perm(cl.clinic_id,'claims.manage') then raise exception 'not permitted' using errcode='42501'; end if;
 if not public.clinicos_clinic_writable(cl.clinic_id) then raise exception 'clinic read only' using errcode='42501'; end if;
 select * into st from public.clinicos_eta_settings where clinic_id = cl.clinic_id;
 if st.clinic_id is null or not st.enabled then raise exception 'eta not enabled' using errcode='22023'; end if;
 if st.taxpayer_rin is null or st.activity_code is null or st.taxpayer_name is null or st.governate is null or st.region_city is null or st.street is null or st.building_number is null
  then raise exception 'eta settings incomplete' using errcode='22023'; end if;
 if cl.status in ('draft','cancelled','rejected') then raise exception 'claim not billable' using errcode='22023'; end if;
 select * into v_ex from public.clinicos_einvoices where claim_id = cl.id;
 if v_ex.id is not null and v_ex.status in ('submitted','valid') then raise exception 'einvoice already submitted' using errcode='22023'; end if;
 select * into py from public.clinicos_payers where id = cl.payer_id;
 if py.tax_rin is null or py.governate is null or py.region_city is null or py.street is null or py.building_number is null then raise exception 'payer tax data missing' using errcode='22023'; end if;
 select * into ct from public.clinicos_payer_contracts where id = cl.contract_id;
 select * into inv from public.clinicos_invoices where id = cl.invoice_id;
 select exists(select 1 from public.clinicos_invoice_items where invoice_id = inv.id and coverage_id is not null) into marked;

 -- covered share of each line (same rule as the coverage estimate)
 for it in select ii.*, s.name sname from public.clinicos_invoice_items ii left join public.clinicos_services s on s.id = ii.service_id where ii.invoice_id = inv.id order by ii.added_at, ii.id loop
  if marked and it.coverage_id is distinct from cl.coverage_id then continue; end if;
  select * into cs from public.clinicos_payer_contract_services where contract_id = ct.id and service_id = it.service_id;
  if coalesce(cs.excluded,false) then continue; end if;
  v_line := round(it.quantity*coalesce(cs.contract_price,it.unit_price)*(1-coalesce(ct.discount_percent,0)/100)*coalesce(cs.coverage_percent,ct.default_coverage_percent)/100,2);
  if v_line <= 0 then continue; end if;
  select * into sv from public.clinicos_services where id = it.service_id;
  if sv.id is null or sv.eta_item_code is null then raise exception 'service without eta code: %', coalesce(it.sname, it.description) using errcode='22023'; end if;
  tmp := tmp || jsonb_build_object('amount', v_line, 'q', it.quantity, 'desc', it.description, 'code', sv.eta_item_code, 'type', sv.eta_item_type, 'unit', sv.eta_unit,
    'sub', sv.eta_tax_subtype, 'rate', sv.eta_tax_rate, 'internal', sv.id::text);
  v_raw := v_raw + v_line;
 end loop;
 if v_raw <= 0 then raise exception 'nothing covered on this claim' using errcode='22023'; end if;
 v_target := coalesce(cl.approved_amount, cl.claimed_amount);
 v_factor := v_target / v_raw;

 i := 0;
 for r in select * from jsonb_array_elements(tmp) loop
  i := i + 1;
  v_line := case when i = jsonb_array_length(tmp) then v_target - v_sum_lines else round((r->>'amount')::numeric * v_factor, 2) end;
  v_sum_lines := v_sum_lines + v_line;
  v_q := (r->>'q')::numeric;
  v_unit := round(v_line / v_q, 5);
  v_st := round(v_unit * v_q, 5);
  v_tx := round(v_st * (r->>'rate')::numeric / 100, 5);
  v_sales := v_sales + v_st; v_tax := v_tax + v_tx;
  v_lines := v_lines || jsonb_build_object(
   'description', left(r->>'desc', 500), 'itemType', r->>'type', 'itemCode', r->>'code', 'unitType', r->>'unit', 'quantity', v_q,
   'internalCode', r->>'internal', 'salesTotal', v_st, 'total', v_st + v_tx, 'valueDifference', 0, 'totalTaxableFees', 0, 'netTotal', v_st, 'itemsDiscount', 0,
   'unitValue', jsonb_build_object('currencySold', 'EGP', 'amountEGP', v_unit), 'discount', jsonb_build_object('rate', 0, 'amount', 0),
   'taxableItems', jsonb_build_array(jsonb_build_object('taxType', 'T1', 'amount', v_tx, 'subType', r->>'sub', 'rate', (r->>'rate')::numeric)));
 end loop;

 v_doc := jsonb_build_object(
  'issuer', jsonb_build_object('address', jsonb_build_object('branchID', st.branch_code, 'country', st.country, 'governate', st.governate, 'regionCity', st.region_city, 'street', st.street, 'buildingNumber', st.building_number),
    'type', 'B', 'id', st.taxpayer_rin, 'name', st.taxpayer_name),
  'receiver', jsonb_build_object('address', jsonb_build_object('country', py.country, 'governate', py.governate, 'regionCity', py.region_city, 'street', py.street, 'buildingNumber', py.building_number),
    'type', 'B', 'id', py.tax_rin, 'name', py.name),
  'documentType', 'I', 'documentTypeVersion', '1.0',
  'dateTimeIssued', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  'taxpayerActivityCode', st.activity_code,
  'internalID', 'CL-' || cl.claim_number,
  'purchaseOrderReference', coalesce(cl.preauth_number, ''),
  'salesOrderReference', coalesce(inv.number, ''),
  'invoiceLines', v_lines,
  'totalDiscountAmount', 0, 'totalSalesAmount', v_sales, 'netAmount', v_sales,
  'taxTotals', jsonb_build_array(jsonb_build_object('taxType', 'T1', 'amount', v_tax)),
  'totalAmount', v_sales + v_tax, 'extraDiscountAmount', 0, 'totalItemsDiscountAmount', 0);

 insert into public.clinicos_einvoices(clinic_id, claim_id, internal_id, env, document, total, status, created_by)
  values (cl.clinic_id, cl.id, 'CL-' || cl.claim_number, st.env, v_doc, v_sales + v_tax, 'prepared', auth.uid())
  on conflict (claim_id) do update set document = excluded.document, total = excluded.total, env = excluded.env, status = 'prepared', errors = null,
   submission_uuid = null, eta_uuid = null, eta_long_id = null, created_by = excluded.created_by, created_at = now()
  returning id into v_id;
 return jsonb_build_object('id', v_id, 'document', v_doc, 'signer_url', st.signer_url, 'env', st.env);
end $$;
revoke all on function public.clinicos_eta_prepare(uuid) from public, anon;
grant execute on function public.clinicos_eta_prepare(uuid) to authenticated;

-- service role only: record what the tax authority answered
create or replace function public.clinicos_eta_record(p_id uuid, p_status text, p_submission text, p_uuid text, p_long text, p_errors jsonb)
returns void language plpgsql security definer set search_path to '' as $$
begin
 update public.clinicos_einvoices set status = p_status,
  submission_uuid = coalesce(p_submission, submission_uuid), eta_uuid = coalesce(p_uuid, eta_uuid), eta_long_id = coalesce(p_long, eta_long_id),
  errors = p_errors, submitted_at = case when p_status = 'submitted' then now() else submitted_at end, checked_at = now()
 where id = p_id;
end $$;
revoke all on function public.clinicos_eta_record(uuid,text,text,text,text,jsonb) from public, anon, authenticated;
grant execute on function public.clinicos_eta_record(uuid,text,text,text,text,jsonb) to service_role;
