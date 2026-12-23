-- 6) When an invoice is issued, the materials of each service on it (its recipe) are taken out of stock
--    automatically: first from the clinic shelf, then the store, oldest expiry first, never expired lots.
--    A shortage never blocks billing; it is written to the audit log.
-- 7) Expired lots can't be handed out or used; they can only be moved to waste.

alter table public.clinicos_pricing_settings add column if not exists auto_consume boolean not null default true;

create or replace function public.clinicos_consume_invoice_materials(p_invoice uuid)
 returns jsonb language plpgsql security definer set search_path to '' as $function$
declare v public.clinicos_invoices%rowtype; it record; m record; r record; need numeric; take numeric; today date; short jsonb := '[]'::jsonb; used numeric := 0;
begin
 select * into v from public.clinicos_invoices where id=p_invoice;
 if not found then return null; end if;
 today := (now() at time zone public.clinicos_clinic_tz(v.clinic_id))::date;
 for it in select x.* from public.clinicos_invoice_items x where x.invoice_id=v.id and x.service_id is not null
            and not exists(select 1 from public.clinicos_stock_movements sm where sm.invoice_item_id=x.id) loop
  for m in select sm.item_id, sm.quantity uses, ii.uses_per_pack upp, ii.name from public.clinicos_service_materials sm
           join public.clinicos_inventory_items ii on ii.id=sm.item_id where sm.service_id=it.service_id and sm.quantity>0 loop
   need := round(m.uses * it.quantity / greatest(m.upp,0.0001), 4);
   for r in select l.id, mv.location, sum(mv.quantity_delta) bal
            from public.clinicos_inventory_lots l join public.clinicos_stock_movements mv on mv.lot_id=l.id
            where l.branch_id=v.branch_id and l.item_id=m.item_id and (l.expires_on is null or l.expires_on>=today)
            group by l.id, mv.location having sum(mv.quantity_delta)>0
            order by case when mv.location='clinic' then 0 else 1 end, min(l.expires_on) nulls last, min(l.received_at) loop
    exit when need<=0;
    take := least(need, r.bal);
    insert into public.clinicos_stock_movements(clinic_id,branch_id,lot_id,quantity_delta,reason,location,note,invoice_item_id,service_id)
    values(v.clinic_id,v.branch_id,r.id,-take,'usage',r.location,'فاتورة '||v.number,it.id,it.service_id);
    need := need - take; used := used + take;
   end loop;
   if need > 0 then short := short || jsonb_build_object('item',m.name,'missing',round(need,3)); end if;
  end loop;
 end loop;
 if jsonb_array_length(short) > 0 then
  perform public.clinicos_log_audit(v.clinic_id,v.branch_id,'inventory.shortage','invoice',v.id,jsonb_build_object('missing',short));
 end if;
 return jsonb_build_object('used',used,'short',short);
end $function$;
revoke all on function public.clinicos_consume_invoice_materials(uuid) from public, anon, authenticated;

create or replace function public.clinicos_trg_invoice_consume()
 returns trigger language plpgsql security definer set search_path to '' as $$
begin
 if old.status='draft' and new.status='issued'
    and coalesce((select ps.auto_consume from public.clinicos_pricing_settings ps where ps.branch_id=new.branch_id), true) then
   perform public.clinicos_consume_invoice_materials(new.id);
 end if;
 return new;
end $$;
revoke all on function public.clinicos_trg_invoice_consume() from public, anon, authenticated;
drop trigger if exists clinicos_invoice_consume on public.clinicos_invoices;
create trigger clinicos_invoice_consume after update of status on public.clinicos_invoices
  for each row execute function public.clinicos_trg_invoice_consume();

create or replace function public.clinicos_move_stock(p_branch uuid, p_item uuid, p_qty numeric, p_from text, p_to text, p_note text DEFAULT NULL::text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
declare v_c uuid; left_q numeric := p_qty; take numeric; r record; val numeric := 0; it record; today date; avail numeric; expired numeric;
begin
 select clinic_id into v_c from public.branches where id=p_branch;
 if v_c is null or not public.clinicos_can_access_branch(v_c,p_branch,true) or not public.clinicos_has_perm(v_c,'inventory.write') or not public.clinicos_clinic_writable(v_c)
  then raise exception 'inventory not permitted' using errcode='42501'; end if;
 select * into it from public.clinicos_inventory_items where id=p_item and clinic_id=v_c;
 if it.id is null then raise exception 'item not found' using errcode='22023'; end if;
 if p_qty is null or p_qty<=0 then raise exception 'invalid quantity' using errcode='22023'; end if;
 if p_from not in ('store','clinic') or p_to not in ('store','clinic','used','waste') or p_from=p_to then raise exception 'invalid movement' using errcode='22023'; end if;
 if p_to='waste' and coalesce(length(btrim(p_note)),0)<2 then raise exception 'reason required' using errcode='22023'; end if;
 today := (now() at time zone public.clinicos_clinic_tz(v_c))::date;
 select coalesce(sum(m.quantity_delta) filter (where p_to='waste' or l.expires_on is null or l.expires_on>=today),0),
        coalesce(sum(m.quantity_delta) filter (where l.expires_on<today),0)
   into avail, expired
   from public.clinicos_stock_movements m join public.clinicos_inventory_lots l on l.id=m.lot_id
  where l.branch_id=p_branch and l.item_id=p_item and m.location=p_from;
 if avail < p_qty then
  if avail + expired >= p_qty then raise exception 'expired stock — move it to waste' using errcode='23514'; end if;
  raise exception 'insufficient stock' using errcode='23514';
 end if;
 for r in select l.id, l.unit_cost, sum(m.quantity_delta) bal from public.clinicos_inventory_lots l join public.clinicos_stock_movements m on m.lot_id=l.id and m.location=p_from
   where l.branch_id=p_branch and l.item_id=p_item and (p_to='waste' or l.expires_on is null or l.expires_on>=today)
   group by l.id having sum(m.quantity_delta)>0
   order by case when p_to='waste' and min(l.expires_on)<today then 0 else 1 end, min(l.expires_on) nulls last, min(l.received_at) loop
  exit when left_q<=0;
  take := least(left_q, r.bal);
  insert into public.clinicos_stock_movements(clinic_id,branch_id,lot_id,quantity_delta,reason,location,note,unit_cost)
  values(v_c,p_branch,r.id,-take,case when p_to in ('store','clinic') then 'transfer_out' when p_to='used' then 'usage' else 'adjustment' end,p_from,nullif(btrim(p_note),''),r.unit_cost);
  if p_to in ('store','clinic') then
   insert into public.clinicos_stock_movements(clinic_id,branch_id,lot_id,quantity_delta,reason,location,note,unit_cost)
   values(v_c,p_branch,r.id,take,'transfer_in',p_to,nullif(btrim(p_note),''),r.unit_cost);
  end if;
  val := val + take*coalesce(r.unit_cost,it.pack_price,0);
  left_q := left_q - take;
 end loop;
 perform public.clinicos_log_audit(v_c,p_branch,'inventory.move','inventory_item',p_item,jsonb_build_object('qty',p_qty,'from',p_from,'to',p_to,'value',round(val,2)));
 return jsonb_build_object('value',round(val,2));
end $function$;
