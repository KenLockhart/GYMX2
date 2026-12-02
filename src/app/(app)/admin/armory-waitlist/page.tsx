import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Armory Waitlist" };

type WaitlistEntry = {
  request_id: string;
  item_id: string;
  item_title: string | null;
  contact_name: string;
  email: string;
  phone: string;
  created_at: string;
};

export default async function ArmoryWaitlistAdminPage() {
  await requireAdmin();
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("list_armory_waitlist_requests");
  const entries = (data ?? []) as WaitlistEntry[];

  return (
    <main className="mx-auto w-full max-w-6xl flex-1 space-y-6 px-4 py-8 sm:px-6">
      <Link href="/admin" className="text-link text-sm">Back to Admin</Link>
      <div>
        <h1 className="text-4xl">Armory Waitlist</h1>
        <p className="mt-2 max-w-2xl text-sm text-muted">
          Contact details are for notifying people about the item they requested. No messages are sent from this page.
        </p>
      </div>
      {error ? (
        <p role="alert" className="text-danger">We couldn’t load the waitlist. Please refresh and try again.</p>
      ) : entries.length === 0 ? (
        <p className="rounded-lg border border-border bg-surface p-4 text-muted">No waitlist requests yet.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-surface">
          <table className="w-full min-w-[48rem] text-left text-sm">
            <thead>
              <tr className="border-b border-border text-muted">
                <th scope="col" className="p-3 font-medium">Item</th>
                <th scope="col" className="p-3 font-medium">Name</th>
                <th scope="col" className="p-3 font-medium">Email</th>
                <th scope="col" className="p-3 font-medium">Mobile phone</th>
                <th scope="col" className="p-3 font-medium">Requested</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => (
                <tr key={entry.request_id} className="border-b border-border last:border-0">
                  <td className="p-3">{entry.item_title ?? entry.item_id}</td>
                  <td className="p-3">{entry.contact_name}</td>
                  <td className="p-3"><a className="text-link" href={`mailto:${entry.email}`}>{entry.email}</a></td>
                  <td className="p-3"><a className="text-link" href={`tel:${entry.phone}`}>{entry.phone}</a></td>
                  <td className="p-3">{new Date(entry.created_at).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}

