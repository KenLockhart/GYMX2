import { redirect } from "next/navigation";
import { requireAuthenticatedAccount } from "@/lib/auth";
import { readRegistrationSession } from "@/lib/registration-session";
import { SUPPORT_LINKS } from "@/lib/owner-support-edit";

export const metadata = { title: "Support edits", robots: { index: false } };

export default async function SupportEditPage({ searchParams }: {
  searchParams: Promise<{ status?: string }>;
}) {
  const session = await readRegistrationSession();
  if (!session?.support || session.support.role === "admin") redirect("/dashboard");
  const { profile } = await requireAuthenticatedAccount();
  if (profile.id !== session.support.id || profile.role === "admin") redirect("/dashboard");
  const { status } = await searchParams;
  return (
    <main className="mx-auto w-full max-w-2xl space-y-5 px-5 py-8">
      <a className="text-link" href="/dashboard">Back to user dashboard</a>
      <h1 className="text-4xl">Support edits</h1>
      <p>Changes are saved to {session.support.email} and recorded under your owner account.</p>
      {status && <p role="status" className="rounded-lg border border-border bg-surface p-3">
        {status === "saved" ? "Profile updated." : status === "invalid"
          ? "Check the profile fields and use complete https links."
          : "Changes were not saved. Review the current profile and try again."}
      </p>}
      <form method="post" action="/owner-session" className="space-y-5">
        <input type="hidden" name="intent" value="save" />
        <input type="hidden" name="target" value={profile.id} />
        <input type="hidden" name="version" value={profile.updated_at} />
        <label className="block">Display name
          <input className="field-input mt-1 w-full" name="display_name" required maxLength={80} defaultValue={profile.display_name} />
        </label>
        <label className="block">Bio
          <textarea className="field-input mt-1 w-full" name="bio" rows={4} maxLength={1000} defaultValue={profile.bio} />
        </label>
        <label className="block">Language
          <select className="field-input mt-1 w-full" name="locale" defaultValue={profile.locale}>
            <option value="en">English</option><option value="es">Español</option>
          </select>
        </label>
        {profile.role === "member" && <div className="grid gap-4 sm:grid-cols-2">
          <label>Training experience
            <select className="field-input mt-1 w-full" name="experience" defaultValue={profile.experience ?? ""}>
              <option value="">Unspecified</option><option value="new">New</option>
              <option value="some">Some experience</option><option value="experienced">Experienced</option>
            </select>
          </label>
          <label>Focus
            <select className="field-input mt-1 w-full" name="focus" defaultValue={profile.focus ?? ""}>
              <option value="">Unspecified</option><option value="mind">Mind</option>
              <option value="body">Body</option><option value="spirit">Spirit</option>
            </select>
          </label>
        </div>}
        {SUPPORT_LINKS.map((field) => (
          <label className="block" key={field}>
            {({ website_url: "Website", instagram_url: "Instagram", youtube_url: "YouTube", tiktok_url: "TikTok", x_url: "X" })[field]}
            <input type="url" name={field} className="field-input mt-1 w-full" placeholder="https://" maxLength={300}
              defaultValue={profile[field] ?? ""} />
          </label>
        ))}
        <button className="btn-primary" type="submit">Save support edits</button>
      </form>
    </main>
  );
}
