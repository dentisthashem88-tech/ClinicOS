-- Expense date defaults to the clinic's local day (not the server's UTC day).
alter table public.clinicos_expenses alter column expense_date drop default;
create or replace function public.clinicos_expense_local_date()
 returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if new.expense_date is null then
    new.expense_date := (now() at time zone public.clinicos_clinic_tz(new.clinic_id))::date;
  end if;
  return new;
end $$;
revoke all on function public.clinicos_expense_local_date() from public, anon, authenticated;
drop trigger if exists clinicos_expense_local_date on public.clinicos_expenses;
create trigger clinicos_expense_local_date before insert on public.clinicos_expenses
  for each row execute function public.clinicos_expense_local_date();
do $$ declare d text; begin
  d := pg_get_functiondef('public.clinicos_record_expense(uuid,uuid,numeric,text,date,text,text,uuid)'::regprocedure);
  d := replace(d, 'if p_date > current_date + 1 then', 'if p_date > (now() at time zone public.clinicos_clinic_tz(v_c))::date + 1 then');
  execute d;
end $$;
