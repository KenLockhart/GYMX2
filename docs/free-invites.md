# Free Invites

## Invitation and billing rules

Free Invites issue a single-use invite for Member, Coach, Nutritionist, or Combined. Finite terms are 1, 3, 6, or 12 months; Lifetime is restricted to the explicitly bootstrapped site owner. Each invite stores only a SHA-256 code hash. Plaintext codes are generated for the delivery attempt, are not stored in the database, and are never placed in Stripe return URLs. The app resolves each invite to the existing configured platform price for its role; it does not add a second price catalog.

Timed invite signup requires billing consent and a Stripe Setup Checkout session before the Auth account is created. The card is saved to the Stripe Customer and used as the subscription's default payment method. The generated native Stripe coupon is applied only to the GYMX2 base-plan subscription item; Media Plus, other subscription items, and separate purchases are not discounted. Lifetime signup creates no card requirement and no future charge. A trusted Auth trigger binds a completed signup to its reserved invite in the same database transaction, so an invalid or stale reservation rolls back account creation.

Free Invite signup and new Member registration use only the configured Regular Member price through the existing platform plan configuration. The feature branch keeps the clean base's Premium billing controls for existing non-comp accounts; the separate uncommitted pricing/access overhaul is not included here. Reconcile and integrate that pricing work before deployment so its intended Premium retirement is not lost.

For timed terms, the system creates or reuses a native Stripe coupon and subscription schedule for the comp and later full-price phase. Lifetime terms use a coupon without creating a finite schedule. The system checks the schedule and invoice preview before it records first-charge reminders. Customer credit can delay the first positive invoice, so the reminder scan waits for a verified positive invoice amount. For finite terms, an Admin can request early ending only after the comp phase has started; a future-start grant still in its paid current phase is not yet eligible. Early-ending notice is finalized only after successful delivery, with the effective date no earlier than seven days after that notice; the worker reloads that confirmed date before changing the Stripe schedule. The email directs the recipient to Membership for the confirmed date instead of promising the provisional request date.

While an established comp end is still in the future, the account holder can request cancellation after that date, including during an Owner-ended Lifetime notice. `user_cancel_requested_at` is sticky user intent. If a Stripe update fails after that intent is saved, the action reports that the request was saved and provider confirmation is pending; recovery retries the same operation idempotently. `user_cancel_confirmed_at` is written only after lifecycle code retrieves and verifies the exact Stripe cancellation. The UI uses that field before saying Stripe confirmed the end date; native/system `cancel_at` alone is not proof of user intent or provider confirmation. A perpetual Lifetime comp with no established end has no cancellation action. The user opt-out remains in force so renewal is not resumed.

Comp evidence is recorded as an informational `$0` event through the existing finance ingestion RPC, with no positive income or allocations. Separate evidence records the role, term, estimated forgone plan value, and actual Stripe subscription. Conversion events are also `$0` evidence; the first real paid base-plan invoice remains the revenue source. Existing affiliate earnings are retained. Exclusion applies to a comp recipient as the referred customer, not when they refer a different eligible customer.

The Admin Revenue page is an operational comp summary: active comps, estimated plan value waived, Lifetime monthly value waived, and conversions. These are not booked revenue or finance-ledger totals. The page uses the normal Admin check and does not expose ledger/report data to Admins without `finance.has_permission`.

## Existing accounts and professional permissions

Applying an invite to an existing account does not create another Auth account. It serializes and reuses the same durable billing operation on retry, preserves existing subscriptions and credentials, and requires explicit confirmation before reopening a retained closed or rejected nutrition-only account. Reopening does not approve rejected credentials. Nutritionist-only credential rejection closes only that account's nutritionist comp; a Combined account and its other professional identity are not closed by that rejection.

Nutritionist-only rejection closure covers registered/internal-Coach accounts and existing-account grants. It is bound to the exact invite, user, and subscription; current fitness, Admin, or Owner identities are protected. A stale or newly protected pending closure is held for trusted review before Stripe cancellation, and the system does not automatically unban the Auth account if a role grant occurs. Use the explicit Admin confirmation flow above to reopen a retained account so credential review and financial history stay intact.

An existing-account Combined comp changes the billing plan but never grants the missing professional capability. After Stripe confirms the comp, an idempotent role-addition task records the missing side. Nutrition additions collect classification and US state through the existing nutrition application and proceed through the ordinary credential review. Fitness additions require an applicant request and an explicit Admin capability review. Approval changes only that capability and preserves the approved opposite side. The applicant and Admin views must surface outstanding tasks until they are submitted or reviewed.

New professional invite signups continue to use the current internal pending-profile shell, which stores pending applicants with `profiles.role = 'member'`. That shell is an Auth/profile prerequisite only: it creates no Member entitlement or Member capabilities. A separate immutable `free_invite_professional_applicants` marker suppresses Member capability gates for invite-bound Coach/Nutritionist/Combined applicants until normal professional activation. This suppression is invite-specific: an existing paid Member who requests Coach access keeps their purchased Member access while the request is pending.

For an existing account with a finite comp and no usable saved card, the accepted grant stays pending setup. Membership shows the price and requires fresh billing consent before card setup. Do not report the comp as active or send the applied notice until the payment method is verified and the subscription operation succeeds.

The private customer exclusion is written at invite redemption and remains after the comp ends. Referral and commission triggers prevent new customer-side attribution/commission rows for that user while preserving settlement of already-earned commissions and allowing the user to earn as an affiliate for other customers.

## Site-owner bootstrap

The migration deliberately creates an empty `private.site_owner` table. There is no seeded owner, first-admin election, or automatic lifetime enablement. Until a trusted database operator bootstraps the owner, ordinary Admins may create finite invites, while Lifetime creation and mutation fail closed.

After verifying the human and their existing Admin profile through the organization's trusted process, a database operator may insert exactly one owner row using a direct trusted database session. Replace the placeholder with the verified profile UUID; do not run this through the application Data API:

```sql
insert into private.site_owner (user_id, granted_by)
select p.id, null
from public.profiles p
where p.id = '00000000-0000-0000-0000-000000000000'
  and p.role = 'admin'
  and not exists (select 1 from private.site_owner);
```

Check that exactly one row was inserted. The owner must remain an Admin; transfer ownership through a separately reviewed trusted database operation before changing that role. Lifetime limits, price, and no-card semantics are enforced in SQL, not by hiding UI controls.

## Member verification email prerequisite

Ordinary Member registration creates an unconfirmed account and starts the regular paid Checkout before it dispatches signup verification. A server-controlled `gymx2_member_registration_id` marker identifies that registration. The verification resend action and Auth email hook require an active current Regular payment before releasing a signup confirmation email; they do not trust mutable `user_metadata.account_type` or profile role to identify it.

Supabase's HTTP Send Email Hook replaces Auth's built-in SMTP sender when enabled. The hook must verify Supabase's Standard Webhooks signature, gate only marked Member signup confirmations on the service-side paid proof, and send all other Auth email actions through the configured branded mail provider while preserving Supabase's confirmation, recovery, invite, magic-link, email-change, and reauthentication links. A database trigger on `auth.users` confirmation-token updates cannot enforce pre-send timing because Auth sends before that update.

The hook adapter and local tests are source code only. A trusted operator must deploy the app route, then configure **Authentication → Hooks → Send Email** in Supabase Dashboard to `https://<site-origin>/api/auth/send-email-hook`. The dashboard-generated `v1,whsec_...` value must be set exactly as `SEND_EMAIL_HOOK_SECRET`; configure `RESEND_API_KEY` and `NEXT_PUBLIC_SITE_URL`, verify a signed test delivery and hook settings, and only then set `GYMX2_AUTH_EMAIL_HOOK_READY=true`. The runtime helper also requires the hook secret and Resend key, so an unset readiness flag fails closed. Keep secure email change enabled (`double_confirm_changes=true`) because the hook supports both signed token/hash pairs. No hosted hook, secret, SMTP provider, or production Auth configuration is changed by this feature work. See [Supabase Send Email Hook](https://supabase.com/docs/guides/auth/auth-hooks/send-email-hook).

The `/api/cron/free-invites` route uses the existing `CRON_SECRET` as a Bearer token; this branch's `vercel.json` schedules it every five minutes. Keep that secret configured in the deployment environment. No live hosted schedule was changed during this work.

## Verification

Run the focused pgTAP suite with the finance-local runner:

```powershell
node scripts/test-finance-local.mjs --suite free_invites_test.sql
```

The runner clones its fixed approved local template into a uniquely named per-suite database, applies migrations there, runs the suite, and removes only the clone it created after verifying that its sessions have ended. It does not reset the template, a shared development database, or a hosted database. The suite covers owner-only Lifetime operations, sender-email filtering, hash validation, consent and reservation idempotency, atomic app-metadata binding, forged user-metadata rejection, affiliate customer exclusion, Member payment proof despite mutable metadata, and the pending professional Member-shell/capability distinction.

The cancellation recovery assertions are in `supabase/tests/free_invite_cancel_recovery_test.sql`. Run the suite with the same isolated clone runner:

```powershell
node scripts/test-finance-local.mjs --suite free_invite_cancel_recovery_test.sql
```

This black-box suite checks scan fairness across 51 due rows, service-only status access, rejection of mismatched provider cancellation, acceptance of exact confirmation, and sticky request/confirmation timestamps. Provider failure and retry behavior is covered by the lifecycle Vitest suite; this SQL suite does not simulate Stripe calls. It runs against the disposable local clone and does not contact a hosted provider.

For real concurrent Postgres sessions, first prepare a disposable local database with the Free Invite migrations applied, using an isolated clone workflow. Then pass that exact clone name to the race harness:

```powershell
node scripts/test-free-invite-races-local.mjs gxfi_invites_local_run_01
```

The harness accepts only names matching `gxfi_invites_<run-id>`, verifies it connected to that exact database, and creates synthetic test rows. It does not create, reset, or drop the clone; its caller owns clone creation and cleanup. Never pass a shared template, the default local database, or a hosted database. These SQL/race checks do not exercise live Stripe, Resend, or Supabase Auth providers.

Before production use, configure the Send Email Hook and readiness flag, bootstrap the site owner through the trusted procedure above, reconcile migration ordering against all open work, and obtain separate approval for any hosted migration or billing deployment. This work does not perform those operations.
