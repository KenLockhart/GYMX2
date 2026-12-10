# Social sharing database foundation

**Status:** Phase 2, first data-foundation slice. PR remains draft/inactive; this foundation does not enable production sharing.

## Scope and current schema

The migration defines campaigns and immutable campaign/template versions, audience and credential rules, settings for 14 channels, Admin mutation/read RPCs, private append-only audit, and self-scoped campaign/channel RPCs. Template variables are limited to `campaign_title`.

The feature registry has seven of the broader planned 45+ flags. Its override table models `global`, `role`, `channel`, `campaign`, and `user` scopes. Deny-wins evaluation is implemented; the `engine` master defaults off. RLS is enabled and forced on configuration tables, and direct table access is revoked.

## Eligibility and release gates

`private.sharing_audience_classes` mirrors the existing `requireAccount` activation gate. Legacy Admin-created professionals without a `coach_activations` row may qualify through existing approved capabilities. Self-registered professionals qualify for professional audiences only after activation. A paid member who requested professional registration and has a non-null `private.registration_plan` is withheld from the `member` class while pending. No 30-day sharing grace restriction is added.

Eligibility also requires the published version to have `disclosure_state = 'approved'`. The Admin version RPC always creates `unavailable_pending_review` versions; versions are immutable, and there is no approval RPC. Therefore an ordinary Admin cannot serve a campaign, even with flags enabled. A disclosure decision and approval workflow are still required. Synthetic owner-seeded approved versions exercise authorization only, not a production approval process.

## Boundaries and deferrals

This slice adds no user UI, share links, media storage/uploads, external destinations, attribution/cookies, signup hooks, or affiliate/referral/commission writes. The engine remains inactive.

Owner-approved deferrals: pending-credential Nutritionist eligibility, named-certification matching, Admin/moderator sharing, external destinations, and media uploads. Later phases still need decisions on attribution and compensation, disclosure/legal wording, dual-role and affiliate precedence, account restrictions, limits/retention, milestones, and notifications.

## Verification

App checks below are for rebased base `4a37e71`; the earlier `4fe1a1b` results are superseded. No local `src/` or package files changed. Checks used loopback-only endpoints and dummy keys, with no `.env` or hosted service. Results were not rerun after SQL-only changes.

- `npm test` — exit 1: 251/266 files passed; 15 failed. 1,969/1,996 tests passed; 27 failed. Five live-page failures involve an auth mock missing `hasTrainerCapability`. Log: system `TEMP/social-sharing-foundation-appchecks-4a37e71-<task-id>/vitest.log`.
- `npx tsc --noEmit` — exit 2: 23 errors. Missing `LayoutProps` in `src/app/agents/layout.tsx` and `src/app/layout.tsx`; unresolved MCP SDK imports in `src/lib/ai-agent-connector.ts`, with resulting implicit-`any` errors. Log: system `TEMP/social-sharing-foundation-appchecks-4a37e71-<task-id>/tsc.log`.
- `npx eslint .` — exit 1: 1 error, 22 warnings. `react/no-unescaped-entities` at `src/app/(app)/dashboard/page.tsx:96:165`. Log: system `TEMP/social-sharing-foundation-appchecks-4a37e71-<task-id>/eslint.log`.

The Admin/schema suite passed 76/76; the eligibility suite passed 52/52. Combined: **128 ok, 0 not ok**. Both plans completed with 0 SQL errors, bailouts, or incomplete tests. Each ran against a separate fresh local clone of `gymx2_pgtap_baseline_9aca23f_20261206`, with the 15 main migrations at `4a37e71` plus sharing migration SHA `9f26c9fed732f6d820ade54da6553ff15a3bec35daa20d8f478ac146d3ca4eaa`. The held migration was excluded per the baseline build note and skiplist. The source baseline had no migration ledger, so its prior revision could not be independently established.

The separate app-check clone used `gymx2_main_fresh_regress_20261206`, which predates PR #150 and lacks `coach_activations` and `private.registration_plan`; the mocked Vitest run does not validate that DB integration. Final adversarial review (gpt-6-astra, medium) reported no open findings, including activation integration and raw-boundary checks.

## Validation limits

The shared code graph and shared main checkout remain at `4fe1a1b`, ten commits behind `origin/main` at `4a37e71`; the graph also excludes unmerged sharing files. Registration and sharing behavior was checked directly against source. The shared checkout/graph were not synchronized or regenerated.
