# Professional roles and data permissions

## Governing model

The baseline role set is `member`, `coach`, `moderator`, and `admin` (`src/lib/types.ts:1`; `moderator` is introduced by the community migration). Keep this account-level role and its established authorization checks. A nutritionist/RD/RDN/sports nutrition professional is a classification and set of verified capabilities on the existing professional account, not a fifth, competing role. A person can hold both trainer and nutrition classifications.

Initial service geography is the United States only. Collect US state/jurisdiction for each service/credential pairing as needed. Country=`US` is not sufficient authorization for a state-specific or clinical service; those scopes remain unavailable until the matching state policy is approved. Do not expose Canada/global professional discovery or service delivery in the initial release.

Do not infer nutrition authorization from any one of these facts alone: self-entered profile text, a nutrition offer checkbox, a profile package card, a linked member, a coach role, or a credential verified for a different capability. Capability resolution must bind the exact relevant credential and service scope, issuing jurisdiction, current verification state and expiry. The current profile already has nutrition offers/qualifications, but this text is not credential authorization (`src/lib/coach-draft.ts:128-133, 464-465`). The current credential verifier can verify credentials, but has no jurisdiction field and does not bind a credential to a service capability (`supabase/migrations/20261110022604_coach_credentials.sql:8-39, 128-198`).

Before any nutrition-only professional can be discoverable or linkable to members, the database must stop that new classification from inheriting old coach-role health reads. The baseline role remains `coach`, so the existing role check alone cannot distinguish trainer-only/hybrid accounts from nutrition-only accounts.

## Role and capability matrix

| Actor | Baseline access | Nutrition target access | Must remain denied |
| --- | --- | --- | --- |
| **Member** | Authenticated member; manages own profile, intake, tracking, photos, messages, purchases, subscriptions, bookings, programs and community. | Own assessment responses, food journal, photos, goals, targets, preferences and consent grant/revoke. Self-service library and tools should be available without hiring a professional, with clear nonmedical limits and user controls for sensitive metrics. Member chooses each professional and scope. | Other members' records; hidden credential documents; editing a professional's private notes or payment data. |
| **Existing coach / trainer** | Existing coach pages, profile, member links, messaging, calendar, programs, Armory and payout functions, subject to current role/row policies. Existing legacy tracking reads use the member's `share_tracking` choice for linked coaches. | May use the trainer capability as before. A trainer-only capability does not grant detailed new nutrition journal/assessment scopes. If the same person has approved nutrition capability, evaluate the specific operation and credential, then require the member's active grant for the relevant data. | New nutrition records from role/link alone; nutrition scopes not granted; clinical service pending approval. |
| **Nutrition-classified professional** | Same base professional identity and shared app account; signed-in member-facing profile may use existing nutrition offers/qualifications fields. | New nutrition capability is valid only when admin approval, exact credential, jurisdiction/scope policy and expiry are valid. For each member, read only currently granted scopes after the member authorizes that professional. May add feedback only through a separately authorized professional-note scope; never mutate member-authored log rows. | Any health data from role, self-asserted qualification, booking or member link alone; expired/rejected credential scope; other professional's client data; anonymous access to a signed-in-only professional profile or private coach photo. |
| **Hybrid trainer + nutrition professional** | One `coach` account and existing member relationships. | Capabilities are resolved separately. Trainer duties keep legacy behavior; nutrition actions require nutrition-specific approval and the specific member scope. A membership link for one service does not automatically authorize the other service. | Cross-scope access and automatic access to every member of either service. |
| **Administrator** | User/role management, profile and credential review, marketplace/catalog settings, purchases/refunds, moderation, operational dashboards. | Verify or reject professional credentials; set capability/approval state; monitor expiry; approve catalog products and professional references; audit consent metadata. Operate access tooling without ordinary visibility into member nutrition answers/journals. | Ordinary read access to member health/nutrition records. The existing intake design explicitly keeps admin from health-data access; preserve that boundary. |
| **Moderator** | Moderates eligible community/shared-feed content under existing audience rules. | No nutrition data or professional credential permissions. | Private intake, journals, body measurements, messages, credentials and professional billing. |
| **Server/service role** | Narrow provider webhooks, reminder, media and admin RPC operations; secrets stay server-side. | Perform only a specific authorized job, with database constraints and limited result projection. A service key is not a user-facing authority to browse health records. | Arbitrary read/write, returning secret/provider data, or using service-role access to bypass a member consent check in a route. |

## Service classification and default gates

| Workflow | Permission rule |
| --- | --- |
| General public nutrition education | May be considered for a reviewed public profile/content capability that does not use identifiable member health data. Do not label a credential “verified” unless the applicable evidence was reviewed. |
| Personalized nutrition coaching, assessment interpretation, assigned meal plans, or individualized targets | **Do not assume this is legally unrestricted because it is called nonclinical.** Keep the capability unavailable until a documented jurisdiction-and-scope policy maps each eligible credential to the exact service and applicable location, with legal/compliance review. After approval, require current credential/capability and a separate member data grant for each needed scope. |
| Clinical nutrition / medical nutrition therapy / diagnosis / treatment | **Deny by default** until legal review, relevant current license and jurisdiction are confirmed, the product/service boundary is approved, and required operational/privacy controls exist. No implied HIPAA or telehealth compliance claim. |
| Member nutrition self-service | Member can create and control their own records. Calculators provide estimates, not diagnosis or prescription. Allow disabling calorie/weight metrics; no automatic deficit or protein prescription. |
| Physical Armory recommendations or bundles | A nutrition capability may curate/reference only approved, GYMX2-admin-owned physical catalog items after an explicit approval workflow exists. It must not create a separate physical listing/marketplace or become an exception to the current coach seller rules. Bundle membership references product IDs; shipping, purchase, refund and fulfillment remain in Armory. |
| Digital plans, recipes, cookbooks and courses | Reuse the existing Armory digital product, Programs/content, Stripe/Connect, purchase ledger, webhook, refunds and subscriptions. Do not add a second checkout or subscription system. Apply the separately approved coach Armory E-Book-only policy; nutrition capabilities cannot silently broaden it. |
| Calendar, meeting and messages | Reuse `calendar_sessions`, existing member/coach links, live-session policy and GYMX2 Connect. A scheduled appointment does not by itself authorize nutrition data; the consent check is independent. |
| Trainer/nutrition collaboration or referrals | Add only explicit member-approved information scopes and a distinct professional referral policy. Any fee split/commission remains disabled until legal/compliance review and configurable economics are approved. |

## Data scopes and consent rules

At minimum, treat the following as independent member-granted scopes: nutrition assessment answers; detailed food journal entries/photos; nutrition targets/adherence; weight/body measurements/progress photos; professional-authored notes/feedback. A member may grant one scope to a specific professional without granting the rest. Record consent text/version, professional and member IDs, purpose, grant timestamp, revocation timestamp and audit event. Do not put member answers in audit logs.

Required server/database guard for a new nutrition read:

1. Authenticate the current actor and validate their account is an approved professional.
2. Validate the **specific** nutrition credential/capability is approved, in-scope, jurisdictionally allowed and unexpired. Another credential's “verified” badge is insufficient.
3. Validate the member-to-professional workflow relationship required by the feature.
4. Validate an active member consent grant for the exact data scope. Linkage or appointment alone is insufficient.
5. Apply the same check in RLS/database RPC and server action/route; never rely on hidden navigation or a client filter.
6. On revocation, make reads fail immediately and preserve only records the member is authorized to retain. Keep previous consent events for audit without retaining duplicated answer content.
7. For old reader helpers, resolve whether the actor is legacy trainer, hybrid, or nutrition-only before returning existing tracker, daily wellbeing or full-intake data. Keep legacy trainer/hybrid behavior; fail closed for nutrition-only unless that exact old-data scope is explicitly approved and granted.

Keep existing trainer and hybrid-account behavior deliberately, but **do not leave old coach read helpers unchanged for a new nutrition-only account**. Baseline `private.can_view_tracking` permits any linked `role='coach'` to read `habits`, `habit_logs`, `body_logs`, and `nutrition_logs` when the member's single `share_tracking` flag is on. `member_daily_checkins` has a separate policy that permits any linked coach to read energy/sleep/stress/motivation without checking `share_tracking`. Both policies must explicitly exclude new nutrition-only accounts until an approved per-professional/per-scope grant exists; trainer-only and hybrid legacy behavior should remain intact (`supabase/migrations/20261108205036_tracking.sql:11-23, 75-121`; `supabase/migrations/20261117210000_member_daily_checkins.sql:28-48`).

Intake differs: it has a member-submitted exact-coach grant bound to a confirmed booking, but its full mixed fitness/nutrition answer set and prior submitted snapshot are then readable by a `role='coach'`; there is no data-scope distinction. For a nutrition-only professional, do not treat this old grant as permission to read all injury, medical and training fields. Keep the old trainer/hybrid flow working; a nutrition-only reader needs separately approved scoped consent and a safe projection, enforced in the database and server boundary (`supabase/migrations/20261118150000_member_intake.sql:351-412, 562-660`; `docs/member-intake.md:1-22`).

The forthcoming guard is a privacy prerequisite before professional discovery, client linking or nutrition routes become visible. General public education, private Studio drafts and member-owned self-service tools do not need to be gated by this client-data guard. The intake model remains a useful exact-person consent/history pattern, but it has no revocation operation; extend it rather than reusing its current broad answer permission.

## Required permission tests before an implementation release

- Role spoofing and direct route/server-action calls cannot turn a member into a coach or nutrition professional.
- A nutrition capability can coexist with trainer capability on the same profile without changing `profiles.role`.
- A verified trainer credential does not authorize nutrition; a verified nutrition credential does not authorize clinical MNT or another service scope.
- Pending, rejected, expired, wrong-jurisdiction, wrong-service, or profile-only claims fail closed.
- A linked member without an explicit grant is denied; another professional is denied; one granted scope does not unlock other scopes; revoke takes effect at both RLS and route boundaries.
- Admin and moderator users cannot read nutrition answers/journals through ordinary application paths; admin review surfaces expose credential records and non-health metadata only.
- Hybrid accounts preserve existing trainer behavior. Nutrition-only accounts are denied by the legacy `can_view_tracking` helper even when linked and `share_tracking` is true; the same exclusion is tested for linked-only `member_daily_checkins` and old full-intake/history reads.
- Member can read, update, revoke and delete their own records according to the approved retention rules; professionals can append only permitted feedback and cannot overwrite member journal entries.
- Existing coach, member, intake, tracker, Armory, calendar, messaging, purchases/refunds and subscription behavior continues under baseline policy.
- The required legacy-reader privacy guards and their RLS regression tests pass before any nutrition professional discovery, member-link flow or new professional data UI is exposed.
- Clinical routes, listings and checkout remain absent/disabled until explicit legal and operational approval; no placeholder buttons are exposed.
