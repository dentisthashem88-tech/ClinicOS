-- Fixes from the independent review (2026-12-22).

-- 1) installments: every payment gets its own reference (unique per clinic+method+reference)
create or replace function public.clinicos_pay_installment(p_installment uuid, p_method text default 'cash', p_reference text default null)
returns numeric language plpgsql security definer set search_path to '' as $function$
declare x record; pl record; inv record; left_amt numeric; open_amt numeric; take numeric; n int := 0; v_ref text;
begin
 select * into x from public.clinicos_installments where id=p_installment for update;
 select * into pl from public.clinicos_installment_plans where id=x.plan_id for update;
 if x.id is null or not public.clinicos_can_access_branch(pl.clinic_id,pl.branch_id,true) or not public.clinicos_has_perm(pl.clinic_id,'payments.record') then raise exception 'installments not permitted' using errcode='42501'; end if;
 if x.paid_at is not null then raise exception 'installment already paid' using errcode='22023'; end if;
 if pl.status <> 'active' then raise exception 'plan not active' using errcode='22023'; end if;
 if public.clinicos_patient_balance(pl.patient_id) < x.amount - 0.009 then raise exception 'amount exceeds balance' using errcode='22023'; end if;
 left_amt := x.amount;
 for inv in select i.id from public.clinicos_invoices i where i.patient_id=pl.patient_id and i.status in ('issued','part_paid') order by i.issued_at loop
  exit when left_amt <= 0;
  open_amt := coalesce((select sum(it.quantity*it.unit_price) from public.clinicos_invoice_items it where it.invoice_id=inv.id),0)
   - coalesce((select sum(pm.amount) from public.clinicos_invoice_payments pm where pm.invoice_id=inv.id),0)
   + coalesce((select sum(rv.amount) from public.clinicos_invoice_payment_reversals rv where rv.invoice_id=inv.id),0);
  if open_amt > 0.009 then
   take := least(open_amt, left_amt); n := n + 1;
   v_ref := 'INST-' || upper(left(replace(x.id::text,'-',''),10)) || '-' || n || coalesce(' ' || nullif(btrim(p_reference),''), '');
   perform public.clinicos_record_invoice_payment(inv.id, round(take,2), coalesce(p_method,'cash'), left(v_ref, 120));
   left_amt := left_amt - take;
  end if;
 end loop;
 update public.clinicos_installments set paid_at=now(), paid_by=auth.uid(), paid_method=coalesce(p_method,'cash') where id=x.id;
 if not exists(select 1 from public.clinicos_installments where plan_id=pl.id and paid_at is null) then update public.clinicos_installment_plans set status='completed' where id=pl.id; end if;
 perform public.clinicos_log_audit(pl.clinic_id,pl.branch_id,'installments.paid','installment',x.id,jsonb_build_object('amount',x.amount,'seq',x.seq));
 return x.amount;
end $function$;

-- 3) e-invoice: atomic "submitting" step, never overwrite an accepted document, never re-prepare a document ETA has
alter table public.clinicos_einvoices drop constraint if exists clinicos_einvoices_status_check;
alter table public.clinicos_einvoices add constraint clinicos_einvoices_status_check check (status in ('prepared','submitting','submitted','valid','invalid','rejected','cancelled'));

create or replace function public.clinicos_eta_begin_submit(p_id uuid)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare r record;
begin
 select * into r from public.clinicos_einvoices where id = p_id for update;
 if r.id is null or not public.clinicos_has_perm(r.clinic_id,'claims.manage') then raise exception 'not permitted' using errcode='42501'; end if;
 if r.eta_uuid is not null or r.status not in ('prepared','rejected','invalid') then raise exception 'einvoice already submitted' using errcode='22023'; end if;
 update public.clinicos_einvoices set status = 'submitting', checked_at = now() where id = p_id;
 return jsonb_build_object('clinic_id', r.clinic_id, 'env', r.env, 'document', r.document);
end $$;
revoke all on function public.clinicos_eta_begin_submit(uuid) from public, anon;
grant execute on function public.clinicos_eta_begin_submit(uuid) to authenticated;

create or replace function public.clinicos_eta_record(p_id uuid, p_status text, p_submission text, p_uuid text, p_long text, p_errors jsonb)
returns void language plpgsql security definer set search_path to '' as $$
declare cur text;
begin
 select status into cur from public.clinicos_einvoices where id = p_id for update;
 -- an accepted / submitted document is never downgraded to "rejected" by a later duplicate answer
 if p_status = 'rejected' and cur in ('submitted','valid') then return; end if;
 update public.clinicos_einvoices set status = p_status,
  submission_uuid = coalesce(p_submission, submission_uuid), eta_uuid = coalesce(p_uuid, eta_uuid), eta_long_id = coalesce(p_long, eta_long_id),
  errors = p_errors, submitted_at = case when p_status = 'submitted' then now() else submitted_at end, checked_at = now()
 where id = p_id;
end $$;
revoke all on function public.clinicos_eta_record(uuid,text,text,text,text,jsonb) from public, anon, authenticated;
grant execute on function public.clinicos_eta_record(uuid,text,text,text,text,jsonb) to service_role;

-- the answer of a send was lost (connection cut after sending): after checking the ETA portal by hand,
-- the owner/manager marks it as not received so it can be sent again
create or replace function public.clinicos_eta_mark_not_received(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path to '' as $$
declare r record;
begin
 select * into r from public.clinicos_einvoices where id = p_id for update;
 if r.id is null or not public.clinicos_has_perm(r.clinic_id,'settings.manage') then raise exception 'not permitted' using errcode='42501'; end if;
 if r.status <> 'submitting' or r.eta_uuid is not null then raise exception 'einvoice already submitted' using errcode='22023'; end if;
 if nullif(btrim(p_reason),'') is null then raise exception 'reason required' using errcode='22023'; end if;
 update public.clinicos_einvoices set status = 'rejected', errors = jsonb_build_object('message', 'marked not received: ' || btrim(p_reason)), checked_at = now() where id = p_id;
 perform public.clinicos_log_audit(r.clinic_id, null, 'eta.not_received', 'einvoice', r.id, jsonb_build_object('internal_id', r.internal_id), btrim(p_reason));
end $$;
revoke all on function public.clinicos_eta_mark_not_received(uuid,text) from public, anon;
grant execute on function public.clinicos_eta_mark_not_received(uuid,text) to authenticated;

-- prepare: refuse while a submission is in flight or ETA already holds the document; the claim amount is tax-inclusive
create or replace function public.clinicos_eta_prepare(p_claim uuid)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare cl record; st record; py record; ct record; inv record; it record; cs record; sv record;
 marked boolean; v_lines jsonb := '[]'::jsonb; v_raw numeric := 0; v_target numeric; v_factor numeric;
 v_sales numeric := 0; v_tax numeric := 0; v_line numeric; v_unit numeric; v_q numeric; v_st numeric; v_tx numeric; v_rate numeric;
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
 select * into v_ex from public.clinicos_einvoices where claim_id = cl.id for update;
 if v_ex.id is not null and (v_ex.eta_uuid is not null or v_ex.status in ('submitted','valid','submitting')) then raise exception 'einvoice already submitted' using errcode='22023'; end if;
 select * into py from public.clinicos_payers where id = cl.payer_id;
 if py.tax_rin is null or py.governate is null or py.region_city is null or py.street is null or py.building_number is null then raise exception 'payer tax data missing' using errcode='22023'; end if;
 select * into ct from public.clinicos_payer_contracts where id = cl.contract_id;
 select * into inv from public.clinicos_invoices where id = cl.invoice_id;
 select exists(select 1 from public.clinicos_invoice_items where invoice_id = inv.id and coverage_id is not null) into marked;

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
  -- v_line = what the party pays for this line, tax included
  v_line := case when i = jsonb_array_length(tmp) then v_target - v_sum_lines else round((r->>'amount')::numeric * v_factor, 2) end;
  v_sum_lines := v_sum_lines + v_line;
  v_q := (r->>'q')::numeric; v_rate := (r->>'rate')::numeric;
  v_unit := round(v_line / (1 + v_rate/100) / v_q, 5);
  v_st := round(v_unit * v_q, 5);
  v_tx := round(v_st * v_rate / 100, 5);
  v_sales := v_sales + v_st; v_tax := v_tax + v_tx;
  v_lines := v_lines || jsonb_build_object(
   'description', left(r->>'desc', 500), 'itemType', r->>'type', 'itemCode', r->>'code', 'unitType', r->>'unit', 'quantity', v_q,
   'internalCode', r->>'internal', 'salesTotal', v_st, 'total', v_st + v_tx, 'valueDifference', 0, 'totalTaxableFees', 0, 'netTotal', v_st, 'itemsDiscount', 0,
   'unitValue', jsonb_build_object('currencySold', 'EGP', 'amountEGP', v_unit), 'discount', jsonb_build_object('rate', 0, 'amount', 0),
   'taxableItems', jsonb_build_array(jsonb_build_object('taxType', 'T1', 'amount', v_tx, 'subType', r->>'sub', 'rate', v_rate)));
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
   submission_uuid = null, created_by = excluded.created_by, created_at = now()
  returning id into v_id;
 return jsonb_build_object('id', v_id, 'document', v_doc, 'signer_url', st.signer_url, 'env', st.env);
end $$;
revoke all on function public.clinicos_eta_prepare(uuid) from public, anon;
grant execute on function public.clinicos_eta_prepare(uuid) to authenticated;

-- 13) the signer may only be on this computer
update public.clinicos_eta_settings set signer_url = 'http://localhost:7789' where signer_url !~ '^http://(localhost|127\.0\.0\.1):[0-9]{2,5}/?$';
alter table public.clinicos_eta_settings drop constraint if exists clinicos_eta_settings_signer_local;
alter table public.clinicos_eta_settings add constraint clinicos_eta_settings_signer_local check (signer_url ~ '^http://(localhost|127\.0\.0\.1):[0-9]{2,5}/?$');

-- 4) cash drawer: opening carries the movement of days that were never closed; no closing out of order; no future days
create or replace function public.clinicos_cash_day(p_branch uuid, p_day date)
returns jsonb language plpgsql stable security definer set search_path to '' as $function$
declare v_c uuid; tz text; t0 timestamptz; t1 timestamptz; v_open numeric; v_last date; g0 timestamptz; v_gap numeric := 0;
 v_in numeric; v_ref numeric; v_exp numeric; v_methods jsonb; v_closed jsonb; v_fx jsonb;
begin
 select clinic_id into v_c from public.branches where id=p_branch;
 if v_c is null or not public.clinicos_can_access_branch(v_c,p_branch,false)
  or not (public.clinicos_has_perm(v_c,'payments.record') or public.clinicos_has_perm(v_c,'reports.financial')) then raise exception 'cash not permitted' using errcode='42501'; end if;
 select coalesce(nullif(timezone,''),'Africa/Cairo') into tz from public.clinicos_clinic_settings where clinic_id=v_c;
 tz := coalesce(tz,'Africa/Cairo');
 t0 := (p_day::timestamp) at time zone tz; t1 := ((p_day+1)::timestamp) at time zone tz;
 select day, left_in_drawer into v_last, v_open from public.clinicos_cash_closings where branch_id=p_branch and day<p_day order by day desc limit 1;
 -- cash that came in / went out on days after the last closing that were never closed stays in the drawer
 g0 := case when v_last is null then '-infinity'::timestamptz else ((v_last+1)::timestamp) at time zone tz end;
 if v_last is null or v_last < p_day - 1 then
  v_gap := coalesce((select sum(amount) from public.clinicos_invoice_payments where branch_id=p_branch and method='cash' and paid_currency is null and created_at>=g0 and created_at<t0),0)
   - coalesce((select sum(r.amount) from public.clinicos_invoice_payment_reversals r join public.clinicos_invoice_payments p on p.id=r.payment_id
       where r.branch_id=p_branch and p.method='cash' and p.paid_currency is null and r.created_at>=g0 and r.created_at<t0),0)
   - coalesce((select sum(amount) from public.clinicos_expenses where branch_id=p_branch and payment_method='cash' and status='recorded'
       and expense_date > coalesce(v_last,'-infinity'::date) and expense_date < p_day),0);
  if v_last is null then v_gap := 0; end if;   -- before the very first closing there is no known starting cash
 end if;
 v_open := coalesce(v_open,0) + v_gap;
 select coalesce(sum(amount),0) into v_in from public.clinicos_invoice_payments where branch_id=p_branch and method='cash' and paid_currency is null and created_at>=t0 and created_at<t1;
 select coalesce(sum(r.amount),0) into v_ref from public.clinicos_invoice_payment_reversals r join public.clinicos_invoice_payments p on p.id=r.payment_id
  where r.branch_id=p_branch and p.method='cash' and p.paid_currency is null and r.created_at>=t0 and r.created_at<t1;
 select coalesce(sum(amount),0) into v_exp from public.clinicos_expenses where branch_id=p_branch and payment_method='cash' and status='recorded' and expense_date=p_day;
 select coalesce(jsonb_object_agg(method, total),'{}'::jsonb) into v_methods from (
  select method, sum(amount) total from public.clinicos_net_invoice_payments where branch_id=p_branch and created_at>=t0 and created_at<t1 group by method) m;
 select coalesce(jsonb_object_agg(cur, jsonb_build_object('amount', amt, 'booked', booked)),'{}'::jsonb) into v_fx from (
  select p.paid_currency cur, round(sum(p.paid_amount) - coalesce(sum((select sum(r.amount) from public.clinicos_invoice_payment_reversals r where r.payment_id=p.id)/p.fx_rate),0),2) amt,
         sum(p.amount) - coalesce(sum((select sum(r.amount) from public.clinicos_invoice_payment_reversals r where r.payment_id=p.id)),0) booked
  from public.clinicos_invoice_payments p where p.branch_id=p_branch and p.method='cash' and p.paid_currency is not null and p.created_at>=t0 and p.created_at<t1 group by p.paid_currency) f;
 select to_jsonb(x) || jsonb_build_object('closed_by_name', coalesce((select u.raw_user_meta_data->>'full_name' from auth.users u where u.id=x.closed_by),(select u.email from auth.users u where u.id=x.closed_by)))
  into v_closed from public.clinicos_cash_closings x where branch_id=p_branch and day=p_day;
 return jsonb_build_object('day',p_day,'opening',v_open,'unclosed_days', case when v_last is not null and v_last < p_day - 1 then p_day - v_last - 1 else 0 end,
  'cash_in',v_in,'cash_refunds',v_ref,'cash_expenses',v_exp,
  'expected',v_open+v_in-v_ref-v_exp,'methods',v_methods,'foreign_cash',v_fx,'closing',v_closed);
end $function$;

create or replace function public.clinicos_close_cash_day(p_branch uuid, p_day date, p_counted numeric, p_handed_over numeric default 0, p_note text default null)
returns jsonb language plpgsql security definer set search_path to '' as $function$
declare v_c uuid; s jsonb; v_diff numeric; v_id uuid; tz text;
begin
 select clinic_id into v_c from public.branches where id=p_branch;
 if v_c is null or not public.clinicos_can_access_branch(v_c,p_branch,true) or not public.clinicos_has_perm(v_c,'payments.record') then raise exception 'cash not permitted' using errcode='42501'; end if;
 select coalesce(nullif(timezone,''),'Africa/Cairo') into tz from public.clinicos_clinic_settings where clinic_id=v_c;
 if p_day > (now() at time zone coalesce(tz,'Africa/Cairo'))::date then raise exception 'invalid day' using errcode='22023'; end if;
 if p_counted is null or p_counted < 0 or coalesce(p_handed_over,0) < 0 or coalesce(p_handed_over,0) > p_counted then raise exception 'invalid amount' using errcode='22023'; end if;
 if exists(select 1 from public.clinicos_cash_closings where branch_id=p_branch and day=p_day) then raise exception 'day already closed' using errcode='22023'; end if;
 if exists(select 1 from public.clinicos_cash_closings where branch_id=p_branch and day>p_day) then raise exception 'later day already closed' using errcode='22023'; end if;
 s := public.clinicos_cash_day(p_branch, p_day);
 v_diff := round(p_counted - (s->>'expected')::numeric, 2);
 if v_diff <> 0 and nullif(btrim(p_note),'') is null then raise exception 'reason required' using errcode='22023'; end if;
 insert into public.clinicos_cash_closings(clinic_id,branch_id,day,opening,cash_in,cash_refunds,cash_expenses,expected,counted,difference,handed_over,left_in_drawer,other_methods,note,closed_by)
 values(v_c,p_branch,p_day,(s->>'opening')::numeric,(s->>'cash_in')::numeric,(s->>'cash_refunds')::numeric,(s->>'cash_expenses')::numeric,(s->>'expected')::numeric,
  p_counted,v_diff,coalesce(p_handed_over,0),p_counted-coalesce(p_handed_over,0),coalesce(s->'methods','{}'::jsonb),nullif(btrim(p_note),''),auth.uid())
 returning id into v_id;
 perform public.clinicos_log_audit(v_c,p_branch,'cash.closed','cash_closing',v_id,jsonb_build_object('day',p_day,'expected',s->>'expected','counted',p_counted,'difference',v_diff),nullif(btrim(p_note),''));
 return jsonb_build_object('id',v_id,'difference',v_diff);
end $function$;

-- 5) cash collected while offline is booked at the time it was collected (up to 3 days back, not on a closed day)
create or replace function public.clinicos_payment_fx_fill() returns trigger language plpgsql set search_path to '' as $$
declare j jsonb := nullif(current_setting('clinicos.fx_payment', true),'')::jsonb; t text := nullif(current_setting('clinicos.payment_at', true),'');
begin
 if j is not null and (j->>'invoice')::uuid = new.invoice_id then
  new.paid_currency := j->>'currency'; new.paid_amount := (j->>'paid')::numeric; new.fx_rate := (j->>'rate')::numeric;
 else
  new.paid_currency := null; new.paid_amount := null; new.fx_rate := null;
 end if;
 if t is not null then new.created_at := t::timestamptz; end if;
 return new;
end $$;

create or replace function public.clinicos_record_offline_cash(p_invoice uuid, p_amount numeric, p_reference text, p_collected_at timestamptz)
returns uuid language plpgsql security definer set search_path to '' as $$
declare v record; tz text; v_at timestamptz := p_collected_at; v_id uuid;
begin
 select * into v from public.clinicos_invoices where id = p_invoice;
 if v.id is null then raise exception 'invoice unavailable' using errcode='42501'; end if;
 if p_reference is null or p_reference !~ '^OFF-' then raise exception 'invalid payment' using errcode='22023'; end if;
 select coalesce(nullif(timezone,''),'Africa/Cairo') into tz from public.clinicos_clinic_settings where clinic_id = v.clinic_id;
 tz := coalesce(tz,'Africa/Cairo');
 if v_at is null or v_at > now() or v_at < now() - interval '72 hours'
    or exists(select 1 from public.clinicos_cash_closings c where c.branch_id = v.branch_id and c.day >= (v_at at time zone tz)::date) then v_at := now(); end if;
 perform set_config('clinicos.payment_at', v_at::text, true);
 v_id := public.clinicos_record_invoice_payment(p_invoice, p_amount, 'cash', p_reference);
 perform set_config('clinicos.payment_at', '', true);
 return v_id;
end $$;
revoke all on function public.clinicos_record_offline_cash(uuid,numeric,text,timestamptz) from public, anon;
grant execute on function public.clinicos_record_offline_cash(uuid,numeric,text,timestamptz) to authenticated;

-- 11) targets: bookings without no-shows; an edited target stays on an employee of the same clinic
create or replace function public.clinicos_target_progress(p_clinic uuid, p_month date)
returns table(target_id uuid, employee_id uuid, full_name text, user_id uuid, metric text, target numeric, bonus numeric, actual numeric, applied_at timestamptz, note text)
language plpgsql stable security definer set search_path to '' as $$
declare m0 date := date_trunc('month', p_month)::date; t0 timestamptz; t1 timestamptz; mgr boolean; tz text;
begin
 mgr := public.clinicos_has_perm(p_clinic,'hr.read');
 if not mgr and not exists(select 1 from public.clinicos_employees e where e.clinic_id=p_clinic and e.user_id=auth.uid()) then raise exception 'not permitted' using errcode='42501'; end if;
 select coalesce(nullif(timezone,''),'Africa/Cairo') into tz from public.clinicos_clinic_settings where clinic_id=p_clinic;
 tz := coalesce(tz,'Africa/Cairo');
 t0 := (m0::timestamp) at time zone tz; t1 := ((m0 + interval '1 month')::timestamp) at time zone tz;
 return query
 select t.id, e.id, e.full_name, e.user_id, t.metric, t.target, t.bonus,
  case t.metric
   when 'bookings' then (select count(*) from public.clinicos_appointments a where a.clinic_id=p_clinic and a.created_by=e.user_id and a.created_at>=t0 and a.created_at<t1 and a.status not in ('cancelled','canceled','no_show'))::numeric
   when 'visits' then (select count(*) from public.clinicos_appointments a where a.clinic_id=p_clinic and a.doctor_id=e.user_id and a.starts_at>=t0 and a.starts_at<t1 and a.status in ('checked_in','in_progress','completed'))::numeric
   when 'revenue' then (select coalesce(sum(ii.quantity*ii.unit_price),0) from public.clinicos_invoice_items ii join public.clinicos_invoices i on i.id=ii.invoice_id
       where ii.clinic_id=p_clinic and ii.performed_by=e.user_id and i.status = 'paid' and i.issued_at>=t0 and i.issued_at<t1)
   when 'new_patients' then (select count(*) from public.patients p where p.clinic_id=p_clinic and p.created_by=e.user_id and p.created_at>=t0 and p.created_at<t1)::numeric
   when 'followups_booked' then (select count(distinct f.patient_id) from public.clinicos_patient_followups f where f.clinic_id=p_clinic and f.created_by=e.user_id and f.outcome='booked' and f.created_at>=t0 and f.created_at<t1
       and exists(select 1 from public.clinicos_appointments a where a.patient_id=f.patient_id and a.created_at>=f.created_at - interval '1 hour' and a.status not in ('cancelled','canceled')))::numeric
  end,
  t.applied_at, t.note
 from public.clinicos_targets t join public.clinicos_employees e on e.id=t.employee_id
 where t.clinic_id=p_clinic and t.month=m0 and (mgr or e.user_id=auth.uid())
 order by e.full_name, t.metric;
end $$;
drop policy if exists tg_upd on public.clinicos_targets;
create policy tg_upd on public.clinicos_targets for update to authenticated using (public.clinicos_has_perm(clinic_id,'hr.manage') and applied_at is null)
 with check (public.clinicos_has_perm(clinic_id,'hr.manage') and applied_at is null
  and exists(select 1 from public.clinicos_employees e where e.id=employee_id and e.clinic_id=clinicos_targets.clinic_id));

-- 12) grants: nothing for anon on the new tables; app writes go through functions where they should
do $g$
declare t text;
begin
 foreach t in array array['clinicos_cash_closings','clinicos_einvoices','clinicos_eta_settings','clinicos_feedback','clinicos_installments','clinicos_installment_plans',
   'clinicos_targets','clinicos_visit_ratings','clinicos_shift_roster','clinicos_fx_rates','clinicos_recall_rules','clinicos_patient_followups',
   'clinicos_packages','clinicos_patient_packages','clinicos_package_usages','clinicos_aesthetic_sessions'] loop
  execute format('revoke all on public.%I from anon', t);
  execute format('revoke truncate, trigger, references on public.%I from authenticated', t);
 end loop;
 foreach t in array array['clinicos_cash_closings','clinicos_einvoices','clinicos_feedback','clinicos_installments','clinicos_installment_plans','clinicos_visit_ratings','clinicos_patient_followups'] loop
  execute format('revoke insert, update, delete on public.%I from authenticated', t);
 end loop;
end $g$;
revoke update, delete on public.clinicos_eta_settings from authenticated;
grant update (enabled, env, taxpayer_rin, taxpayer_name, activity_code, branch_code, country, governate, region_city, street, building_number, signer_url, updated_by, updated_at)
 on public.clinicos_eta_settings to authenticated;
