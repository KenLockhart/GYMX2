import Link from "next/link";
import { ProgramStudioForm } from "@/components/program-studio";
import { requireCoachOrAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { listLinkedMemberIdentities } from "@/lib/profile-read-server";
import { programIntroChoices, type ProgramIntroCandidate } from "@/lib/programs";
import { createProgram } from "../actions";

export default async function NewProgramPage() {
  const { profile } = await requireCoachOrAdmin();
  const supabase = await createClient();
  const [{ data: adminMemberRows }, linkedMembers, { data: videoRows }] = await Promise.all([
    profile.role === "admin"
      ? supabase
          .from("coach_members")
          .select("member:profiles!member_id(id, display_name)")
          .eq("coach_id", profile.id)
      : Promise.resolve({ data: null }),
    profile.role === "admin"
      ? Promise.resolve([])
      : listLinkedMemberIdentities(supabase),
    supabase
      .from("videos")
      .select("id, title, coach_id, status, category, paid_program_exclusive")
      .eq("coach_id", profile.id)
      .eq("status", "ready")
      .eq("paid_program_exclusive", false)
      .eq("category", "Program Videos")
      .order("created_at", { ascending: false }),
  ]);
  const members = profile.role === "admin"
    ? (((adminMemberRows ?? []) as unknown as {
        member: { id: string; display_name: string } | null;
      }[])
        .flatMap((row) => row.member
          ? [{ id: row.member.id, display_name: row.member.display_name }]
          : []))
    : linkedMembers;
  const sortedMembers = [...members].sort((a, b) => a.display_name.localeCompare(b.display_name));

  return (
    <div className="space-y-5">
      <Link href="/programs" className="text-link text-sm">Back to Programs</Link>
      <ProgramStudioForm
        action={createProgram}
        members={sortedMembers.map((member) => ({ id: member.id, displayName: member.display_name }))}
        introVideos={programIntroChoices(
          (videoRows ?? []) as ProgramIntroCandidate[],
          profile.id,
        ).map(({ id, title }) => ({ id, title }))}
      />
    </div>
  );
}
