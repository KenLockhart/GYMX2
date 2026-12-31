# Social sharing release readiness — 2026-12-29

**Not a production release.** This continuation combines draft PRs #152 and #157 with the current production source at main `029a455`. It adds a private Admin configuration interface and a tested, pure affiliate attribution policy. The previous branches and PRs are unchanged. Do not merge the historical branches as-is.

## Today's change

- The sharing foundation and campaign-content migration versions have been moved to `20261230100000` and `20261230101000`. The older foundation version `20261220010000` collided with the canonical finance capture core migration on current main. The prior PRs report that the sharing migrations were never applied to hosted Supabase. **Confirm the actual hosted migration ledger before applying these renamed migrations.** Never repair the finance migration row to make room.
- The Admin-only `/admin/social-sharing` page offers private campaign draft creation, immutable content version appends (including preserving existing per-channel captions, headings, CTA and hashtags), role inclusion/exclusion rules, all 14 channel records, Quick Share/Copy & Share configuration and global/scoped switches. It calls the existing audited authenticated RPCs; no service-role bypass. Master enable is withheld in this UI. The existing content-level disclosure gate is unchanged.
- A deterministic, unconnected policy helper establishes the intended issuance precedence: eligible self > individual assignment > campaign > role > global > none. Explicit none stops inheritance. An ineligible assigned beneficiary does not fall through. Unavailable eligibility reads block issuance rather than guessing. The policy is not a database source of truth and is not wired to existing referral or payment code.
- The migration regression test checks all migration IDs are unique and the two sharing migrations are ordered.

## Architecture and dependency map

Graphify status returned 2 (STALE OR INCOMPLETE): no shared graph or Graphify CLI is present in this workspace. No graph artifacts were committed. Verified directly against source:

- Admin routes and mutations: `src/lib/auth.ts` (`requireAdmin`), `src/lib/supabase/server.ts` (authenticated scoped client, owner-support target read-only), `src/lib/nav.ts`, and the `admin_sharing_*` audited RPCs in the two additive migrations.
- User eligibility: `private.sharing_audience_classes`, `private.sharing_campaign_is_eligible`, `private.sharing_feature_enabled`, `private.sharing_credential_rule_passes`, `list_my_share_campaigns`, `list_my_share_campaign_channels`, `get_my_share_campaign_content`. All content versions still default to unavailable pending review with no approval RPC.
- Current main added confirmed-access and permanent house account controls, `private.gymx2_access_state`, `private.gymx2_signed_access`, and the PostgREST request gate `public.gymx2_check_request`. Owner-support requests run as the target in a read-only transaction. Re-run the SQL tests with current activation, verified credentials, paid/invited/house access, closed/deleted accounts and owner-support cases before enabling sharing.
- Existing referral infrastructure: `src/app/r/[code]/route.ts` resolves an approved, nonremoved affiliate and sets the existing referral cookie; signup in `src/app/(auth)/actions.ts` calls `attributeSignup` in `src/lib/affiliate-server.ts`. Existing `affiliates`, `affiliate_clicks`, unique `referrals`, `commissions`, `affiliate_settings`, `record_affiliate_commissions`, and finance capture/reversal reconciliation remain untouched. Commission recording now has fail-closed provenance and idempotency requirements; do not bypass them.
- The user-level share link issuer must enforce eligibility, features, campaign version, approved disclosure, channel/method, beneficiary resolution and link snapshot in the same trusted transaction. Public preview/read and explicit human referral navigation must be distinguishable; crawler requests must not set referral cookies or generate financial records.

## Release gates — still outstanding

1. Authorize and verify disclosure wording/workflow. The FTC Endorsement Guides require clear, conspicuous disclosure of material relationships. The copy must appear clearly in the external post, not merely on a destination page. Official guidance: https://www.ftc.gov/business-guidance/resources/ftcs-endorsement-guides-what-people-are-asking and https://www.ftc.gov/business-guidance/resources/disclosures-101-social-media-influencers. For approval testing, suggested own-affiliate wording: “I may earn a commission if you sign up or make a qualifying purchase through my link.” Admin-directed: “A GYMX2 affiliate may earn a commission if you sign up or make a qualifying purchase through this link.” Neither is an assertion of legal sufficiency; keep commission-bearing share methods disabled until approval and platform-specific disclosure verification. Never alter immutable historical versions in place to bypass review.
2. Build the approval workflow with separately versioned immutable approval records, audit, explicit publication states and no default approval. Decide what ordinary non-commission-bearing campaigns require. Current draft intentionally does not enable any campaign.
3. Build secure server-side assignment storage/administration (global, role, campaign, individual, inherit / explicit none / selected affiliate, valid dates, eligibility), immutable link issuance snapshots, and an attribution trace from originating promoter to beneficiary to existing referral and qualifying purchase. Dual-role precedence, future link vs previously earned referral treatment, 90-day cancellation policy, retention, attribution windows and compensation must be confirmed against canonical existing policy. Do not award commissions merely for sharing. Disabled affiliate functionality must never silently replace an eligible affiliate's own attribution with somebody else's.
4. Build end-user Spread the Excitement campaign library and secure link issuance/public branded preview; role-based retrieval, placement switches, favorite channels, share again, history, media, caption variants and personalization, mobile/share fallbacks, prompts and optional analytics. Expand Admin controls for details, credential rules, templates, media, schedule, activation/approval, preview, assignment, reporting and audits.
5. Verify official social channel capabilities on current devices. Meta Share Dialog supports the URL plus Open Graph metadata, not an Admin-prefilled personal caption (https://developers.facebook.com/docs/sharing/reference/share-dialog/). The documented redirect dialog requires an app ID, approved redirect URI and configuration; do not hardcode the example app ID or assume a third-party app credential exists. Quick Share is link-based; Copy & Share requires user paste where platform text prefill is not supported. WhatsApp's officially documented no-recipient prefilled text link and Telegram's sharing URL are supported mechanisms (https://faq.whatsapp.com/5913398998672934, https://core.telegram.org/widgets/share). LinkedIn documents share plugin URL only (https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/plugins/share-plugin). Use native sharing only where supported and initiated by a direct user gesture (https://developer.mozilla.org/en-US/docs/Web/API/Web_Share_API). Test long captions, text limits, canceled/popup-blocked/missing app/clipboard denied; never label a composer opening as a published post.
6. Run fresh current-main local/staging pgTAP and API tests, including raw RPC unauthorized calls, banned/closed/unconfirmed/account-lapsed users, credentials, eligible and removed affiliates, duplicate attribution/conversions and signup/refunds. No PostgreSQL, Docker, or hosted Supabase connection is available in this workspace, so SQL or live migration tests have **not** been rerun. Baseline prior PR SQL evidence is historical. Do not apply hosted migrations until the actual migration ledger and held finance migration are verified.
7. Verify the Admin route and sharing user flows on the GYMX2 staging project's database, browser and mobile, then merge the continuation only when all blockers are resolved. Do not deploy incomplete features to production. If launching in phases, keep master off until the authorized subset is demonstrated with no financial or security bypass; use staging/feature switches for the rest.
8. After merge, verify Vercel production target, domain alias, exact build revision, error logs, smoke tests, and rollback readiness. Do not apply any unrelated migrations, change existing paid users or invitations, alter Stripe, send user notifications, or post to social media during release tests.

No hosted database, live finance, Stripe, production deployment, affiliate assignments or social media activity have been modified from this workspace.

## Continuation after Supabase connection (2026-12-29)

The two **unapplied** sharing migrations now include a separate immutable version-review ledger,
Admin review and publication/scheduling, assignment versions (global / primary professional role /
campaign / individual), and issuance receipts with a random opaque token. The eligible affiliate's
own code wins. Explicit no-affiliate and stale assignments do not fall through; dual professionals
use the dual assignment rather than arbitrarily choosing a single profession. A blocked own-affiliate
feature cannot silently award another beneficiary. The originator and beneficiary are independent
immutable snapshots; no financial rows are created by issuance.

The signed account gate and audience authorization are used on reads and issuance. A member page
at `/social-sharing` offers channel/method choice, approved caption variants, visible commission
disclosures, manual-copy fallback, device share, favorite channels and own prepared-share history.
The sidebar placement is individually feature-gated. The default master switch remains off and its
enable action remains release locked. No campaign or assignment is seeded. Admin may review and
schedule private campaigns; campaign visibility still requires approval and the master gate.

Public `/s/<token>` metadata and page reads are side-effect-free, service-only RPC lookups exposing
only reviewed public content. Explicit same-origin POST navigation resolves the snapshot beneficiary
and redirects to the existing `/r/<code>?to=...` flow; no new commission or cookie logic is introduced.
Allowed public destinations are deliberately limited to /, /signup, and /armory until other public
routes are reviewed. Commission-bearing shares require the separate commission review and visible
disclosure in the composed message; link-only methods are blocked for these shares. The owner
approved the two proposed disclosures **for testing**, not as legal advice or automatic production
approval. Facebook cannot prefill an arbitrary personal caption; the configured Meta Share Dialog
requires an app ID and approved redirect URI. Otherwise users explicitly copy/paste and open the
chosen channel. Instagram, TikTok, LinkedIn, Threads, Pinterest and Snapchat use manual fallbacks in
this slice; other prefill intents and native share require real-device checks. A prepared share is not
a verified social post. The original cookie/referral semantics remain unchanged, including an
unrelated previously valid referral cookie on a no-beneficiary link. Attribution provenance from
the share token through the eventual signup/purchase/commission is not implemented yet.

### Actual verification

- Direct official Supabase connector: production project verified healthy and no sharing tables.
- Created one authorized temporary nonpersistent, data-free branch. Confirmed zero auth users and
  profiles. It initially reported 60 out of 120 production migrations, with missing Printful
  objects despite the migration ledger; branch rebase failed. Replayed the exact historical
  Printful and November 25–December 5 files **only on the empty branch**. The next historical
  replay confirmation expired. The preview lacked current `gymx2_signed_access`, coach activation
  and free-invite schema, so it was not equivalent to production.
- Both sharing migrations applied successfully on the isolated partial schema; 40 features,
  14 channels, master disabled, no seeded review/assignment/link, forced RLS and no direct
  anon/authenticated/service table ACL checked. Issuance executable by authenticated only,
  public preview RPC executable by service role only. Explicit rolled-back synthetic checks
  verified disabled and unreviewed previews, valid reviewed projection, unknown tokens, revocation
  and immutable link receipts. This is **not** proof of eligibility, issuance or referral end to end.
- Security advisors flagged expected no-policy RLS informational findings and authenticated
  SECURITY DEFINER RPC warnings. These RPCs are intentionally narrow and check identity and
  authority; full hostile-RPC testing with current access gates is still mandatory.
- 2,802 application unit tests and 43 script tests passed on the continuation. Focused link/attribution
  and prior Admin tests passed; TypeScript and targeted lint passed. The new
  `sharing_issuance_test.sql` uses synthetic identities and rolls back all state, covering member
  privilege boundaries, review, self vs assigned, visible disclosures, explicit none, stable
  snapshots and no financial records. Run it alongside the original 3 pgTAP suites on a **complete**
  clone after replaying the remaining historical migrations, including the current access gate.
- No production changes, no Stripe actions, no live sharing or customer communications.

### Remaining release blockers

1. Resolve empty-clone migration drift and verify current-main account/role/credential and
   hostile-RPC pgTAP, including the new issuance and favorites/history. Run a true browser and
   mobile end-to-end test including actual recipient continuation, signup/referral and qualifying
   purchase/refund provenance checks under the existing finance system (no live money).
2. Verify configured GYMX2 origin and Meta App ID/allowed callback before claiming Facebook
   one-click link previews. Test disclosure visibility by platform and long caption fallback;
   do not silently truncate disclosures.
3. Implement origin-to-beneficiary-to-signup/purchase attribution trace, user and Admin reporting,
   conversion/source breakdown, media library/approved downloads and native media, remaining
   placement switches, notifications/prompts/consent, caption editing/personalization controls,
   multiple campaign policy, campaign selection priority, and all optional analytics. Do not
   present registered but unwired switches as implemented feature behavior. Confirm retention and
   existing affiliate cancellation/payout policy. Review direct RPC grants.
4. Refresh main and re-run regression tests; never merge the historical parallel sharing drafts
   or any unrelated production/finance migration. This PR remains draft, master switch locked;
   no production activation until all approved release tests pass.

### Core launch scope — approved December 29, 2026

The release enables the 16 implemented switches and 14 channel options, with the
approved member-only starter campaign. Coach, nutritionist and dual campaigns
require separate Admin-created/approved content. Advanced media, prompts and
analytics/reporting remain disabled; their enable attempts fail at the database
boundary. A non-affiliate starts unassigned unless Admin explicitly changes that
policy; eligible affiliates use their own referral code. Commission-bearing posts
are restricted to full-message/native methods and include the approved disclosure.
Actual external publication and subsequent purchases are not simulated.

The migration-operator launch script in `supabase/manual/social-sharing-core-launch.sql`
is intentionally not a replay migration. Run it only in a transaction after the
matching application and schema are verified, and only on an unconfigured sharing
schema. It records the release operator (reserved zero UUID, not an authenticated
person) and explicit human approval in the append-only audit; the ordinary Admin
audit stamp is restored before commit. This exact bootstrap was tested with
transaction rollback on the empty release branch. Do not replay it on an existing
configuration or use the test branch for production merges.

Verification: foundation, role eligibility, campaign content and link-issuance
pgTAP suites passed against a data-free reproduction of the current hosted
migration ledger; synthetic tests were rolled back, and the live finance pipeline
was not modified. Core feature guard, single campaign mode and disclosure method
availability are covered by additional assertions.

Production migration ledger verified: `20261230002427 sharing_foundation` and
`20261230002431 sharing_campaign_content`. Migration filenames match these
hosted versions; SQL bytes are unchanged from the verified release.

Production activation verified on December 29, 2026 ET:
- App: main merge `36eab8952d1d28ff96d54a7246d119aafb0a2a74`,
  Vercel deployment `dpl_34QHebojsLjAgC5RRgzK8UZwjWyY`, READY on gymx2.com.
- Hosted activation migration `20261230002927 sharing_core_launch` executed
  the exact approved one-time operator SQL. The replay marker is intentionally
  no-op for local and preview databases; it does not switch on production
  campaign content in fresh test environments.
- Verified: 16 enabled core flags, 24 disabled flags, one active reviewed
  member-only starter campaign, 14 channels, zero default assignments, audit
  trigger enabled. Production eligible member count at activation: 5 (one
  member affiliate, four without attribution assignments).
- Preview and production signed-out protected routes redirected to login and a
  nonexistent public share token displayed the safe unavailable message.
- 2,802 unit tests, 43 script tests, TypeScript and lint passed, all four GitHub
  CI jobs succeeded; 21 pre-existing lint warnings. All four database suites and
  exact bootstrap smoke tests passed on the temporary data-free branch; that
  branch was deleted and only main remained. No real user's external social post
  or qualifying purchase was performed.

### Branded social link preview improvement

- The original link preview used a square application icon and exposed a dashed
  36-character receipt UUID. The new versioned 1200×630 JPEG uses GYMX2's
  existing coaching photography, brand colors and approved campaign themes.
  Explicit Open Graph image dimensions, MIME type, alt text, URL and Twitter
  card metadata let crawlers associate the artwork with the specific receipt.
- New public links encode the same 128-bit UUID in canonical 22-character
  base64url form. Both formats resolve via the existing service lookup, with
  no database or commission-system changes. The canonical metadata target is
  the receipt itself, never a generic page.
- The prepared share shows a preview of the artwork. Non-affiliates whose
  share credits no affiliate get no earnings wording. Own and admin-directed
  commission disclosures remain intact and visible. Facebook controls rendering
  and may cache a prior preview; new links avoid the old cached URL.
