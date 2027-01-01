"use client";

import { Headset } from "lucide-react";
import { usePathname } from "next/navigation";
import {
  createContext, useCallback, useContext, useId, useRef, useState, useSyncExternalStore,
  type ComponentProps, type ReactNode,
} from "react";
import { useT } from "@/i18n/client";
import { SupportWidget } from "./support-widget";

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

const HelpTrigger = createContext<ComponentProps<"button"> | null>(null);

// /help has its own server-authorized entry point instead of the round button.
export function HelpChatButton({ label }: { label: string }) {
  const trigger = useContext(HelpTrigger);
  return (
    <button type="button" {...trigger} className="btn-primary min-h-11 w-full cursor-pointer sm:w-auto">
      {label}
    </button>
  );
}

type Launcher = "floating" | "help" | null;

export function SupportChatProvider({ floating, children }: { floating: boolean; children: ReactNode }) {
  const { help } = useT();
  const path = usePathname();
  const wide = useSyncExternalStore(watchWidth, () => desktop().matches, () => false);
  const launcher: Launcher = floating && !hideFloatingHelp(path, wide)
    ? "floating" : /^\/help\/?$/.test(path) ? "help" : null;
  const [openAt, setOpenAt] = useState<Launcher>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();

  // Preserve the same frame between eligible pages, including when leaving /help.
  // Entering /help or a hidden route must discard it, even on Back or a resize.
  if (openAt && openAt !== launcher) {
    setOpenAt(launcher === "floating" ? launcher : null);
  }

  const close = useCallback(() => {
    setOpenAt(null);
    trigger.current?.focus({ preventScroll: true });
  }, []);
  const controls: ComponentProps<"button"> = {
    ref: trigger,
    "aria-haspopup": "dialog",
    "aria-controls": openAt ? id : undefined,
    "aria-expanded": !!openAt,
    onClick: () => setOpenAt(launcher),
  };

  return (
    <HelpTrigger value={launcher === "help" ? controls : null}>
      {children}
      {launcher === "floating" && (
        <button
          {...controls}
          type="button"
          data-floating-help=""
          aria-label={help.title}
          className="fixed right-4 bottom-[calc(0.5rem+env(safe-area-inset-bottom))] z-20 grid size-14 cursor-pointer place-items-center rounded-full bg-accent text-accent-foreground shadow-lg ring-1 ring-black/15 hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent sm:right-6 sm:bottom-[calc(1rem+env(safe-area-inset-bottom))] print:hidden"
        >
          <Headset className="size-7" aria-hidden />
        </button>
      )}
      {openAt && <SupportWidget id={id} wide={wide} onDismiss={close} />}
    </HelpTrigger>
  );
}
