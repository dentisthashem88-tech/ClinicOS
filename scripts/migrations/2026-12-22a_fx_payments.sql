-- Foreign-currency payments: the patient pays in USD/EUR/SAR/AED..., the books stay in the clinic's base currency.

alter table public.clinicos_invoice_payments add column if not exists paid_currency text check (paid_currency ~ '^[A-Z]{3}$');
alter table public.clinicos_invoice_payments add column if not exists paid_amount numeric(14,2) check (paid_amount > 0);
alter table public.clinicos_invoice_payments add column if not exists fx_rate numeric(14,6) check (fx_rate > 0);

create table if not exists public.clinicos_fx_rates (
 clinic_id uuid not null references public.clinics(id) on delete cascade,
 currency text not null check (currency ~ '^[A-Z]{3}$'),
 rate numeric(14,6) not null check (rate > 0),
 updated_by uuid references auth.users(id), updated_at timestamptz not null default now(),
 primary key (clinic_id, currency));
alter table public.clinicos_fx_rates enable row level security;
drop policy if exists fx_read on public.clinicos_fx_rates;
create policy fx_read on public.clinicos_fx_rates for select to authenticated using (
 exists(select 1 from public.clinic_memberships m where m.clinic_id=clinicos_fx_rates.clinic_id and m.user_id=(select auth.uid()) and m.active));
drop policy if exists fx_write on public.clinicos_fx_rates;
create policy fx_write on public.clinicos_fx_rates for all to authenticated
 using (public.clinicos_has_perm(clinic_id,'settings.manage') or public.clinicos_has_perm(clinic_id,'reports.financial'))
 with check ((public.clinicos_has_perm(clinic_id,'settings.manage') or public.clinicos_has_perm(clinic_id,'reports.financial')) and public.clinicos_clinic_writable(clinic_id));
grant select, insert, update, delete on public.clinicos_fx_rates to authenticated;

-- pay an invoice in a foreign currency; amount booked = paid_amount × rate (base currency)
create or replace function public.clinicos_record_fx_payment(p_invoice uuid, p_paid_amount numeric, p_currency text, p_rate numeric, p_method text, p_reference text default null)
returns uuid language plpgsql security definer set search_path to '' as $$
declare v_clinic uuid; v_base text; v_amt numeric; v_id uuid; v_total numeric; v_paid numeric;
begin
 select clinic_id into v_clinic from public.clinicos_invoices where id=p_invoice;
 if v_clinic is null then raise exception 'invoice unavailable' using errcode='42501'; end if;
 select coalesce(nullif(currency,''),'EGP') into v_base from public.clinicos_clinic_settings where clinic_id=v_clinic;
 v_base := coalesce(v_base,'EGP');
 if p_currency is null or p_currency !~ '^[A-Z]{3}$' or p_currency = v_base then raise exception 'invalid currency' using errcode='22023'; end if;
 if p_rate is null or p_rate <= 0 or p_rate > 1000000 or p_paid_amount is null or p_paid_amount <= 0 or p_paid_amount*100 <> trunc(p_paid_amount*100) then raise exception 'invalid payment' using errcode='22023'; end if;
 v_amt := round(p_paid_amount * p_rate, 2);
 -- a few piasters of rounding over the balance are absorbed so the invoice closes exactly
 select coalesce(sum(quantity*unit_price),0) into v_total from public.clinicos_invoice_items where invoice_id=p_invoice;
 select coalesce(sum(amount),0) into v_paid from public.clinicos_net_invoice_payments where invoice_id=p_invoice;
 if v_amt > v_total - v_paid and v_amt - (v_total - v_paid) <= greatest(p_rate, 1) then v_amt := v_total - v_paid; end if;
 v_id := public.clinicos_record_invoice_payment(p_invoice, v_amt, p_method, p_reference);
 update public.clinicos_invoice_payments set paid_currency=p_currency, paid_amount=p_paid_amount, fx_rate=p_rate where id=v_id;
 -- remember the rate used for next time
 insert into public.clinicos_fx_rates(clinic_id,currency,rate,updated_by) values (v_clinic,p_currency,p_rate,auth.uid())
  on conflict (clinic_id,currency) do update set rate=excluded.rate, updated_by=excluded.updated_by, updated_at=now();
 return v_id;
end $$;
revoke all on function public.clinicos_record_fx_payment(uuid,numeric,text,numeric,text,text) from public, anon;
grant execute on function public.clinicos_record_fx_payment(uuid,numeric,text,numeric,text,text) to authenticated;

-- the cash drawer counts local cash only; foreign cash is listed per currency
create or replace function public.clinicos_cash_day(p_branch uuid, p_day date)
returns jsonb language plpgsql stable security definer set search_path to '' as $function$
declare v_c uuid; tz text; t0 timestamptz; t1 timestamptz; v_open numeric; v_in numeric; v_ref numeric; v_exp numeric; v_methods jsonb; v_closed jsonb; v_fx jsonb;
begin
 select clinic_id into v_c from public.branches where id=p_branch;
 if v_c is null or not public.clinicos_can_access_branch(v_c,p_branch,false)
  or not (public.clinicos_has_perm(v_c,'payments.record') or public.clinicos_has_perm(v_c,'reports.financial')) then raise exception 'cash not permitted' using errcode='42501'; end if;
 select coalesce(nullif(timezone,''),'Africa/Cairo') into tz from public.clinicos_clinic_settings where clinic_id=v_c;
 tz := coalesce(tz,'Africa/Cairo');
 t0 := (p_day::timestamp) at time zone tz; t1 := ((p_day+1)::timestamp) at time zone tz;
 select coalesce(left_in_drawer,0) into v_open from public.clinicos_cash_closings where branch_id=p_branch and day<p_day order by day desc limit 1;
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
 return jsonb_build_object('day',p_day,'opening',coalesce(v_open,0),'cash_in',v_in,'cash_refunds',v_ref,'cash_expenses',v_exp,
  'expected',coalesce(v_open,0)+v_in-v_ref-v_exp,'methods',v_methods,'foreign_cash',v_fx,'closing',v_closed);
end $function$;

-- (2026_12_22b) payments are immutable, so the fx fields are filled at insert time from a transaction-local setting
-- see clinicos_payment_fx_fill trigger and the final clinicos_record_fx_payment in production migration 2026_12_22b_fx_payment_fill
