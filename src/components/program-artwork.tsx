"use client";

import { useState } from "react";

export function automaticProgramThumbnailSrc(src: string) {
  return `${src}${src.includes("?") ? "&" : "?"}automatic=1`;
}

export function programArtworkFallbackAfterError(src: string | null, automaticOnly: boolean) {
  return src && !automaticOnly ? automaticProgramThumbnailSrc(src) : null;
}

export function ProgramArtwork({
  src,
  className = "",
}: {
  src: string | null;
  className?: string;
}) {
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const [automaticFor, setAutomaticFor] = useState<string | null>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const automaticOnly = src !== null && automaticFor === src;
  const shownSrc = src === null
    ? null
    : automaticOnly
      ? automaticProgramThumbnailSrc(src)
      : src;
  const failed = src !== null && failedSrc === src;
  const loaded = shownSrc !== null && loadedSrc === shownSrc;

  return (
    <div
      className={`relative aspect-video overflow-hidden rounded-xl bg-surface-raised ${className}`}
    >
      <div
        aria-hidden="true"
        className="absolute inset-0 grid place-items-center bg-gradient-to-br from-accent/15 via-surface-raised to-background p-5"
      >
        <span className="grid size-12 place-items-center rounded-2xl border border-accent/35 bg-background/75 text-xl text-accent">
          ✦
        </span>
      </div>
      {shownSrc && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element -- short-lived, access-checked Program thumbnail
        <img
          key={shownSrc}
          src={shownSrc}
          alt=""
          loading="lazy"
          onLoad={() => setLoadedSrc(shownSrc)}
          onError={() => {
            setLoadedSrc(null);
            const fallbackSrc = programArtworkFallbackAfterError(src, automaticOnly);
            if (fallbackSrc) setAutomaticFor(src);
            else setFailedSrc(src);
          }}
          className={`absolute inset-0 size-full object-cover transition-opacity duration-200 ${loaded ? "opacity-100" : "opacity-0"}`}
        />
      ) : null}
    </div>
  );
}
