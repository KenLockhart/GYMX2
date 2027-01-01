import "server-only";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import type { Locale } from "@/i18n/config";
import { messages } from "@/i18n/messages";
import { SUPPORT_EMAIL } from "@/lib/legal";
import { supportIdentity, supportSigningKey, type SupportSession } from "@/lib/support-pass";

export function SupportEmail() {
  return <a className="text-link break-all" href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>;
}

export function SupportContact({ session, locale, compact = false, unavailable = false }: {
  session: SupportSession;
  locale: Locale;
  compact?: boolean;
  unavailable?: boolean;
}) {
  const t = messages[locale].help;
  const canChat = !unavailable && supportIdentity(session) !== null && supportSigningKey() !== null;
  return (
    <div className={compact
      ? "mt-5 flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-border pt-4 text-sm"
      : "space-y-2"}>
      {compact && <span className="font-semibold">{t.needHelp}</span>}
      {canChat ? (
        <>
          <form action="/support/open" method="post" target="_blank" rel="noopener">
            <button type="submit" className={compact
              ? "text-link inline-flex min-h-11 items-center gap-1"
              : "btn-primary min-h-11 w-full gap-2 sm:w-auto"}>
              {t.chat}
              <ArrowUpRight className="size-4" aria-hidden />
            </button>
          </form>
          <p className="w-full text-sm text-muted">
            {t.privacyNotice}{" "}
            <Link href="/privacy" className="text-link">{t.privacyPolicy}</Link>.
          </p>
        </>
      ) : (
        <span role={unavailable ? "status" : undefined}>
          {unavailable && `${t.unavailable} `}{t.emailUs} <SupportEmail />
        </span>
      )}
      {t.chatLanguage && (!compact || canChat) && (
        <p className="w-full text-sm text-muted">{t.chatLanguage}</p>
      )}
    </div>
  );
}
