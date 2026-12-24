-- Voiding an invoice now handles packages sold on it: blocks if sessions used; cancels them, or moves them to the reissued invoice
do $m$
declare d text;
begin
 d := pg_get_functiondef('public.clinicos_void_invoice(uuid,text,boolean)'::regprocedure);
 if position('clinicos_patient_packages' in d) > 0 then return; end if;
 d := replace(d, $a$ for p in select ip.* from public.clinicos_invoice_payments ip$a$,
  $a$ if exists(select 1 from public.clinicos_patient_packages pp join public.clinicos_invoice_items ii on ii.id=pp.invoice_item_id
   where ii.invoice_id=v.id and pp.status<>'cancelled' and pp.sessions_used>0) then
  raise exception 'package sessions already used; reverse them first' using errcode='22023'; end if;
 for p in select ip.* from public.clinicos_invoice_payments ip$a$);
 d := replace(d, $a$   update public.clinicos_lab_orders set invoice_item_id=nl where invoice_item_id=it.id;$a$,
  $a$   update public.clinicos_lab_orders set invoice_item_id=nl where invoice_item_id=it.id;
   update public.clinicos_patient_packages set invoice_item_id=nl where invoice_item_id=it.id;$a$);
 d := replace(d, $a$ else
  update public.clinicos_treatment_plan_items set invoice_item_id=null$a$,
  $a$ else
  update public.clinicos_patient_packages set status='cancelled', cancel_reason=left('إلغاء الفاتورة: '||r,300), cancelled_at=now(), cancelled_by=auth.uid()
   where status='active' and invoice_item_id in (select id from public.clinicos_invoice_items where invoice_id=v.id);
  update public.clinicos_treatment_plan_items set invoice_item_id=null$a$);
 if (length(d) - length(replace(d,'clinicos_patient_packages','')))/length('clinicos_patient_packages') <> 3 then
  raise exception 'void_invoice patch did not apply cleanly'; end if;
 execute d;
end $m$;
