-- Terms of use + privacy policy 2026-12-29 (patient consent text unchanged).
-- Every user is asked to accept the new version at next sign-in. Keep js/legal.js LEGAL_VERSION in step.
create or replace function public.clinicos_legal_versions() returns jsonb
language sql immutable set search_path to '' as
$$ select '{"terms":"2026-12-29","privacy":"2026-12-29","consent":"2026-12-05"}'::jsonb $$;
