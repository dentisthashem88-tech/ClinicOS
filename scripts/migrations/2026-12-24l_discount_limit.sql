-- Maximum discount per invoice line; above it needs the owner or the billing.discount_any permission
alter table public.clinicos_clinic_settings add column if not exists max_discount_percent numeric(5,2) default 20
 check (max_discount_percent is null or max_discount_percent between 0 and 100);
update public.clinicos_clinic_settings set max_discount_percent=20 where max_discount_percent is null;

insert into public.clinicos_permissions(code,label_ar,category,module)
values('billing.discount_any','خصم أكبر من الحد المسموح','finance','billing') on conflict (code) do nothing;
insert into public.clinicos_role_permissions(role,permission) values('deputy_owner','billing.discount_any') on conflict do nothing;

create or replace function public.clinicos_guard_discount_limit()
returns trigger language plpgsql security definer set search_path=public as $$
declare lim numeric; gross numeric;
begin
 if auth.uid() is null or coalesce(new.discount_amount,0) <= 0 then return new; end if;
 if tg_op='UPDATE' and new.discount_amount is not distinct from old.discount_amount and new.quantity is not distinct from old.quantity
    and new.list_price is not distinct from old.list_price then return new; end if;
 gross := coalesce(new.list_price,new.unit_price) * new.quantity;
 if gross <= 0 then return new; end if;
 select max_discount_percent into lim from public.clinicos_clinic_settings where clinic_id=new.clinic_id;
 lim := coalesce(lim, 20);
 if new.discount_amount > round(gross*lim/100,2) + 0.01 and not public.clinicos_has_perm(new.clinic_id,'billing.discount_any') then
  raise exception 'discount above allowed limit (% %%)', lim using errcode='42501';
 end if;
 return new;
end $$;
drop trigger if exists clinicos_discount_limit on public.clinicos_invoice_items;
create trigger clinicos_discount_limit before insert or update on public.clinicos_invoice_items
 for each row execute function public.clinicos_guard_discount_limit();

create or replace function public.clinicos_set_max_discount(p_clinic uuid, p_percent numeric)
returns void language plpgsql security definer set search_path=public as $$
begin
 if not public.clinicos_is_owner(p_clinic) then raise exception 'owner permission required' using errcode='42501'; end if;
 if p_percent is null or p_percent < 0 or p_percent > 100 then raise exception 'invalid discount' using errcode='22023'; end if;
 insert into public.clinicos_clinic_settings(clinic_id, max_discount_percent) values(p_clinic, p_percent)
 on conflict (clinic_id) do update set max_discount_percent=excluded.max_discount_percent, updated_by=auth.uid(), updated_at=now();
 perform public.clinicos_log_audit(p_clinic,null,'settings.max_discount','clinic',p_clinic,jsonb_build_object('percent',p_percent),null);
end $$;
revoke all on function public.clinicos_set_max_discount(uuid,numeric) from public, anon;
grant execute on function public.clinicos_set_max_discount(uuid,numeric) to authenticated;
