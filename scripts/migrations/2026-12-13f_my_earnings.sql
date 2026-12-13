-- A doctor's own earnings statement (no access to other doctors or to invoices beyond the line that earned the commission).
create or replace function public.clinicos_my_earnings(p_clinic uuid, p_from date, p_to date)
returns table(recorded_at timestamptz, service text, patient text, invoice_number text, basis numeric, percentage numeric, fixed_component numeric,
              amount numeric, paid_at timestamptz, payment_reference text, branch_name text)
language sql stable security definer set search_path to '' as $$
  select e.recorded_at, i.description, p.full_name, inv.number, e.basis, e.percentage, e.fixed_component, e.amount, e.paid_at, e.payment_reference, b.name
  from public.clinicos_doctor_earnings e
  join public.clinic_memberships m on m.clinic_id = e.clinic_id and m.user_id = (select auth.uid()) and m.active
  left join public.clinicos_invoice_items i on i.id = e.invoice_item_id
  left join public.clinicos_invoices inv on inv.id = i.invoice_id
  left join public.patients p on p.id = inv.patient_id
  left join public.branches b on b.id = e.branch_id
  where e.clinic_id = p_clinic and e.doctor_id = (select auth.uid())
    and e.recorded_at >= p_from and e.recorded_at < p_to + 1
  order by e.recorded_at desc
$$;

create or replace function public.clinicos_my_earnings_months(p_clinic uuid)
returns table(month text, services bigint, earned numeric, paid numeric, unpaid numeric)
language sql stable security definer set search_path to '' as $$
  select to_char(e.recorded_at at time zone 'Africa/Cairo', 'YYYY-MM'), count(*), sum(e.amount),
         coalesce(sum(e.amount) filter (where e.paid_at is not null), 0), coalesce(sum(e.amount) filter (where e.paid_at is null), 0)
  from public.clinicos_doctor_earnings e
  where e.clinic_id = p_clinic and e.doctor_id = (select auth.uid())
    and exists(select 1 from public.clinic_memberships m where m.clinic_id = p_clinic and m.user_id = (select auth.uid()) and m.active)
  group by 1 order by 1 desc limit 24
$$;
revoke execute on function public.clinicos_my_earnings(uuid, date, date) from public, anon;
revoke execute on function public.clinicos_my_earnings_months(uuid) from public, anon;
grant execute on function public.clinicos_my_earnings(uuid, date, date) to authenticated;
grant execute on function public.clinicos_my_earnings_months(uuid) to authenticated;
