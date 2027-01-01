"use client";

import { Headset, Mail, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocale, useT } from "@/i18n/client";
import { SupportEmail, SupportNotice, SupportTabForm } from "./support-controls";

const frameName = "gymx2-support";
type FrameState = "opening" | "ready" | "unavailable";

export function supportFrameState(frame: HTMLIFrameElement, firstLoad: boolean): FrameState {
  const view = frame.contentWindow;
  if (!view) return "unavailable";
  try {
    // The initial empty document is local, as are all failure redirects from /support/open.
    return view.location.href === "about:blank" && firstLoad ? "opening" : "unavailable";
  } catch {
    // The browser prevents reading the cross-origin portal's location.
    return "ready";
  }
}

// Keystrokes inside the cross-origin chat never reach the parent document.
// The portal can forward Escape without sharing conversation content.
export function isSupportClose(event: MessageEvent, frame: HTMLIFrameElement | null) {
  return event.origin === "https://gymx2.customer-support.app" &&
    event.data === "gymx2-support:close" &&
    event.source !== null && event.source === frame?.contentWindow;
}

function SupportFrame({ onDismiss }: { onDismiss: () => void }) {
  const { help } = useT();
  const form = useRef<HTMLFormElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const submitted = useRef(false);
  const firstLoad = useRef(true);
  const [state, setState] = useState<FrameState>("opening");

  useEffect(() => {
    // Both nodes are mounted. A named target without its frame would open another tab.
    if (!form.current || submitted.current) return;
    submitted.current = true;
    form.current.requestSubmit();
  }, []);

  useEffect(() => {
    function onMessage(event: MessageEvent) {
      if (isSupportClose(event, frame.current)) onDismiss();
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [onDismiss]);

  if (state === "unavailable") {
    return (
      <div role="status" className="m-auto flex flex-col items-center gap-3 p-6 text-center">
        <Mail className="size-7 text-accent" aria-hidden />
        <p className="[&_a]:inline-block">{help.unavailable} {help.emailUs} <SupportEmail />.</p>
      </div>
    );
  }

  return (
    <div className="relative min-h-0 flex-1">
      {state === "opening" && (
        <p role="status" className="absolute inset-0 grid place-items-center text-sm text-muted">
          {help.opening}
        </p>
      )}
      <iframe
        ref={frame}
        name={frameName}
        title={help.widgetTitle}
        className={`h-full w-full border-0 ${state === "opening" ? "invisible" : ""}`}
        onLoad={(event) => {
          const next = supportFrameState(event.currentTarget, firstLoad.current);
          firstLoad.current = false;
          setState(next);
        }}
      />
      <form ref={form} hidden action="/support/open" method="post" target={frameName} />
    </div>
  );
}

export function SupportWidget({ id, wide, onDismiss }: {
  id: string;
  wide: boolean;
  onDismiss: () => void;
}) {
  const { help, common } = useT();
  const locale = useLocale();
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    const panel = dialog.current!;
    if (wide) panel.show();
    else panel.showModal();
    closeButton.current?.focus({ preventScroll: true });
    return () => panel.close();
  }, [wide]);

  const dismiss = useCallback(() => {
    dialog.current?.close();
    onDismiss();
  }, [onDismiss]);

  useEffect(() => {
    // Older browsers don't dispatch cancel on non-modal dialogs.
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      dismiss();
    }
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [dismiss]);

  return (
    <dialog
      ref={dialog}
      id={id}
      data-support-chat=""
      closedby="closerequest"
      aria-labelledby={`${id}-title`}
      onCancel={(event) => { event.preventDefault(); dismiss(); }}
      className="fixed inset-0 z-20 m-0 h-dvh max-h-none w-full max-w-none flex-col overflow-hidden bg-surface pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] text-foreground shadow-2xl shadow-black/50 open:flex md:inset-auto md:right-6 md:bottom-[calc(5.5rem+env(safe-area-inset-bottom))] md:h-[min(640px,calc(100dvh-10rem-env(safe-area-inset-bottom)))] md:w-[380px] md:rounded-2xl md:border md:border-border md:p-0 print:hidden"
    >
      <div className="flex shrink-0 items-center gap-1.5 border-b border-border py-2 pr-1.5 pl-4 text-[13px]">
        <Headset className="size-[18px] shrink-0 text-accent" aria-hidden />
        <h2 id={`${id}-title`} className="mr-auto text-lg leading-tight">{help.widgetTitle}</h2>
        <SupportTabForm label={help.openInTab} />
        <button
          type="button"
          ref={closeButton}
          aria-label={common.close}
          onClick={dismiss}
          className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-full hover:bg-surface-raised focus-visible:outline-2 focus-visible:outline-accent"
        >
          <X className="size-5" aria-hidden />
        </button>
      </div>
      <div className="shrink-0 space-y-1 border-b border-border px-4 py-3">
        <SupportNotice locale={locale} />
        {help.chatLanguage && <p className="text-sm text-muted">{help.chatLanguage}</p>}
      </div>
      <SupportFrame onDismiss={dismiss} />
    </dialog>
  );
}
