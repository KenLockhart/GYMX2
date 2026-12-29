"use client";

import { useEffect, useState } from "react";
import type { SupportView } from "@/lib/owner-support";

export function OwnerSupportBanner({ view, editable }: { view: SupportView; editable: boolean }) {
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    const expires = Date.parse(view.expires_at);
    const leave = () => window.location.replace("/owner-session");
    const timer = window.setTimeout(leave, Math.max(0, expires - Date.now()));
    const check = (event: PageTransitionEvent) => {
      if (Date.now() >= expires) leave();
      else if (event.persisted) window.location.reload();
    };
    const prevent = (event: SubmitEvent) => {
      const form = event.target;
      if (!(form instanceof HTMLFormElement) || form.method === "dialog" ||
          form.getAttribute("action") === "/owner-session" ||
          (form.method === "get" && !form.querySelector('[name^="$ACTION_"]') && form.getAttribute("action"))) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setBlocked(true);
    };
    window.addEventListener("pageshow", check);
    document.addEventListener("submit", prevent, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pageshow", check);
      document.removeEventListener("submit", prevent, true);
    };
  }, [view.expires_at]);

  return (
    <aside aria-label="Owner support" className="sticky top-0 z-[100] bg-[#c8f135] px-3 py-2 text-sm text-black shadow-md">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-4 gap-y-1">
        <div className="min-w-0 flex-1">
          <strong className="block break-all">Acting as {view.email}</strong>
          <span className="text-xs">Owner support · {editable ? "Use Support edits to make changes" : "View only"} · 15 min limit</span>
        </div>
        {editable && <a href="/owner-session/edit" className="font-bold underline underline-offset-4">Support edits</a>}
        <form action="/owner-session" method="post">
          <button type="submit" name="intent" value="end" role="switch" aria-checked="true"
            className="rounded-md bg-black px-3 py-2 font-semibold text-white">Return to Admin</button>
        </form>
      </div>
      {blocked && <p role="status" className="mt-1 text-center font-semibold">
        That action is locked in support mode. {editable ? "Open Support edits to update this profile." : "Return to Admin to continue."}
      </p>}
    </aside>
  );
}
