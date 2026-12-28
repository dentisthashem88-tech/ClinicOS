-- Implant cost on a service, like the lab cost: it is part of the service cost, and the doctor's commission is
-- worked out after taking off the lab and implant cost. Turned on automatically for every doctor of the clinic.
alter table public.clinicos_services add column if not exists implant_cost numeric(12,2) not null default 0 check (implant_cost >= 0);

-- the clinic's implant services had the implant price in the lab field: move it to the implant field (same total cost)
update public.clinicos_services set implant_cost = lab_cost, lab_cost = 0
 where clinic_id = 'a1448bd3-692b-4e81-b624-995f6682ce4f' and name ~ 'زراع' and lab_cost > 0 and implant_cost = 0;

-- what is taken off before the doctor's percentage: lab (actual lab order, else the service's lab cost) + implant cost
create or replace function public.clinicos_item_lab_cost(p_item uuid)
returns numeric language sql stable security definer set search_path='' as $$
  select coalesce(
    (select sum(o.cost) from public.clinicos_lab_orders o where o.invoice_item_id=p_item and o.status<>'cancelled' and o.cost is not null having count(*)>0),
    (select s.lab_cost * x.quantity from public.clinicos_invoice_items x join public.clinicos_services s on s.id=x.service_id where x.id=p_item),
    0)
  + coalesce((select s.implant_cost * x.quantity from public.clinicos_invoice_items x join public.clinicos_services s on s.id=x.service_id where x.id=p_item), 0)
$$;

-- pricing: the implant cost is part of the service cost
do $m$
declare d text;
begin
 d := pg_get_functiondef('public.clinicos_price_suggestions(uuid)'::regprocedure);
 if position('implant_cost' in d) > 0 then return; end if;
 d := replace(d, 's.waste_cost wc, s.lab_cost lc,', 's.waste_cost wc, s.lab_cost + coalesce(s.implant_cost,0) lc,');
 if position('implant_cost' in d) = 0 then raise exception 'price_suggestions patch did not apply'; end if;
 execute d;
end $m$;

create or replace function public.clinicos_set_service_implant_cost(p_service uuid, p_cost numeric)
returns void language plpgsql security definer set search_path='' as $$
declare s record;
begin
 select id, clinic_id, implant_cost into s from public.clinicos_services where id=p_service;
 if s.id is null or not public.clinicos_has_perm(s.clinic_id,'pricing.manage') or not public.clinicos_clinic_writable(s.clinic_id) then raise exception 'pricing not permitted' using errcode='42501'; end if;
 if p_cost is null or p_cost < 0 or p_cost > 10000000 then raise exception 'invalid item price' using errcode='22023'; end if;
 update public.clinicos_services set implant_cost=round(p_cost,2) where id=s.id;
 perform public.clinicos_log_audit(s.clinic_id,null,'service.implant_cost','service',s.id,jsonb_build_object('before',s.implant_cost,'after',round(p_cost,2)),null);
end $$;
revoke all on function public.clinicos_set_service_implant_cost(uuid,numeric) from public, anon;
grant execute on function public.clinicos_set_service_implant_cost(uuid,numeric) to authenticated;

-- automatic for every doctor: commission after lab and implant cost (new rules default to it too)
alter table public.clinicos_compensation alter column deduct_lab set default true;
update public.clinicos_compensation set deduct_lab = true where clinic_id = 'a1448bd3-692b-4e81-b624-995f6682ce4f' and not deduct_lab;
