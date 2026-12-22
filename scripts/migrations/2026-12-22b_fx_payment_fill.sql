-- Payments are immutable (clinicos_guard_invoice_payments), so the foreign-currency fields are filled at insert time
-- from a transaction-local setting. Replaces the UPDATE in 2026-12-22a_fx_payments.sql (applied on production as 2026_12_22b_fx_payment_fill).
create or replace function public.clinicos_payment_fx_fill() returns trigger language plpgsql set search_path to '' as $$
declare j jsonb := nullif(current_setting('clinicos.fx_payment', true),'')::jsonb;
begin
 if j is not null and (j->>'invoice')::uuid = new.invoice_id then
  new.paid_currency := j->>'currency'; new.paid_amount := (j->>'paid')::numeric; new.fx_rate := (j->>'rate')::numeric;
 else
  new.paid_currency := null; new.paid_amount := null; new.fx_rate := null;
 end if;
 return new;
end $$;
drop trigger if exists clinicos_invoice_payments_fx on public.clinicos_invoice_payments;
create trigger clinicos_invoice_payments_fx before insert on public.clinicos_invoice_payments for each row execute function public.clinicos_payment_fx_fill();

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
 select coalesce(sum(quantity*unit_price),0) into v_total from public.clinicos_invoice_items where invoice_id=p_invoice;
 select coalesce(sum(amount),0) into v_paid from public.clinicos_net_invoice_payments where invoice_id=p_invoice;
 if v_amt > v_total - v_paid and v_amt - (v_total - v_paid) <= greatest(p_rate, 1) then v_amt := v_total - v_paid; end if;
 perform set_config('clinicos.fx_payment', jsonb_build_object('invoice',p_invoice,'currency',p_currency,'paid',p_paid_amount,'rate',p_rate)::text, true);
 v_id := public.clinicos_record_invoice_payment(p_invoice, v_amt, p_method, p_reference);
 perform set_config('clinicos.fx_payment', '', true);
 insert into public.clinicos_fx_rates(clinic_id,currency,rate,updated_by) values (v_clinic,p_currency,p_rate,auth.uid())
  on conflict (clinic_id,currency) do update set rate=excluded.rate, updated_by=excluded.updated_by, updated_at=now();
 return v_id;
end $$;
revoke all on function public.clinicos_record_fx_payment(uuid,numeric,text,numeric,text,text) from public, anon;
grant execute on function public.clinicos_record_fx_payment(uuid,numeric,text,numeric,text,text) to authenticated;
