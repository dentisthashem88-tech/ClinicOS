-- 9) Lab cases: teeth, shade, type of work, material, cost, try-in stages, doctor, link to the plan item / invoice line.
-- 8) Doctor commission can be calculated after taking off the lab cost (per doctor setting).

alter table public.clinicos_lab_orders
  add column if not exists teeth smallint[],
  add column if not exists shade text,
  add column if not exists work_type text,
  add column if not exists material text,
  add column if not exists stage text,
  add column if not exists stage_log jsonb not null default '[]'::jsonb,
  add column if not exists cost numeric,
  add column if not exists doctor_id uuid,
  add column if not exists plan_item_id uuid references public.clinicos_treatment_plan_items(id),
  add column if not exists invoice_item_id uuid references public.clinicos_invoice_items(id),
  add column if not exists notes text;
alter table public.clinicos_lab_orders drop constraint if exists clinicos_lab_orders_cost_chk;
alter table public.clinicos_lab_orders add constraint clinicos_lab_orders_cost_chk check (cost is null or (cost >= 0 and cost::text not in ('NaN','Infinity')));
alter table public.clinicos_lab_orders drop constraint if exists clinicos_lab_orders_text_chk;
alter table public.clinicos_lab_orders add constraint clinicos_lab_orders_text_chk check (coalesce(length(shade),0)<=40 and coalesce(length(material),0)<=80 and coalesce(length(notes),0)<=1000 and coalesce(length(work_type),0)<=40 and coalesce(length(stage),0)<=40);
create index if not exists clinicos_lab_orders_invoice_item_idx on public.clinicos_lab_orders (invoice_item_id);
create index if not exists clinicos_lab_orders_plan_item_idx on public.clinicos_lab_orders (plan_item_id);
create index if not exists clinicos_lab_orders_doctor_idx on public.clinicos_lab_orders (doctor_id);

create or replace function public.clinicos_valid_teeth(p smallint[]) returns boolean language sql immutable set search_path to '' as $$
  select p is null or not exists(select 1 from unnest(p) t where not ((t between 11 and 18) or (t between 21 and 28) or (t between 31 and 38) or (t between 41 and 48)
     or (t between 51 and 55) or (t between 61 and 65) or (t between 71 and 75) or (t between 81 and 85)))
$$;
alter table public.clinicos_lab_orders drop constraint if exists clinicos_lab_orders_teeth_chk;
alter table public.clinicos_lab_orders add constraint clinicos_lab_orders_teeth_chk check (public.clinicos_valid_teeth(teeth));

-- save the case details (stage changes are kept in stage_log with time and user)
create or replace function public.clinicos_save_lab_details(p_order uuid, p_data jsonb)
 returns void language plpgsql security definer set search_path to '' as $function$
declare v public.clinicos_lab_orders%rowtype; st text; t smallint[]; ii uuid; pi uuid;
begin
 select * into v from public.clinicos_lab_orders where id=p_order for update;
 if not found or not public.clinicos_can_access_branch(v.clinic_id,v.branch_id,true) or not public.clinicos_has_perm(v.clinic_id,'lab.write') then raise exception 'not authorized for lab order' using errcode='42501'; end if;
 if v.status in ('delivered','cancelled') and (p_data ? 'cost') is false and (p_data ? 'invoice_item_id') is false then raise exception 'lab order closed' using errcode='22023'; end if;
 if p_data ? 'teeth' then
   select array_agg(x::smallint order by x::smallint) into t from jsonb_array_elements_text(coalesce(p_data->'teeth','[]'::jsonb)) x;
   if not public.clinicos_valid_teeth(t) then raise exception 'invalid tooth number' using errcode='22023'; end if;
 else t := v.teeth; end if;
 st := case when p_data ? 'stage' then nullif(btrim(p_data->>'stage'),'') else v.stage end;
 if p_data ? 'invoice_item_id' and nullif(p_data->>'invoice_item_id','') is not null then
   select x.id into ii from public.clinicos_invoice_items x join public.clinicos_invoices i on i.id=x.invoice_id
    where x.id=(p_data->>'invoice_item_id')::uuid and i.patient_id=v.patient_id and i.clinic_id=v.clinic_id and i.status<>'void';
   if ii is null then raise exception 'invoice line not for this patient' using errcode='22023'; end if;
 else ii := case when p_data ? 'invoice_item_id' then null else v.invoice_item_id end; end if;
 if p_data ? 'plan_item_id' and nullif(p_data->>'plan_item_id','') is not null then
   select id into pi from public.clinicos_treatment_plan_items where id=(p_data->>'plan_item_id')::uuid and patient_id=v.patient_id;
   if pi is null then raise exception 'plan item not for this patient' using errcode='22023'; end if;
 else pi := case when p_data ? 'plan_item_id' then null else v.plan_item_id end; end if;
 update public.clinicos_lab_orders set
   teeth = t,
   shade = case when p_data ? 'shade' then nullif(btrim(p_data->>'shade'),'') else shade end,
   work_type = case when p_data ? 'work_type' then nullif(btrim(p_data->>'work_type'),'') else work_type end,
   material = case when p_data ? 'material' then nullif(btrim(p_data->>'material'),'') else material end,
   external_lab = case when p_data ? 'external_lab' then nullif(btrim(p_data->>'external_lab'),'') else external_lab end,
   due_at = case when p_data ? 'due_at' then nullif(p_data->>'due_at','')::timestamptz else due_at end,
   cost = case when p_data ? 'cost' then nullif(p_data->>'cost','')::numeric else cost end,
   doctor_id = case when p_data ? 'doctor_id' then nullif(p_data->>'doctor_id','')::uuid else doctor_id end,
   notes = case when p_data ? 'notes' then nullif(btrim(p_data->>'notes'),'') else notes end,
   plan_item_id = pi, invoice_item_id = ii,
   stage = st,
   stage_log = case when st is distinct from v.stage and st is not null then stage_log || jsonb_build_array(jsonb_build_object('stage',st,'at',now(),'by',auth.uid())) else stage_log end
 where id=p_order;
end $function$;
revoke all on function public.clinicos_save_lab_details(uuid,jsonb) from public, anon;
grant execute on function public.clinicos_save_lab_details(uuid,jsonb) to authenticated;

-- lab cost of one invoice line: real lab cases linked to it, else the service's standard lab cost
create or replace function public.clinicos_item_lab_cost(p_item uuid)
 returns numeric language sql stable security definer set search_path to '' as $$
  select coalesce(
    (select sum(o.cost) from public.clinicos_lab_orders o where o.invoice_item_id=p_item and o.status<>'cancelled' and o.cost is not null having count(*)>0),
    (select s.lab_cost * x.quantity from public.clinicos_invoice_items x join public.clinicos_services s on s.id=x.service_id where x.id=p_item),
    0)
$$;
revoke all on function public.clinicos_item_lab_cost(uuid) from public, anon, authenticated;

alter table public.clinicos_compensation add column if not exists deduct_lab boolean not null default false;
alter table public.clinicos_doctor_earnings add column if not exists lab_deducted numeric not null default 0;

create or replace function public.clinicos_trg_auto_commission()
 returns trigger language plpgsql security definer set search_path to '' as $function$
declare it record; cfg public.clinicos_compensation%rowtype; base numeric; fixed numeric; rate numeric; due numeric; er record; net numeric; lab numeric;
begin
  if new.status = 'paid' and old.status is distinct from 'paid' then
    for it in select * from public.clinicos_invoice_items x where x.invoice_id = new.id and x.performed_by is not null and x.service_id is not null
              and not exists(select 1 from public.clinicos_doctor_earnings e where e.invoice_item_id = x.id) loop
      select * into cfg from public.clinicos_compensation where clinic_id = it.clinic_id and branch_id = it.branch_id and user_id = it.performed_by;
      if cfg.id is null then continue; end if;
      lab := case when cfg.deduct_lab then least(public.clinicos_item_lab_cost(it.id), it.quantity * it.unit_price) else 0 end;
      base := it.quantity * it.unit_price - lab;
      fixed := case when cfg.model in ('fixed','mixed') then cfg.fixed_amount * it.quantity else 0 end;
      rate := case when cfg.model in ('percent','mixed') then cfg.percentage else 0 end;
      due := round(fixed + base * rate / 100, 2);
      if due <= 0 then continue; end if;
      insert into public.clinicos_doctor_earnings(invoice_item_id, clinic_id, branch_id, doctor_id, basis, fixed_component, percentage, amount, recorded_by, auto, lab_deducted)
      values (it.id, it.clinic_id, it.branch_id, it.performed_by, base, fixed, rate, due, coalesce(auth.uid(), it.performed_by), true, lab);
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

create or replace function public.clinicos_record_doctor_earning(p_invoice_item uuid, p_doctor uuid)
 RETURNS numeric LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
declare item public.clinicos_invoice_items%rowtype; invoice public.clinicos_invoices%rowtype;
 config public.clinicos_compensation%rowtype; base numeric; fixed numeric; rate numeric; due numeric; lab numeric;
begin
 select * into item from public.clinicos_invoice_items where id=p_invoice_item;
 if not found or not public.clinicos_can_access_branch(item.clinic_id,item.branch_id,true)
 or not exists(select 1 from public.clinic_memberships where clinic_id=item.clinic_id and user_id=auth.uid() and role='owner' and active)
 then raise exception 'earning recording denied' using errcode='42501';end if;
 select * into invoice from public.clinicos_invoices where id=item.invoice_id for update;
 if invoice.status<>'paid' or item.service_id is null then raise exception 'fully paid service line required' using errcode='22023';end if;
 if not public.clinicos_is_practitioner(item.clinic_id, p_doctor, item.branch_id) then raise exception 'doctor not assigned to branch' using errcode='42501';end if;
 select * into config from public.clinicos_compensation where clinic_id=item.clinic_id and branch_id=item.branch_id and user_id=p_doctor;
 if not found then raise exception 'doctor compensation missing' using errcode='22023';end if;
 lab := case when config.deduct_lab then least(public.clinicos_item_lab_cost(item.id), item.quantity*item.unit_price) else 0 end;
 base:=item.quantity*item.unit_price - lab;
 fixed:=case when config.model in ('fixed','mixed') then config.fixed_amount*item.quantity else 0 end;
 rate:=case when config.model in ('percent','mixed') then config.percentage else 0 end;
 due:=round(fixed+base*rate/100,2);
 if due<=0 then raise exception 'positive earning required' using errcode='22023';end if;
 insert into public.clinicos_doctor_earnings(invoice_item_id,clinic_id,branch_id,doctor_id,basis,fixed_component,percentage,amount,recorded_by,lab_deducted)
 values(item.id,item.clinic_id,item.branch_id,p_doctor,base,fixed,rate,due,auth.uid(),lab);
 insert into public.clinicos_audit(clinic_id,actor_id,action,entity_type,entity_id)
 values(item.clinic_id,auth.uid(),'record_doctor_earning','invoice_item',item.id);
 return due;
end $function$;

-- plan item → invoice line: carry its lab cases along; void+reissue: move lab cases to the new line
do $$ declare d text; begin
  d := pg_get_functiondef('public.clinicos_complete_plan_item'::regproc);
  if position('clinicos_lab_orders' in d) = 0 then
    d := replace(d, '    performed_by=doc, coverage_id=cov, added_by=auth.uid() where id=v_line;',
                    '    performed_by=doc, coverage_id=cov, added_by=auth.uid() where id=v_line;
  update public.clinicos_lab_orders set invoice_item_id=v_line where plan_item_id=p_item and invoice_item_id is null;');
    execute d;
  end if;
  d := pg_get_functiondef('public.clinicos_void_invoice'::regproc);
  if position('clinicos_lab_orders' in d) = 0 then
    d := replace(d, '   update public.clinicos_treatment_plan_items set invoice_item_id=nl where invoice_item_id=it.id;',
                    '   update public.clinicos_treatment_plan_items set invoice_item_id=nl where invoice_item_id=it.id;
   update public.clinicos_lab_orders set invoice_item_id=nl where invoice_item_id=it.id;');
    execute d;
  end if;
end $$;
