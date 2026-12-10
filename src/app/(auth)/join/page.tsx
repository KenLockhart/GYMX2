import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ActionForm, FormStatus, SubmitButton } from "@/components/form-parts";
import { getTr } from "@/i18n/server";
import { T } from "@/i18n/t";
import { formatMoney } from "@/lib/armory";
import { getApplicantPlan, getCoachActivation, getCurrentAccount } from "@/lib/auth";
import { profileCompletion } from "@/lib/coach-draft";
import { loadDraft } from "@/lib/coach-profile-server";
import {
  PROFESSIONAL_JOIN_PATH,
  PROFESSIONAL_PLAN_LABEL,
  coachJoinStep,
  coachMembershipNotice,
  planIncludesNutrition,
  type ProfessionalPlan,
} from "@/lib/coach-registration";
import {
  coachMembershipStatus,
  readCoachRegistrationApplicant,
} from "@/lib/coach-registration-server";
import { confirmPlatformCheckout } from "@/lib/platform-membership-server";
import { platformPlan } from "@/lib/platform-memberships";
import { createClient } from "@/lib/supabase/server";
import { SignupForm } from "../signup/signup-form";
import { openCoachBilling, startCoachCheckout } from "./actions";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr())("Professional registration") };
}

const PLAN_BENEFITS: Record<ProfessionalPlan, readonly string[]> = {
  coach: [
    "A public Coach profile in GYMX2 coach discovery once onboarding is done",
    "The full Coach dashboard: clients, programs, calendar, messages and insights",
    "Sell coaching plans and programs with Stripe payouts",
    "Premium shopping access in the Armory",
    "Optional credential verification: each approved credential shows a GYMX2 verified badge",
  ],
  nutritionist: [
    "A public profile members can open once onboarding is done",
    "Your professional dashboard, messages, scheduling and general content from day one",
    "Premium shopping access in the Armory",
    "Nutrition tools and nutrition discovery unlock when GYMX2 approves a credential for your US state",
  ],
  coach_nutritionist: [
    "One membership for both: a Coach profile in coach discovery once onboarding is done",
    "The full Coach dashboard: clients, programs, calendar, messages and insights",
    "Sell coaching plans and programs with Stripe payouts",
    "Premium shopping access in the Armory",
    "Nutrition tools and nutrition discovery unlock when GYMX2 approves a credential for your US state",
  ],
};

function one(value: string | string[] | undefined) {
  return typeof value === "string" ? value : null;
}

export default async function ProfessionalJoinPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const account = await getCurrentAccount();
  const applicant = account ? null : await readCoachRegistrationApplicant();
  const subjectId = account?.profile.id ?? applicant?.id ?? null;
  const activation =
    account?.profile.role === "coach" ? await getCoachActivation(account.profile.id) : null;
  // The plan comes from the signup request (fixed at registration), never from the URL.
  const plan: ProfessionalPlan | null = account
    ? (activation ? (activation.plan ?? "coach") : await getApplicantPlan(account.profile))
    : (applicant?.plan ?? null);

  // A Stripe return only asks for a server-side check of that exact session for this account.
  const sessionId = one(params.session_id);
  if (subjectId && one(params.checkout) === "complete" && sessionId) {
    await confirmPlatformCheckout(sessionId, subjectId);
  }

  const membership = subjectId && plan ? await coachMembershipStatus(subjectId, plan) : null;
  const step = coachJoinStep({
    signedIn: Boolean(account),
    hasRegistrationClaim: Boolean(applicant),
    role: account?.profile.role,
    applicant: Boolean(account && plan),
    activation,
    paid: Boolean(membership?.paid),
  });

  if (step === "signup") redirect("/signup?as=coach");
  if (step === "not_applicant" || step === "done") redirect("/dashboard");
  if (step === "register") {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("complete_coach_registration");
    if (!error && data === "registered") redirect("/profile/coach");
    return (
      <p role="alert" className="text-sm text-danger">
        <T>We couldn&apos;t finish your registration. Please refresh the page or contact support.</T>
      </p>
    );
  }

  // Every remaining step belongs to an applicant or self-registered professional with a plan.
  if (!plan) redirect("/dashboard");
  const planLabel = tr(PROFESSIONAL_PLAN_LABEL[plan]);
  const nutrition = planIncludesNutrition(plan);
  const price = formatMoney(platformPlan(plan).priceCents);
  const heading = (
    <div className="mb-6 space-y-1">
      <p className="text-sm font-semibold uppercase tracking-widest text-accent">
        {tr("{plan} registration", { plan: planLabel })}
      </p>
      <h1 className="text-3xl">
        {step === "payment" && tr("Your {plan} membership", { plan: planLabel })}
        {step === "verify_email" && <T>Payment received. Verify your email</T>}
        {step === "onboarding" && <T>Set up your professional profile</T>}
        {step === "billing" && tr("Your {plan} membership needs payment", { plan: planLabel })}
      </h1>
    </div>
  );

  if (step === "verify_email" && applicant) {
    return (
      <>
        {heading}
        <p className="mb-4 text-sm text-muted">
          <T>Your membership is paid. Enter the code we emailed you, or use the link in that email. You&apos;ll go straight into onboarding.</T>
        </p>
        <SignupForm
          next={PROFESSIONAL_JOIN_PATH}
          initialAccountType={plan}
          startWithVerification
          initialVerificationEmail={applicant.email}
        />
      </>
    );
  }

  if (step === "onboarding" && account) {
    const draft = await loadDraft(account.profile.id, account.profile.bio);
    const completion = profileCompletion(draft.draft, Boolean(draft.photoPath));
    return (
      <>
        {heading}
        <ol className="mb-5 space-y-2 text-sm">
          <li>✓ {tr("{plan} account type selected", { plan: planLabel })}</li>
          <li>✓ {tr("{plan} membership paid", { plan: planLabel })}</li>
          <li>✓ <T>Email verified</T></li>
          <li>
            {completion.ready ? "✓" : "○"}{" "}
            <T>Profile, services and professional information</T>
            {!completion.ready && (
              <span className="block pl-5 text-muted">
                {tr("Still needed: {items}", {
                  items: completion.missingRequired.map((check) => tr(check.label)).join(", "),
                })}
              </span>
            )}
          </li>
          <li>
            ○{" "}
            {nutrition ? (
              <T>Credentials: needed to unlock nutrition tools, reviewed separately</T>
            ) : (
              <T>Credentials (optional, reviewed separately)</T>
            )}
          </li>
        </ol>
        <p className="mb-4 text-sm text-muted">
          <T>When the required profile sections are done, choose Finish onboarding and go live in the profile editor. Your account activates and your profile is published straight away. GYMX2 credential review never holds up activation.</T>
        </p>
        {nutrition && (
          <p className="mb-4 text-sm text-muted">
            <T>Nutrition tools and nutrition discovery stay locked until GYMX2 approves a credential that matches your classification and US state. Your dashboard, messages, scheduling and general content work as soon as you activate.</T>
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Link href="/profile/coach" className="btn-primary">
            <T>Open the profile editor</T>
          </Link>
          <Link href="/profile/coach?tab=credentials" className="btn-secondary">
            <T>Add credentials</T>
          </Link>
        </div>
      </>
    );
  }

  const lapse = step === "billing" ? coachMembershipNotice(activation ?? null) : null;

  return (
    <>
      {heading}
      {one(params.checkout) === "cancelled" && (
        <p role="status" className="mb-4 rounded-lg border border-border p-3 text-sm">
          <T>Checkout wasn&apos;t completed. You haven&apos;t been charged.</T>
        </p>
      )}
      {one(params.checkout) === "complete" && !membership?.paid && (
        <p role="status" className="mb-4 rounded-lg border border-border p-3 text-sm">
          <T>We&apos;re waiting for Stripe to confirm your payment. Refresh this page in a moment.</T>
        </p>
      )}
      {membership && !membership.ok && (
        <p role="alert" className="mb-4 rounded-lg border border-danger p-3 text-sm text-danger">
          <T>We couldn&apos;t verify your membership status. Please refresh and try again.</T>
        </p>
      )}
      {lapse && (
        <p role="status" className="mb-4 rounded-lg border border-accent p-3 text-sm">
          {!lapse.hidden
            ? tr("Your account stays active, and your public profile stays up until {date}. Pay to keep it visible.", {
                date: new Date(lapse.hiddenFrom).toLocaleDateString("en-US", { dateStyle: "long", timeZone: "UTC" }),
              })
            : tr("Your public profile is hidden until your membership is paid. Your professional tools still work.")}
        </p>
      )}
      <section className="space-y-4">
        <div>
          <h2 className="text-2xl">{planLabel}</h2>
          <p className="text-2xl font-semibold">
            {price}
            <span className="text-base font-normal text-muted">
              <T>/month</T>
            </span>
          </p>
          <p className="text-xs text-muted">
            <T>Renews monthly until you cancel. Charged now, before your account is activated.</T>
          </p>
        </div>
        <ul className="space-y-1 text-sm text-muted">
          {PLAN_BENEFITS[plan].map((benefit) => (
            <li key={benefit}>· {tr(benefit)}</li>
          ))}
        </ul>
        {membership?.otherPlanActive ? (
          <p className="text-sm">
            <T>Your account already has another GYMX2 plan. Contact support to move it to your professional membership so you aren&apos;t billed twice.</T>
          </p>
        ) : membership?.needsBillingAttention && account ? (
          <ActionForm action={openCoachBilling}>
            <SubmitButton pendingText={tr("Opening...")} className="btn-primary w-full">
              <T>Update billing details</T>
            </SubmitButton>
            <FormStatus />
          </ActionForm>
        ) : (
          <ActionForm action={startCoachCheckout}>
            <SubmitButton pendingText={tr("Opening...")} className="btn-primary w-full">
              {membership?.checkoutOpen ? tr("Continue checkout") : tr("Pay and continue")}
            </SubmitButton>
            <FormStatus />
          </ActionForm>
        )}
        {!account && (
          <p className="text-sm text-muted">
            <T>Already paid or verified?</T>{" "}
            <Link href={`/login?next=${encodeURIComponent(PROFESSIONAL_JOIN_PATH)}`} className="text-link">
              <T>Log in</T>
            </Link>
          </p>
        )}
      </section>
    </>
  );
}
