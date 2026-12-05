-- Emits SQL that reproduces the exact privileges of the API roles (PUBLIC, anon, authenticated, service_role)
-- on every public function, table, view and sequence of THIS database. Run on the source, apply on the target.
with roles as (select unnest(array['anon','authenticated','service_role']) r),
fn as (
  select p.oid, format('function public.%I(%s)', p.proname, pg_get_function_identity_arguments(p.oid)) obj, p.proacl acl
  from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind in ('f','p')
    and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
),
rel as (
  select c.oid, format('%s public.%I', case when c.relkind = 'S' then 'sequence' else 'table' end, c.relname) obj, c.relacl acl, c.relkind
  from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','v','m','S','p')
    and c.relname not like 'qa\_%'
    and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e')
),
stmts as (
  select 1 ord, obj, format('revoke all on %s from public, anon, authenticated, service_role;', obj) s from fn
  union all
  select 2, f.obj, case when f.acl is null then format('grant execute on %s to public;', f.obj)
                        else format('grant %s on %s to %s;', a.privilege_type, f.obj, case when a.grantee = 0 then 'public' else quote_ident(r.rolname) end) end
  from fn f
  left join lateral aclexplode(f.acl) a on true
  left join pg_roles r on r.oid = a.grantee
  where f.acl is null or a.grantee = 0 or r.rolname in (select r from roles)
  union all
  select 1, obj, format('revoke all on %s from public, anon, authenticated, service_role;', obj) from rel
  union all
  select 2, x.obj, format('grant %s on %s to %s;', a.privilege_type, x.obj, case when a.grantee = 0 then 'public' else quote_ident(r.rolname) end)
  from rel x
  cross join lateral aclexplode(x.acl) a
  left join pg_roles r on r.oid = a.grantee
  where a.grantee = 0 or r.rolname in (select r from roles)
)
select s from stmts order by obj, ord, s;
