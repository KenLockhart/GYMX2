import { ArrowRight, Clock3, Headset, Mail, MessagesSquare, ShieldCheck } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { SupportContact } from "@/components/support-contact";
import { SupportEmail } from "@/components/support-controls";
import { messages } from "@/i18n/messages";
import { getLocale, getT } from "@/i18n/server";
import { requireAuthenticatedAccount } from "@/lib/auth";
import { readRegistrationSession } from "@/lib/registration-session";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT()).help.title };
}

export default async function HelpPage({ searchParams }: {
  searchParams: Promise<{ issue?: string | string[] }>;
}) {
  await requireAuthenticatedAccount();
  const [session, locale, params] = await Promise.all([readRegistrationSession(), getLocale(), searchParams]);
  const t = messages[locale].help;

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <h1 className="text-5xl">{t.title}</h1>

      <section className="grid gap-6 rounded-xl border border-border bg-surface p-5 sm:p-7 md:grid-cols-2 md:gap-8">
        <div className="space-y-4">
          <h2 className="flex items-center gap-3 text-3xl">
            <Headset className="size-7 shrink-0 text-accent" aria-hidden />
            {t.chat}
          </h2>
          <p className="leading-relaxed text-muted">{t.topics}</p>
          <SupportContact widget session={session} locale={locale} unavailable={params.issue === "unavailable"} />
        </div>
        <div className="flex gap-3 border-t border-border pt-5 md:border-t-0 md:border-l md:pt-0 md:pl-7">
          <Clock3 className="mt-1 size-5 shrink-0 text-accent" aria-hidden />
          <div className="space-y-2 leading-relaxed">
            <p className="font-semibold">{t.hours}</p>
            <p className="text-sm text-muted">{t.holidays}</p>
            <p className="text-muted">{t.afterHours}</p>
          </div>
        </div>
      </section>

      <div className="grid gap-5 md:grid-cols-[3fr_2fr]">
        <section className="space-y-3 rounded-xl border border-border p-5 sm:p-7">
          <MessagesSquare className="size-6 text-accent" aria-hidden />
          <h2 className="text-2xl leading-tight">{t.adviceTitle}</h2>
          <p className="leading-relaxed text-muted">{t.advice}</p>
          <Link href="/messages" className="text-link inline-flex min-h-11 items-center gap-2">
            {t.messages} <ArrowRight className="size-4" aria-hidden />
          </Link>
        </section>
        <section className="space-y-3 rounded-xl border border-border p-5 sm:p-7">
          <Mail className="size-6 text-accent" aria-hidden />
          <h2 className="text-2xl leading-tight">{t.emailTitle}</h2>
          <SupportEmail />
        </section>
      </div>

      <section className="flex gap-3 py-2">
        <ShieldCheck className="mt-0.5 size-5 shrink-0 text-muted" aria-hidden />
        <div>
          <h2 className="text-lg">{t.before}</h2>
          <p className="text-sm leading-relaxed text-muted">{t.warning}</p>
        </div>
      </section>
    </div>
  );
}
