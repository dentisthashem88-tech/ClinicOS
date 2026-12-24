-- Block cash movements on a cash day that is already closed (reopen it first)
create or replace function public.clinicos_cash_day_closed(p_branch uuid, p_day date)
returns boolean language sql stable security definer set search_path=public as $$
 select exists(select 1 from public.clinicos_cash_closings where branch_id=p_branch and day=p_day)
$$;
revoke all on function public.clinicos_cash_day_closed(uuid,date) from public, anon;

create or replace function public.clinicos_guard_cash_closed()
returns trigger language plpgsql security definer set search_path=public as $$
declare tz text; d date; m text; br uuid; c uuid;
begin
 if tg_table_name='clinicos_expenses' then
  if tg_op='INSERT' then
   if new.payment_method='cash' and new.status='recorded' and public.clinicos_cash_day_closed(new.branch_id,new.expense_date) then
    raise exception 'cash day closed — reopen it first' using errcode='22023'; end if;
  else
   if (old.payment_method='cash' and old.status='recorded' and public.clinicos_cash_day_closed(old.branch_id,old.expense_date)
       and (new.status is distinct from old.status or new.amount is distinct from old.amount or new.expense_date is distinct from old.expense_date
            or new.payment_method is distinct from old.payment_method or new.branch_id is distinct from old.branch_id))
   or (new.payment_method='cash' and new.status='recorded' and public.clinicos_cash_day_closed(new.branch_id,new.expense_date)
       and (new.amount is distinct from old.amount or new.expense_date is distinct from old.expense_date
            or new.payment_method is distinct from old.payment_method or new.status is distinct from old.status)) then
    raise exception 'cash day closed — reopen it first' using errcode='22023'; end if;
  end if;
  return new;
 end if;
 if tg_table_name='clinicos_invoice_payments' then
  m := new.method; br := new.branch_id; c := new.clinic_id;
 else -- reversals
  select p.method into m from public.clinicos_invoice_payments p where p.id=new.payment_id;
  br := new.branch_id; c := new.clinic_id;
 end if;
 if m='cash' then
  tz := coalesce((select nullif(timezone,'') from public.clinicos_clinic_settings where clinic_id=c),'Africa/Cairo');
  d := (coalesce(new.created_at,now()) at time zone tz)::date;
  if public.clinicos_cash_day_closed(br,d) then raise exception 'cash day closed — reopen it first' using errcode='22023'; end if;
 end if;
 return new;
end $$;

drop trigger if exists clinicos_z_cash_closed on public.clinicos_expenses;
create trigger clinicos_z_cash_closed before insert or update on public.clinicos_expenses
 for each row execute function public.clinicos_guard_cash_closed();
drop trigger if exists clinicos_z_cash_closed on public.clinicos_invoice_payments;
create trigger clinicos_z_cash_closed before insert on public.clinicos_invoice_payments
 for each row execute function public.clinicos_guard_cash_closed();
drop trigger if exists clinicos_z_cash_closed on public.clinicos_invoice_payment_reversals;
create trigger clinicos_z_cash_closed before insert on public.clinicos_invoice_payment_reversals
 for each row execute function public.clinicos_guard_cash_closed();
