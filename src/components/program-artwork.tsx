"use client";

import { useState } from "react";

export function ProgramArtwork({
  src,
  className = "",
}: {
  src: string | null;
  className?: string;
}) {
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const loaded = src !== null && loadedSrc === src;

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
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element -- short-lived, access-checked Program thumbnail
        <img
          key={src}
          src={src}
          alt=""
          loading="lazy"
          onLoad={() => setLoadedSrc(src)}
          onError={() => setLoadedSrc(null)}
          className={`absolute inset-0 size-full object-cover transition-opacity duration-200 ${loaded ? "opacity-100" : "opacity-0"}`}
        />
      ) : null}
    </div>
  );
}
