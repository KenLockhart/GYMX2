"use client";

import { ArrowRight, Clock3, Headset, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useT } from "@/i18n/client";

// Match the md breakpoint used by the fixed coach booking bar.
const desktop = () => window.matchMedia("(min-width: 48rem)");
function watchWidth(update: () => void) {
  const media = desktop();
  media.addEventListener("change", update);
  return () => media.removeEventListener("change", update);
}

export function hideFloatingHelp(pathname: string, wide: boolean) {
  const path = pathname.replace(/\/+$/, "");
  return path === "/help" ||
    /^\/messages(?:\/|$)/.test(path) ||
    /^\/groups\/[^/]+$/.test(path) ||
    /^\/calendar\/[^/]+\/(live|join)$/.test(path) ||
    path.split("/").includes("print") ||
    (!wide && /^\/coaches(?:\/|$)/.test(path));
}

// Only the server-rendered contact controls cross this boundary.
export function FloatingHelp({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const search = useSearchParams();
  const wide = useSyncExternalStore(watchWidth, () => desktop().matches, () => false);
  if (hideFloatingHelp(pathname, wide)) return null;

  // The layout persists across navigation. A new page always gets a closed disclosure.
  return <HelpDisclosure key={`${pathname}?${search}`}>{children}</HelpDisclosure>;
}

function HelpDisclosure({ children }: { children: ReactNode }) {
  const { help, common } = useT();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  function dismiss() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  useEffect(() => {
    if (!open) return;
    function outside(event: Event) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") dismiss();
    }
    document.addEventListener("click", outside, true);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("click", outside, true);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  return (
    <div
      ref={root}
      data-floating-help=""
      className="fixed right-4 bottom-[calc(0.5rem+env(safe-area-inset-bottom))] z-20 sm:right-6 sm:bottom-[calc(1rem+env(safe-area-inset-bottom))] print:hidden"
    >
      <button
        ref={trigger}
        type="button"
        aria-label={help.title}
        aria-controls={panelId}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="grid size-14 cursor-pointer place-items-center rounded-full bg-accent text-accent-foreground shadow-lg ring-1 ring-black/15 hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
      >
        <Headset className="size-7" aria-hidden />
      </button>
      <section
        id={panelId}
        hidden={!open}
        aria-labelledby={`${panelId}-title`}
        className="absolute right-0 bottom-full mb-3 max-h-[calc(100dvh-10rem-env(safe-area-inset-bottom))] w-[min(22rem,calc(100vw-2rem))] overflow-y-auto overscroll-contain rounded-2xl border border-border bg-surface shadow-2xl shadow-black/50"
      >
        <div className="space-y-4 p-5 [&_.btn-primary]:w-full [&_.btn-primary]:transition-none">
          <div className="flex items-center justify-between gap-2">
            <h2 id={`${panelId}-title`} className="text-3xl leading-none">{help.needHelp}</h2>
            <button
              type="button"
              aria-label={common.close}
              onClick={dismiss}
              className="-my-2 -mr-2 grid size-11 cursor-pointer place-items-center rounded-full text-muted hover:bg-surface-raised hover:text-foreground focus-visible:outline-2 focus-visible:outline-accent"
            >
              <X className="size-5" aria-hidden />
            </button>
          </div>
          <div className="flex gap-2.5 text-sm">
            <Clock3 className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden />
            <div>
              <p className="font-semibold">{help.hours}</p>
              <p className="mt-1 text-muted">{help.holidays}</p>
            </div>
          </div>
          {children}
        </div>
        <Link
          href="/help"
          className="text-link flex min-h-12 items-center justify-between gap-2 border-t border-border px-5 py-3 text-sm hover:bg-surface-raised focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-accent"
        >
          {help.visitHelp}
          <ArrowRight className="size-4" aria-hidden />
        </Link>
      </section>
    </div>
  );
}
