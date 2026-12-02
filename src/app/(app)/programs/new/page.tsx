import Link from "next/link";
import { ProgramStudioForm } from "@/components/program-studio";
import { requireCoachOrAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { createProgram } from "../actions";

export default async function NewProgramPage() {
  const { profile } = await requireCoachOrAdmin();
  const supabase = await createClient();
  const [{ data: memberRows }, { data: videoRows }] = await Promise.all([
    supabase
      .from("coach_members")
      .select("member:profiles!member_id(id, display_name)")
      .eq("coach_id", profile.id),
    supabase
      .from("videos")
      .select("id, title")
      .eq("coach_id", profile.id)
      .eq("status", "ready")
      .eq("paid_program_exclusive", false)
      .order("created_at", { ascending: false }),
  ]);
  const members = ((memberRows ?? []) as unknown as {
    member: { id: string; display_name: string } | null;
  }[])
    .flatMap((row) => row.member ? [{ id: row.member.id, displayName: row.member.display_name }] : [])
    .sort((a, b) => a.displayName.localeCompare(b.displayName));

  return (
    <div className="space-y-5">
      <Link href="/programs" className="text-link text-sm">Back to Programs</Link>
      <ProgramStudioForm
        action={createProgram}
        members={members}
        introVideos={(videoRows ?? []) as { id: string; title: string }[]}
      />
    </div>
  );
}
