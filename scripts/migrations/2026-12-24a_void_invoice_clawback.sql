-- 1) Cancel (void) an invoice: refunds whatever is still paid on it (as payment reversals, so the cash
--    drawer shows the refund), marks it void, optionally opens a corrected copy as a new draft.
-- 2) Doctor commission clawback: if an invoice stops being fully paid after the doctor's share was
--    already paid out, a deduction is recorded against the doctor; it is cancelled if the invoice is paid again.

create table if not exists public.clinicos_doctor_earning_adjustments (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null,
  branch_id uuid not null,
  doctor_id uuid not null,
  invoice_item_id uuid not null references public.clinicos_invoice_items(id),
  amount numeric not null check (amount <> 0 and amount::text not in ('NaN','Infinity','-Infinity')),  -- >0: doctor owes it back, <0: given back
  reason text not null check (length(btrim(reason)) between 3 and 300),
  created_at timestamptz not null default now(),
  settled_at timestamptz,
  settled_by uuid,
  settled_reference text,
  check ((settled_at is null and settled_by is null) or (settled_at is not null and settled_by is not null))
);
create index if not exists clinicos_doctor_earning_adjustments_doctor_idx on public.clinicos_doctor_earning_adjustments (clinic_id, doctor_id, settled_at);
create index if not exists clinicos_doctor_earning_adjustments_item_idx on public.clinicos_doctor_earning_adjustments (invoice_item_id);
alter table public.clinicos_doctor_earning_adjustments enable row level security;
revoke all on public.clinicos_doctor_earning_adjustments from anon, authenticated;
grant select on public.clinicos_doctor_earning_adjustments to authenticated;
drop policy if exists adj_read on public.clinicos_doctor_earning_adjustments;
create policy adj_read on public.clinicos_doctor_earning_adjustments for select to authenticated
  using (doctor_id = (select auth.uid()) or public.clinicos_is_owner(clinic_id) or public.clinicos_has_perm(clinic_id,'payroll.manage'));

alter table public.clinicos_invoices add column if not exists void_reason text;
alter table public.clinicos_invoices add column if not exists voided_at timestamptz;
alter table public.clinicos_invoices add column if not exists voided_by uuid;
alter table public.clinicos_invoices add column if not exists replaced_by uuid references public.clinicos_invoices(id);
create index if not exists clinicos_invoices_replaced_by_idx on public.clinicos_invoices (replaced_by);

-- header guard: allow → void only from inside clinicos_void_invoice, and only when nothing is still paid
create or replace function public.clinicos_guard_invoice_header()
 returns trigger language plpgsql security definer set search_path to '' as $function$
declare v_total numeric;v_paid numeric;v_expected text;
begin
if tg_op='INSERT' then
 if new.status<>'draft' then raise exception 'new invoices must start as draft' using errcode='42501';end if;
 return new;
end if;
if (old.id,old.clinic_id,old.branch_id,old.patient_id,old.number) is distinct from (new.id,new.clinic_id,new.branch_id,new.patient_id,new.number) then raise exception 'invoice identity immutable' using errcode='42501';end if;
if old.status='void' then
 if new.status<>'void' or (old.void_reason,old.voided_at,old.voided_by) is distinct from (new.void_reason,new.voided_at,new.voided_by)
   or (old.replaced_by is not null and new.replaced_by is distinct from old.replaced_by) then raise exception 'voided invoice is final' using errcode='42501'; end if;
 return new;
end if;
if new.status='void' then
 if coalesce(current_setting('clinicos.voiding',true),'')<>'on' then raise exception 'use clinicos_void_invoice' using errcode='42501'; end if;
 select coalesce(sum(amount),0) into v_paid from public.clinicos_net_invoice_payments where invoice_id=old.id;
 if v_paid<>0 then raise exception 'refund payments before voiding' using errcode='22023'; end if;
 if new.voided_at is null or new.voided_by is null or coalesce(length(btrim(new.void_reason)),0)<8 then raise exception 'void reason required' using errcode='22023'; end if;
 return new;
end if;
if new.void_reason is not null or new.voided_at is not null or new.voided_by is not null or new.replaced_by is not null then raise exception 'void fields are set only by voiding' using errcode='42501'; end if;
if old.status='draft' and new.status='issued' then
 if new.issued_at is null then raise exception 'issued_at required' using errcode='22023';end if;
 return new;
end if;
if old.status in ('issued','part_paid','paid') and new.status in ('issued','part_paid','paid') then
 select coalesce(sum(quantity*unit_price),0) into v_total from public.clinicos_invoice_items where invoice_id=old.id and clinic_id=old.clinic_id and branch_id=old.branch_id;
 select coalesce(sum(amount),0) into v_paid from public.clinicos_net_invoice_payments where invoice_id=old.id and clinic_id=old.clinic_id and branch_id=old.branch_id;
 v_expected:=case when v_total>0 and v_paid=v_total then 'paid' when v_paid>0 and v_paid<v_total then 'part_paid' else 'issued' end;
 if new.status<>v_expected or new.issued_at is distinct from old.issued_at then raise exception 'invoice state does not match ledger' using errcode='22023';end if;
 return new;
end if;
if old.status=new.status and old.issued_at is not distinct from new.issued_at then return new;end if;
raise exception 'invalid invoice state transition' using errcode='42501';
end $function$;

-- commission trigger: on leaving "paid" remove unpaid shares and claw back shares already paid out;
-- on becoming paid again, add missing shares and give back open clawbacks
create or replace function public.clinicos_trg_auto_commission()
 returns trigger language plpgsql security definer set search_path to '' as $function$
declare it record; cfg public.clinicos_compensation%rowtype; base numeric; fixed numeric; rate numeric; due numeric; er record; net numeric;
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
    for er in select d.* from public.clinicos_doctor_earnings d join public.clinicos_invoice_items x on x.id = d.invoice_item_id where x.invoice_id = new.id and d.paid_at is not null loop
      select coalesce(sum(amount),0) into net from public.clinicos_doctor_earning_adjustments where invoice_item_id = er.invoice_item_id and doctor_id = er.doctor_id;
      if net > 0 then
        insert into public.clinicos_doctor_earning_adjustments(clinic_id,branch_id,doctor_id,invoice_item_id,amount,reason)
        values (er.clinic_id, er.branch_id, er.doctor_id, er.invoice_item_id, -net, 'الفاتورة اندفعت تاني — إلغاء الخصم');
      end if;
    end loop;
  elsif old.status = 'paid' and new.status is distinct from 'paid' then
    delete from public.clinicos_doctor_earnings e using public.clinicos_invoice_items x
     where x.id = e.invoice_item_id and x.invoice_id = new.id and e.paid_at is null;
    for er in select d.* from public.clinicos_doctor_earnings d join public.clinicos_invoice_items x on x.id = d.invoice_item_id where x.invoice_id = new.id and d.paid_at is not null loop
      select coalesce(sum(amount),0) into net from public.clinicos_doctor_earning_adjustments where invoice_item_id = er.invoice_item_id and doctor_id = er.doctor_id;
      if net < er.amount then
        insert into public.clinicos_doctor_earning_adjustments(clinic_id,branch_id,doctor_id,invoice_item_id,amount,reason)
        values (er.clinic_id, er.branch_id, er.doctor_id, er.invoice_item_id, er.amount - net,
          case when new.status = 'void' then 'الفاتورة اتلغت بعد صرف النسبة' else 'فلوس اترجعت للمريض بعد صرف النسبة' end);
      end if;
    end loop;
  end if;
  return new;
end $function$;

create or replace function public.clinicos_void_invoice(p_invoice uuid, p_reason text, p_reissue boolean default false)
 returns jsonb language plpgsql security definer set search_path to '' as $function$
declare v public.clinicos_invoices%rowtype; p record; refunded jsonb := '{}'::jsonb; total_ref numeric := 0; new_id uuid; it record; nl uuid; r text := btrim(coalesce(p_reason,''));
begin
 if auth.uid() is null then raise exception 'authentication required' using errcode='42501'; end if;
 select * into v from public.clinicos_invoices where id=p_invoice for update;
 if not found or not public.clinicos_can_access_branch(v.clinic_id,v.branch_id,true) or not public.clinicos_is_owner(v.clinic_id) then raise exception 'owner permission required' using errcode='42501'; end if;
 if v.status='void' then raise exception 'invoice already void' using errcode='22023'; end if;
 if length(r) < 8 or length(r) > 300 then raise exception 'void reason required' using errcode='22023'; end if;
 if exists(select 1 from public.clinicos_claims c where c.invoice_id=v.id and c.status not in ('draft','rejected','cancelled')) then raise exception 'invoice is in an insurance claim; cancel the claim first' using errcode='22023'; end if;
 if exists(select 1 from public.clinicos_claims c join public.clinicos_einvoices e on e.claim_id=c.id where c.invoice_id=v.id and e.status in ('submitting','submitted','valid')) then raise exception 'e-invoice already sent to the tax authority' using errcode='22023'; end if;
 -- refund every payment that is not reversed yet
 for p in select ip.* from public.clinicos_invoice_payments ip where ip.invoice_id=v.id and not exists(select 1 from public.clinicos_invoice_payment_reversals x where x.payment_id=ip.id) order by ip.created_at loop
  insert into public.clinicos_invoice_payment_reversals(payment_id,clinic_id,branch_id,invoice_id,amount,reason,created_by)
  values(p.id,p.clinic_id,p.branch_id,p.invoice_id,p.amount,left('إلغاء الفاتورة: '||r,500),auth.uid());
  refunded := jsonb_set(refunded, array[p.method], to_jsonb(coalesce((refunded->>p.method)::numeric,0)+p.amount));
  total_ref := total_ref + p.amount;
 end loop;
 perform set_config('clinicos.voiding','on',true);
 update public.clinicos_invoices set status='void', void_reason=r, voided_at=now(), voided_by=auth.uid() where id=v.id;
 perform set_config('clinicos.voiding','',true);
 if coalesce(p_reissue,false) then
  new_id := public.clinicos_create_invoice(v.clinic_id, v.branch_id, v.patient_id, null);
  for it in select * from public.clinicos_invoice_items where invoice_id=v.id order by added_at nulls first, id loop
   insert into public.clinicos_invoice_items(clinic_id,branch_id,invoice_id,description,quantity,unit_price,service_id,performed_by,list_price,discount_amount,discount_note,coverage_id,added_by)
   values(it.clinic_id,it.branch_id,new_id,it.description,it.quantity,it.unit_price,it.service_id,it.performed_by,it.list_price,it.discount_amount,it.discount_note,it.coverage_id,auth.uid()) returning id into nl;
   update public.clinicos_treatment_plan_items set invoice_item_id=nl where invoice_item_id=it.id;
  end loop;
  perform set_config('clinicos.voiding','on',true);
  update public.clinicos_invoices set replaced_by=new_id where id=v.id;
  perform set_config('clinicos.voiding','',true);
 else
  -- treatment stays done but shows as not billed, so it can be billed again
  update public.clinicos_treatment_plan_items set invoice_item_id=null where invoice_item_id in (select id from public.clinicos_invoice_items where invoice_id=v.id);
 end if;
 perform public.clinicos_log_audit(v.clinic_id,v.branch_id,'invoice.void','invoice',v.id,jsonb_build_object('reason',r,'refunded',refunded,'new_invoice',new_id));
 return jsonb_build_object('refunded',total_ref,'by_method',refunded,'new_invoice',new_id);
end $function$;
revoke all on function public.clinicos_void_invoice(uuid,text,boolean) from public, anon;
grant execute on function public.clinicos_void_invoice(uuid,text,boolean) to authenticated;

-- owner marks a deduction as taken from the doctor's next payout
create or replace function public.clinicos_settle_earning_adjustment(p_adjustment uuid, p_reference text)
 returns void language plpgsql security definer set search_path to '' as $function$
declare a public.clinicos_doctor_earning_adjustments%rowtype;
begin
 select * into a from public.clinicos_doctor_earning_adjustments where id=p_adjustment for update;
 if not found or not public.clinicos_is_owner(a.clinic_id) then raise exception 'owner permission required' using errcode='42501'; end if;
 if a.settled_at is not null then raise exception 'already settled' using errcode='22023'; end if;
 if p_reference is null or length(btrim(p_reference)) not between 3 and 120 then raise exception 'reference required' using errcode='22023'; end if;
 update public.clinicos_doctor_earning_adjustments set settled_at=now(), settled_by=auth.uid(), settled_reference=btrim(p_reference) where id=a.id;
 perform public.clinicos_log_audit(a.clinic_id,a.branch_id,'earning.adjustment_settled','earning_adjustment',a.id,null);
end $function$;
revoke all on function public.clinicos_settle_earning_adjustment(uuid,text) from public, anon;
grant execute on function public.clinicos_settle_earning_adjustment(uuid,text) to authenticated;

-- earnings report: deductions per doctor and net still owed
create or replace function public.clinicos_doctor_earnings_report(p_clinic uuid, p_from date, p_to date)
 returns jsonb language plpgsql stable security definer set search_path to '' as $function$
declare tz text;
begin
  if not (public.clinicos_is_owner(p_clinic) or public.clinicos_has_perm(p_clinic, 'payroll.manage')) then raise exception 'not permitted' using errcode = '42501'; end if;
  tz := public.clinicos_clinic_tz(p_clinic);
  return jsonb_build_object(
    'collected', (select coalesce(sum(amount), 0) from public.clinicos_net_invoice_payments where clinic_id = p_clinic
                  and (created_at at time zone tz)::date between p_from and p_to),
    'doctors', coalesce((select jsonb_agg(x order by x.revenue desc) from (
      select e.doctor_id, coalesce((select em.full_name from public.clinicos_employees em where em.clinic_id = p_clinic and em.user_id = e.doctor_id limit 1), u.email) as name,
             count(*) services, sum(e.basis) revenue, sum(e.amount) share, sum(e.basis) - sum(e.amount) clinic_share,
             coalesce(sum(e.amount) filter (where e.paid_at is not null), 0) paid,
             coalesce(sum(e.amount) filter (where e.paid_at is null), 0) unpaid,
             (select coalesce(sum(o.amount), 0) from public.clinicos_doctor_earnings o where o.clinic_id = p_clinic and o.doctor_id = e.doctor_id and o.paid_at is null) unpaid_all_time,
             (select coalesce(sum(a.amount), 0) from public.clinicos_doctor_earning_adjustments a where a.clinic_id = p_clinic and a.doctor_id = e.doctor_id and a.settled_at is null) deductions_open,
             (select coalesce(sum(o.amount), 0) from public.clinicos_doctor_earnings o where o.clinic_id = p_clinic and o.doctor_id = e.doctor_id and o.paid_at is null)
              - (select coalesce(sum(a.amount), 0) from public.clinicos_doctor_earning_adjustments a where a.clinic_id = p_clinic and a.doctor_id = e.doctor_id and a.settled_at is null) net_due
      from public.clinicos_doctor_earnings e join auth.users u on u.id = e.doctor_id
      where e.clinic_id = p_clinic and (e.recorded_at at time zone tz)::date between p_from and p_to
      group by e.doctor_id, u.email) x), '[]'::jsonb),
    'adjustments', coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'doctor_id',a.doctor_id,
        'doctor',coalesce((select em.full_name from public.clinicos_employees em where em.clinic_id=p_clinic and em.user_id=a.doctor_id limit 1),'—'),
        'amount',a.amount,'reason',a.reason,'created_at',a.created_at,'service',i.description,'invoice',inv.number) order by a.created_at desc)
      from public.clinicos_doctor_earning_adjustments a left join public.clinicos_invoice_items i on i.id=a.invoice_item_id left join public.clinicos_invoices inv on inv.id=i.invoice_id
      where a.clinic_id=p_clinic and a.settled_at is null), '[]'::jsonb));
end $function$;

-- doctor's own open deductions
create or replace function public.clinicos_my_earning_adjustments(p_clinic uuid)
 returns table(id uuid, created_at timestamptz, amount numeric, reason text, service text, invoice_number text, settled_at timestamptz)
 language sql stable security definer set search_path to '' as $$
  select a.id, a.created_at, a.amount, a.reason, i.description, inv.number, a.settled_at
  from public.clinicos_doctor_earning_adjustments a
  left join public.clinicos_invoice_items i on i.id=a.invoice_item_id left join public.clinicos_invoices inv on inv.id=i.invoice_id
  where a.clinic_id=p_clinic and a.doctor_id=(select auth.uid())
    and exists(select 1 from public.clinic_memberships m where m.clinic_id=p_clinic and m.user_id=(select auth.uid()) and m.active)
  order by a.created_at desc limit 200
$$;
revoke all on function public.clinicos_my_earning_adjustments(uuid) from public, anon;
grant execute on function public.clinicos_my_earning_adjustments(uuid) to authenticated;

-- revenue must not count cancelled invoices
do $$ declare d text; begin
  d := pg_get_functiondef('public.clinicos_financial_report'::regproc);
  if position('status<>''draft''' in d) > 0 then
    d := replace(d, 'status<>''draft''', 'status not in (''draft'',''void'')');
    execute d;
  end if;
end $$;
