-- Indexes for foreign keys that had none (Supabase performance advisor: unindexed_foreign_keys).
-- Applied on production as migrations 2026_12_22d_fk_indexes (89 indexes) and 2026_12_22e_fk_indexes_2 (2 more).
-- The full list was generated from pg_constraint; re-running it is safe (create index if not exists).
create index if not exists ix_clinicos_invoices_branch_id_clinic_id on public.clinicos_invoices (branch_id, clinic_id);
create index if not exists ix_clinicos_patient_files_patient_id_clinic_id_branch_id on public.clinicos_patient_files (patient_id, clinic_id, branch_id);
