import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import type { Locale } from "@/i18n/config";
import { messages } from "@/i18n/messages";
import { SUPPORT_EMAIL } from "@/lib/legal";

export function SupportEmail() {
  return <a className="text-link break-all" href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>;
}

export function SupportNotice({ locale }: { locale: Locale }) {
  const t = messages[locale].help;
  return (
    <p className="w-full text-sm text-muted">
      {t.privacyNotice}{" "}
      <Link href="/privacy" className="text-link">{t.privacyPolicy}</Link>.
    </p>
  );
}

export function SupportTabForm({ label }: { label: string }) {
  return (
    <form action="/support/open" method="post" target="_blank" rel="noopener">
      <button type="submit" className="text-link inline-flex min-h-11 cursor-pointer items-center gap-1">
        {label}
        <ArrowUpRight className="size-4 shrink-0" aria-hidden />
      </button>
    </form>
  );
}
