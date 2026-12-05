"use client";

import { useState } from "react";
import { useTr } from "@/i18n/t";

export function VideoPlayer({
  playerUrl,
  title,
  posterUrl,
}: {
  playerUrl: string;
  title: string;
  posterUrl: string | null;
}) {
  const tr = useTr();
  const [started, setStarted] = useState(false);
  const [failedPosterUrl, setFailedPosterUrl] = useState<string | null>(null);
  const showPoster = Boolean(posterUrl && !started && failedPosterUrl !== posterUrl);

  return (
    <div className="relative aspect-video overflow-hidden rounded-lg bg-black">
      {(!showPoster) && (
        <iframe
          src={playerUrl}
          title={title}
          loading="lazy"
          allow="accelerometer; gyroscope; autoplay; encrypted-media; picture-in-picture"
          allowFullScreen
          className="absolute inset-0 size-full border-0"
        />
      )}
      {showPoster && (
        <>
          {/* Private, short-lived URL minted only after the caller's video access check. */}
          {/* eslint-disable-next-line @next/next/no-img-element -- signed private thumbnail */}
          <img
            src={posterUrl!}
            alt=""
            onError={() => setFailedPosterUrl(posterUrl)}
            className="absolute inset-0 size-full object-cover"
          />
          <button
            type="button"
            onClick={() => setStarted(true)}
            aria-label={tr("Play video")}
            className="absolute inset-0 grid place-items-center bg-black/20 text-white transition-colors hover:bg-black/35 focus-visible:outline-2 focus-visible:outline-offset-[-4px] focus-visible:outline-white"
          >
            <span className="grid size-16 place-items-center rounded-full bg-black/65 shadow-lg">
              <svg aria-hidden viewBox="0 0 24 24" fill="currentColor" className="ml-1 size-7">
                <path d="M8 5.5v13l11-6.5-11-6.5Z" />
              </svg>
            </span>
          </button>
        </>
      )}
    </div>
  );
}
