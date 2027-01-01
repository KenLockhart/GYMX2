import "server-only";
import type { Locale } from "@/i18n/config";
import { messages } from "@/i18n/messages";
import { supportIdentity, supportSigningKey, type SupportSession } from "@/lib/support-pass";
import { HelpChatButton } from "./floating-help";
import { SupportEmail, SupportNotice, SupportTabForm } from "./support-controls";

export function SupportContact({ session, locale, compact = false, unavailable = false, widget = false }: {
  session: SupportSession;
  locale: Locale;
  compact?: boolean;
  widget?: boolean;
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
          {widget ? <HelpChatButton label={t.chat} /> : <SupportTabForm label={t.chat} />}
          <SupportNotice locale={locale} />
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
