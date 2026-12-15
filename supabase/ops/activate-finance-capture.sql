-- Manual psql template for a separately approved first activation.
-- This file is not a migration and is never auto-executed by tests or application code.
-- Supply every finance_capture_* scope/revision/reason value explicitly with psql -v.
-- Review the displayed database/session first, then type the exact confirmation phrase.
\set ON_ERROR_STOP on

\if :{?finance_capture_provider}
\else
  \echo Required psql variable missing: finance_capture_provider
  \quit
\endif
\if :{?finance_capture_account_id}
\else
  \echo Required psql variable missing: finance_capture_account_id
  \quit
\endif
\if :{?finance_capture_livemode}
\else
  \echo Required psql variable missing: finance_capture_livemode
  \quit
\endif
\if :{?finance_capture_forward_after}
\else
  \echo Required psql variable missing: finance_capture_forward_after
  \quit
\endif
\if :{?finance_capture_deployment_revision}
\else
  \echo Required psql variable missing: finance_capture_deployment_revision
  \quit
\endif
\if :{?finance_capture_reason}
\else
  \echo Required psql variable missing: finance_capture_reason
  \quit
\endif

SELECT current_database() AS target_database, session_user AS session_user;
SELECT session_user = 'postgres' AS finance_capture_postgres_session \gset
\if :finance_capture_postgres_session
\else
  \echo Activation requires a postgres SQL session; no configuration was changed.
  \quit
\endif

SELECT NOT active AND NOT processing_enabled AS finance_capture_is_inert
FROM finance.capture_configuration WHERE singleton;
SELECT NOT active AND NOT processing_enabled AS finance_capture_is_inert \gset
\if :finance_capture_is_inert
\else
  \echo Configuration is already active or processing; this first-activation template stopped.
  \quit
\endif

\prompt 'Type ACTIVATE_FINANCE_CAPTURE to continue: ' finance_capture_ack
SELECT (:'finance_capture_ack' = 'ACTIVATE_FINANCE_CAPTURE') AS finance_capture_acknowledged \gset
\if :finance_capture_acknowledged
\else
  \echo Confirmation did not match; no configuration was changed.
  \quit
\endif

SELECT finance.finance_capture_operator_set(
  true,
  true,
  :'finance_capture_provider',
  :'finance_capture_account_id',
  :'finance_capture_livemode'::boolean,
  :'finance_capture_forward_after'::timestamptz,
  :'finance_capture_deployment_revision',
  :'finance_capture_reason'
);
