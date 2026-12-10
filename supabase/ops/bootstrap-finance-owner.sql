-- Operator-run first finance Owner bootstrap. The migration never grants a user
-- role. Use only after owner authorization; this work packet may exercise it
-- only against a fresh synthetic Docker database clone.
--
-- Example (replace values locally; do not commit them):
--   psql -X -v ON_ERROR_STOP=1 -v target_user_id='00000000-0000-0000-0000-000000000001' \
--     -v reason='Owner authorized initial finance access' -d <synthetic_database> \
--     -f supabase/ops/bootstrap-finance-owner.sql
--
-- The target must already exist in public.profiles and no active Owner may exist.
-- The private SECURITY DEFINER helper accepts only a postgres SQL session,
-- serializes concurrent bootstrap attempts, and appends immutable role history;
-- the role-history trigger writes the audit-chain record. No user UUID is stored
-- in this script and no caller-supplied actor identity is accepted.

\set ON_ERROR_STOP on
\if :{?target_user_id}
\else
  \echo 'Required psql variable missing: target_user_id'
  \quit 2
\endif
\if :{?reason}
\else
  \echo 'Required psql variable missing: reason'
  \quit 2
\endif

select private.finance_bootstrap_first_owner(:'target_user_id'::uuid, :'reason') as finance_owner_grant_id;
