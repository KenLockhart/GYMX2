import { notFound } from "next/navigation";
import { ProgramStudioForm } from "@/components/program-studio";
import { isProgramStudioPreviewAvailable } from "@/lib/program-studio-preview";
import { previewProgramStudio } from "./preview-actions";

export const dynamic = "force-dynamic";

const previewMembers = [
  { id: "preview-member-avery", displayName: "Avery" },
  { id: "preview-member-kai", displayName: "Kai" },
  { id: "preview-member-jordan", displayName: "Jordan" },
];

const previewIntroVideos = [
  { id: "preview-intro-video", title: "Eight-week plan overview (preview)" },
];

const previewInitial = {
  title: "Strength Foundations (Design Preview)",
  description:
    "A sample eight-week program for building consistent strength with clear, progressive sessions.",
  introVideoId: "preview-intro-video",
  pricingMode: "one_time" as const,
  priceCents: 12000,
  audience: "selected_members" as const,
  selectedMemberIds: ["preview-member-avery", "preview-member-kai"],
};

export default function ProgramStudioPreviewPage() {
  if (!isProgramStudioPreviewAvailable()) notFound();

  return (
    <main className="mx-auto w-full max-w-7xl flex-1 space-y-6 px-4 py-8 sm:px-6">
      <p
        role="status"
        className="rounded-xl border border-accent/30 bg-accent/5 px-4 py-3 text-sm font-medium text-foreground"
      >
        Design preview. Nothing is saved and no payment is taken.
      </p>
      <ProgramStudioForm
        action={previewProgramStudio}
        members={previewMembers}
        introVideos={previewIntroVideos}
        initial={previewInitial}
      />
    </main>
  );
}
