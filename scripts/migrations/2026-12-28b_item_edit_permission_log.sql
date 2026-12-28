-- Editing, discounting or removing a line on a patient's account needs the "billing.edit_items" permission
-- (the owner always has it; whoever added a line may fix it within 15 minutes). Every change is logged with the
-- patient, the amounts before/after and the difference, and shown in the daily report.
insert into public.clinicos_permissions(code,label_ar,category,module)
values('billing.edit_items','تعديل وإلغاء الخدمات والأسعار على حساب المريض','finance','billing') on conflict (code) do nothing;
insert into public.clinicos_role_permissions(role,permission) values('deputy_owner','billing.edit_items') on conflict do nothing;

create or replace function public.clinicos_can_edit_item(p_clinic uuid, p_added_by uuid, p_added_at timestamptz)
returns boolean language sql stable security definer set search_path='' as $$
 select public.clinicos_has_perm(p_clinic,'billing.edit_items')
  or (p_added_by = auth.uid() and p_added_at > now() - interval '15 minutes');
$$;
revoke all on function public.clinicos_can_edit_item(uuid,uuid,timestamptz) from public, anon;

create or replace function public.clinicos_log_item_change(it public.clinicos_invoice_items, p_kind text, p_before_net numeric, p_after_net numeric, p_extra jsonb, p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare pt record;
begin
 select pa.id, pa.full_name, pa.file_number into pt from public.clinicos_invoices i join public.patients pa on pa.id=i.patient_id where i.id=it.invoice_id;
 perform public.clinicos_log_audit(it.clinic_id, it.branch_id,
  case p_kind when 'remove' then 'visit.service_removed' when 'discount' then 'visit.service_updated' else 'visit.item_edited' end,
  'invoice_item', it.id,
  jsonb_build_object('kind',p_kind,'patient_id',pt.id,'patient',pt.full_name,'file_number',pt.file_number,'invoice_id',it.invoice_id,
   'description',it.description,'before_net',round(p_before_net,2),'after_net',round(p_after_net,2),'delta',round(p_after_net-p_before_net,2)) || coalesce(p_extra,'{}'::jsonb),
  p_reason);
end $$;
revoke all on function public.clinicos_log_item_change(public.clinicos_invoice_items,text,numeric,numeric,jsonb,text) from public, anon;

-- discount / contract / doctor on one line
create or replace function public.clinicos_update_visit_item(p_item uuid, p_discount_amount numeric default null, p_discount_note text default null, p_on_contract boolean default null, p_doctor uuid default null)
returns void language plpgsql security definer set search_path='' as $$
declare it public.clinicos_invoice_items%rowtype; inv record; gross numeric; unit numeric; disc numeric; cov uuid; before_net numeric; aft public.clinicos_invoice_items%rowtype;
begin
  select * into it from public.clinicos_invoice_items where id = p_item for update;
  select * into inv from public.clinicos_invoices where id = it.invoice_id;
  if it.id is null or not public.clinicos_can_access_branch(it.clinic_id, it.branch_id, true)
     or not (public.clinicos_has_perm(it.clinic_id, 'billing.write') or (it.added_by = auth.uid() and public.clinicos_has_perm(it.clinic_id, 'clinical.write')))
  then raise exception 'not permitted' using errcode = '42501'; end if;
  if inv.status <> 'draft' then raise exception 'invoice items locked after issuance' using errcode = '22023'; end if;
  before_net := it.quantity * it.unit_price;
  if p_discount_amount is not null and p_discount_amount is distinct from coalesce(it.discount_amount,0) then
    if not public.clinicos_can_edit_item(it.clinic_id, it.added_by, it.added_at) then raise exception 'edit items permission required' using errcode = '42501'; end if;
    gross := round(coalesce(it.list_price, it.unit_price) * it.quantity, 2);
    if p_discount_amount < 0 or p_discount_amount > gross then raise exception 'invalid discount' using errcode = '22023'; end if;
    unit := round((gross - p_discount_amount) / it.quantity, 2); disc := gross - unit * it.quantity;
    update public.clinicos_invoice_items set list_price = coalesce(list_price, unit_price), unit_price = unit, discount_amount = disc,
      discount_note = coalesce(nullif(btrim(p_discount_note), ''), discount_note) where id = it.id;
  elsif p_discount_note is not null then
    update public.clinicos_invoice_items set discount_note = coalesce(nullif(btrim(p_discount_note), ''), discount_note) where id = it.id;
  end if;
  if p_on_contract is not null then
    cov := case when p_on_contract then public.clinicos_active_coverage(inv.patient_id) end;
    if p_on_contract and cov is null then raise exception 'no active contract' using errcode = '22023'; end if;
    update public.clinicos_invoice_items set coverage_id = cov where id = it.id;
  end if;
  if p_doctor is not null and p_doctor is distinct from it.performed_by then
    if it.performed_by is not null and not public.clinicos_can_edit_item(it.clinic_id, it.added_by, it.added_at) then raise exception 'edit items permission required' using errcode = '42501'; end if;
    if not public.clinicos_is_practitioner(it.clinic_id, p_doctor, it.branch_id) then raise exception 'doctor not assigned to branch' using errcode = '22023'; end if;
    update public.clinicos_invoice_items set performed_by = p_doctor where id = it.id;
  end if;
  select * into aft from public.clinicos_invoice_items where id = it.id;
  if aft.unit_price is distinct from it.unit_price or aft.coverage_id is distinct from it.coverage_id or (aft.performed_by is distinct from it.performed_by and it.performed_by is not null) then
    perform public.clinicos_log_item_change(aft,
      case when aft.unit_price is distinct from it.unit_price then 'discount' else 'edit' end,
      before_net, aft.quantity*aft.unit_price,
      jsonb_build_object('discount_before',coalesce(it.discount_amount,0),'discount_after',coalesce(aft.discount_amount,0),'discount_note',aft.discount_note,
        'contract_before',it.coverage_id is not null,'contract_after',aft.coverage_id is not null,'doctor_before',it.performed_by,'doctor_after',aft.performed_by), null);
  end if;
end $$;

create or replace function public.clinicos_remove_visit_item(p_item uuid)
returns void language plpgsql security definer set search_path='' as $$
declare it public.clinicos_invoice_items%rowtype; st text;
begin
  select * into it from public.clinicos_invoice_items where id = p_item;
  if it.id is null or not public.clinicos_can_access_branch(it.clinic_id, it.branch_id, true)
     or not (public.clinicos_has_perm(it.clinic_id, 'billing.write') or (it.added_by = auth.uid() and public.clinicos_has_perm(it.clinic_id, 'clinical.write')))
  then raise exception 'not permitted' using errcode = '42501'; end if;
  if not public.clinicos_can_edit_item(it.clinic_id, it.added_by, it.added_at) then raise exception 'edit items permission required' using errcode = '42501'; end if;
  select status into st from public.clinicos_invoices where id = it.invoice_id;
  if st <> 'draft' then raise exception 'invoice items locked after issuance' using errcode = '22023'; end if;
  if exists(select 1 from public.clinicos_treatment_plan_items where invoice_item_id = it.id) then raise exception 'linked to a treatment plan item' using errcode = '22023'; end if;
  perform public.clinicos_log_item_change(it, 'remove', it.quantity*it.unit_price, 0, jsonb_build_object('qty',it.quantity,'price',coalesce(it.list_price,it.unit_price)), null);
  delete from public.clinicos_invoice_items where id = it.id;
end $$;

-- edit_visit_item: same permission + the common log line
do $m$
declare d text; i int; j int;
begin
 d := pg_get_functiondef('public.clinicos_edit_visit_item(uuid,uuid,numeric,numeric,text,numeric,text,uuid)'::regprocedure);
 if position('clinicos_can_edit_item' in d) > 0 then return; end if;
 d := replace(d, $a$ if st <> 'draft' then raise exception 'invoice items locked after issuance' using errcode='22023'; end if;$a$,
  $a$ if st <> 'draft' then raise exception 'invoice items locked after issuance' using errcode='22023'; end if;
 if not public.clinicos_can_edit_item(it.clinic_id, it.added_by, it.added_at) then raise exception 'edit items permission required' using errcode='42501'; end if;$a$);
 i := position($a$ perform public.clinicos_log_audit(it.clinic_id, it.branch_id, 'visit.item_edited'$a$ in d);
 j := position($a$ return jsonb_build_object('item',it.id,'net',unit*qty);$a$ in d);
 if i = 0 or j = 0 or position('clinicos_can_edit_item' in d) = 0 then raise exception 'edit_visit_item patch did not apply'; end if;
 d := substr(d,1,i-1) || $a$ perform public.clinicos_log_item_change((select x from public.clinicos_invoice_items x where x.id=it.id),
   case when coalesce(it.discount_amount,0) <> disc and svc is not distinct from it.service_id and qty=it.quantity and price=coalesce(it.list_price,it.unit_price) and descr=it.description then 'discount' else 'edit' end,
   it.quantity*it.unit_price, unit*qty,
   jsonb_build_object('before', jsonb_build_object('service',it.service_id,'description',it.description,'qty',it.quantity,'price',coalesce(it.list_price,it.unit_price),'discount',coalesce(it.discount_amount,0),'doctor',it.performed_by),
                      'after', jsonb_build_object('service',svc,'description',descr,'qty',qty,'price',price,'discount',disc,'doctor',perf)), null);
$a$ || substr(d, j);
 execute d;
end $m$;

-- custom lines: log them with the patient too (shown as "إضافة" in the daily report)
do $m$
declare d text;
begin
 d := pg_get_functiondef('public.clinicos_add_visit_custom(uuid,text,numeric,numeric,uuid,uuid)'::regprocedure);
 if position('clinicos_log_item_change' in d) > 0 then return; end if;
 d := replace(d, $a$  perform public.clinicos_log_audit(p.clinic_id, br, 'visit.custom_added', 'invoice_item', item,
    jsonb_build_object('description', d, 'qty', qty, 'price', p_unit_price), null);$a$,
  $a$  perform public.clinicos_log_audit(p.clinic_id, br, 'visit.custom_added', 'invoice_item', item,
    jsonb_build_object('kind','add','description', d, 'qty', qty, 'price', p_unit_price, 'patient_id', p.id,
      'patient', (select full_name from public.patients where id=p.id), 'before_net', 0, 'after_net', round(qty*p_unit_price,2), 'delta', round(qty*p_unit_price,2)), null);$a$);
 if position($a$'kind','add'$a$ in d) = 0 then raise exception 'add_visit_custom patch did not apply'; end if;
 execute d;
end $m$;

-- Daily report: every change made on patients' accounts that day (edits, discounts, extras, removals, voids, refunds)
create or replace function public.clinicos_daily_account_changes(p_branch uuid, p_day date)
returns table(at timestamptz, actor text, kind text, patient text, patient_id uuid, description text, before_net numeric, after_net numeric, delta numeric, details jsonb, reason text)
language plpgsql stable security definer set search_path='' as $$
declare v_c uuid; tz text; t0 timestamptz; t1 timestamptz;
begin
 select clinic_id into v_c from public.branches where id=p_branch;
 if v_c is null or not public.clinicos_can_access_branch(v_c,p_branch,false)
  or not (public.clinicos_has_perm(v_c,'reports.financial') or public.clinicos_has_perm(v_c,'audit.read') or public.clinicos_has_perm(v_c,'billing.edit_items')) then
  raise exception 'not permitted' using errcode='42501'; end if;
 tz := coalesce((select nullif(timezone,'') from public.clinicos_clinic_settings where clinic_id=v_c),'Africa/Cairo');
 t0 := (p_day::timestamp) at time zone tz; t1 := ((p_day+1)::timestamp) at time zone tz;
 return query
 select a.created_at,
  coalesce((select e.full_name from public.clinicos_employees e where e.clinic_id=v_c and e.user_id=a.actor_id limit 1),
           (select u.raw_user_meta_data->>'full_name' from auth.users u where u.id=a.actor_id), (select u.email::text from auth.users u where u.id=a.actor_id)),
  case a.action when 'visit.service_removed' then 'remove' when 'visit.service_updated' then coalesce(a.details->>'kind','discount')
   when 'visit.custom_added' then 'add' when 'invoice.void' then 'void' when 'payment.reversed' then 'refund' else coalesce(a.details->>'kind','edit') end,
  coalesce(a.details->>'patient', pi.full_name, pv.full_name),
  coalesce((a.details->>'patient_id')::uuid, pi.id, pv.id),
  coalesce(a.details->>'description', case when a.action='invoice.void' then 'إلغاء فاتورة #'||iv.number end),
  (a.details->>'before_net')::numeric, (a.details->>'after_net')::numeric,
  coalesce((a.details->>'delta')::numeric, case when a.action='invoice.void' then -(select coalesce(sum(x.value::numeric),0) from jsonb_each_text(coalesce(a.details->'refunded','{}'::jsonb)) x) end),
  a.details, coalesce(a.reason, a.details->>'reason')
 from public.clinicos_audit a
 left join public.clinicos_invoice_items it on a.entity_type='invoice_item' and it.id=a.entity_id
 left join public.clinicos_invoices ii on ii.id=it.invoice_id
 left join public.patients pi on pi.id=ii.patient_id
 left join public.clinicos_invoices iv on a.entity_type='invoice' and iv.id=a.entity_id
 left join public.patients pv on pv.id=iv.patient_id
 where a.clinic_id=v_c and (a.branch_id=p_branch or a.branch_id is null) and a.created_at>=t0 and a.created_at<t1
   and a.action in ('visit.item_edited','visit.service_updated','visit.service_removed','visit.custom_added','invoice.void')
 union all
 select r.created_at,
  coalesce((select e.full_name from public.clinicos_employees e where e.clinic_id=v_c and e.user_id=r.created_by limit 1),
           (select u.raw_user_meta_data->>'full_name' from auth.users u where u.id=r.created_by), (select u.email::text from auth.users u where u.id=r.created_by)),
  'refund', pa.full_name, pa.id, 'مرتجع دفعة من فاتورة #'||i.number, r.amount, 0::numeric, -r.amount,
  jsonb_build_object('method',py.method,'invoice_id',i.id), r.reason
 from public.clinicos_invoice_payment_reversals r
 join public.clinicos_invoice_payments py on py.id=r.payment_id
 join public.clinicos_invoices i on i.id=r.invoice_id
 join public.patients pa on pa.id=i.patient_id
 where r.clinic_id=v_c and r.branch_id=p_branch and r.created_at>=t0 and r.created_at<t1 and r.reason not like 'إلغاء الفاتورة:%'
 order by 1;
end $$;
revoke all on function public.clinicos_daily_account_changes(uuid,date) from public, anon;
grant execute on function public.clinicos_daily_account_changes(uuid,date) to authenticated;
