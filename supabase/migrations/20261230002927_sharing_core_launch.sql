-- Production-only launch configuration was applied on December 29, 2026 ET.
-- The exact operator SQL is preserved in ../manual/social-sharing-core-launch.sql.
-- This intentionally no-op ledger marker prevents a fresh development or test
-- database from publishing the production starter campaign or enabling switches.
-- A new environment must pass release checks before its operator enables sharing.
select 1;
