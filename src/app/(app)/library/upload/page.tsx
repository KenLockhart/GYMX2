import type { Metadata } from "next";
import Link from "next/link";
import { getT } from "@/i18n/server";
import { requireCoachOrAdmin } from "@/lib/auth";
import { isStreamConfigured } from "@/lib/stream";
import { createClient } from "@/lib/supabase/server";
import { idSchema } from "@/lib/validation";
import { UploadForm } from "./upload-form";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT()).library.upload };
}

function uploadReturnTo(value: string | string[] | undefined, role: string) {
  const requested = Array.isArray(value) ? value[0] : value;
  if (role === "coach" && requested === "/library/daily-content")
    return "/library/daily-content";
  if (role === "admin" && requested === "/admin/daily-content")
    return "/admin/daily-content";
  return "/library";
}

export default async function UploadPage({
  searchParams,
}: {
  searchParams: Promise<{
    returnTo?: string | string[];
    programId?: string | string[];
    category?: string | string[];
  }>;
}) {
  const { profile } = await requireCoachOrAdmin();
  const params = await searchParams;
  const parsedProgramId = idSchema.safeParse(
    Array.isArray(params.programId) ? params.programId[0] : params.programId,
  );
  let paidProgramId: string | null = null;
  if (parsedProgramId.success) {
    const { data: program } = await (await createClient())
      .from("programs")
      .select("id, coach_id, platform_owned, pricing_mode")
      .eq("id", parsedProgramId.data)
      .maybeSingle();
    if (
      program &&
      program.coach_id === profile.id &&
      program.pricing_mode !== null &&
      ((profile.role === "admin" && program.platform_owned) ||
        (profile.role === "coach" && !program.platform_owned))
    ) {
      paidProgramId = program.id;
    }
  }
  const returnTo = paidProgramId
    ? `/programs/${paidProgramId}`
    : uploadReturnTo(params.returnTo, profile.role);
  const isDailyContentUpload = !paidProgramId && returnTo !== "/library";
  const programVideoUpload = !paidProgramId &&
    (Array.isArray(params.category) ? params.category[0] : params.category) === "Program Videos";
  const t = (await getT()).library;

  return (
    <div className="space-y-6">
      <Link href={returnTo} className="text-link text-sm">
        {isDailyContentUpload ? t.dailyContent.open : t.back}
      </Link>
      <h1 className="text-5xl">{t.upload}</h1>
      {isDailyContentUpload && <p className="max-w-xl text-sm text-muted">{t.dailyContentUploadPrivacy}</p>}
      {programVideoUpload && <p className="max-w-xl text-sm text-muted">{t.programVideosUploadHint}</p>}
      {paidProgramId && <p className="max-w-xl text-sm text-muted">This private upload can only be attached to a lesson in this paid Program.</p>}
      {isStreamConfigured() ? (
        <UploadForm
          returnTo={returnTo}
          dailyContentUpload={isDailyContentUpload}
          paidProgramId={paidProgramId}
          programVideoUpload={programVideoUpload}
        />
      ) : (
        <p
          role="status"
          className="rounded-lg border border-border bg-surface p-4 text-muted"
        >
          {t.uploadsOff}
        </p>
      )}
    </div>
  );
}
