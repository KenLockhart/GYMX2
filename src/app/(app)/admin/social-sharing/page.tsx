import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm, Field, FormStatus, SubmitButton } from "@/components/form-parts";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { appendDraftContent, createDraft, saveAudience, saveChannel, saveGlobalSwitch, saveScopedSwitch, reviewVersion, saveAssignment, saveCampaignState } from "./actions";
import { AUDIENCES, CHANNELS, isUuid } from "./configuration";

export const metadata: Metadata = { title: "Social media sharing" };

type Campaign = { campaign_id: string; campaign_key: string; status: string; published_version_no: number | null; created_at: string };
type Flag = { flag_key: string; flag_group: string; description: string; default_enabled: boolean; allowed_scopes: string[]; global_override: boolean | null; scoped_override_count: number };
type Override = { flag_key: string; scope_type: string; scope_key: string; enabled: boolean };
type Audience = { audience_key: string; effect: string };
type Channel = { channel_key: string; enabled: boolean; quick_share: boolean; copy_message_share: boolean; native_share: boolean; copy_link: boolean };
type Version = { version_no: number; title: string; summary: string; message_snapshot: string; disclosure_state: string };
type Config = { campaign: { id: string; campaign_key: string; status: string }; versions: Version[]; audiences: Audience[]; channels: Channel[] };
const path = "/admin/social-sharing";
const panel = "rounded-2xl border border-border bg-surface p-5 space-y-4";
const titleCase = (key: string) => key.replaceAll("_", " ");

export default async function SocialSharingPage({ searchParams }: { searchParams: Promise<{ campaign?: string; before?: string; cursor?: string }> }) {
  await requireAdmin();
  const query = await searchParams;
  const db = await createClient();
  const selected = typeof query.campaign === "string" && isUuid(query.campaign) ? query.campaign : null;
  const page = typeof query.before === "string" && Number.isFinite(Date.parse(query.before)) &&
    typeof query.cursor === "string" && isUuid(query.cursor)
    ? { p_before_created_at: query.before, p_before_id: query.cursor } : {};
  const [campaignsResult, flagsResult, detailResult, overridesResult, assignmentsResult, affiliatesResult] = await Promise.all([
    db.rpc("admin_sharing_list_campaigns", { p_limit: 50, ...page }),
    db.rpc("admin_sharing_list_features"),
    selected ? db.rpc("admin_sharing_get_campaign_config", { p_campaign_id: selected }) : Promise.resolve(null),
    db.rpc("admin_sharing_list_feature_overrides", { p_limit: 100 }),
    db.rpc("admin_sharing_list_assignments"),
    db.rpc("admin_sharing_list_eligible_affiliates"),
  ]);
  // Never replace a failed or unavailable read with a misleading empty state.
  if (campaignsResult.error || flagsResult.error || detailResult?.error || overridesResult.error || assignmentsResult.error || affiliatesResult.error) {
    return <section className={panel}><h1 className="text-2xl font-bold">Social media sharing</h1><p role="alert" className="text-danger">The sharing configuration is unavailable. No changes have been made.</p><Link className="text-accent underline" href={path}>Try again</Link></section>;
  }
  const campaigns = (campaignsResult.data ?? []) as Campaign[];
  const flags = (flagsResult.data ?? []) as Flag[];
  const overrides = (overridesResult.data ?? []) as Override[];
  const config = detailResult?.data as Config | null;
  const latest = config?.versions.at(-1);
  const assignments = (assignmentsResult.data ?? []) as { assignment_id: string; scope_type: string; scope_key: string; decision: string; beneficiary_id: string | null }[];
  const affiliates = (affiliatesResult.data ?? []) as { affiliate_id: string; code: string; display_name: string }[];
  const reviewResult = config && latest ? await db.rpc("admin_sharing_get_version_review", {
    p_campaign_id: config.campaign.id, p_version_no: latest.version_no,
  }) : null;
  const latestContentResult = config && latest ? await db.rpc("admin_sharing_get_campaign_content", {
    p_campaign_id: config.campaign.id, p_version_no: latest.version_no,
  }) : null;
  if (latestContentResult?.error || reviewResult?.error) {
    return <section className={panel}><h1 className="text-2xl font-bold">Social media sharing</h1><p role="alert" className="text-danger">The campaign content could not be read. Reload before editing.</p><Link className="text-accent underline" href={path}>Back to campaigns</Link></section>;
  }
  const latestContent = latestContentResult?.data?.content as { destination_path?: string; og_title?: string; og_description?: string } | null;
  const last = campaigns.at(-1);
  return (
    <div className="space-y-5">
      <header>
        <h1 className="text-2xl font-bold">Social media sharing</h1>
        <p className="mt-1 text-sm text-muted">Create role-specific campaign drafts and configure social channels and feature switches.</p>
      </header>
      <div className="rounded-xl border border-border bg-surface-raised p-4">
        <p className="font-medium">Pre-release configuration</p>
        <p className="text-sm text-muted">The master switch remains release-locked. Review and schedule content here without exposing it to users until release verification is complete.</p>
      </div>
      <section className={panel}>
        <h2 className="text-lg font-semibold">Campaigns</h2>
        <ActionForm action={createDraft} className="flex flex-wrap items-end gap-3">
          <Field label="New campaign key" name="key" placeholder="welcome-coach" required maxLength={63} />
          <SubmitButton className="btn-primary" pendingText="Creating…">Create draft</SubmitButton>
          <FormStatus />
        </ActionForm>
        {campaigns.length === 0 ? <p className="text-sm text-muted">No campaigns on this page.</p> :
          <ul className="divide-y divide-border">
            {campaigns.map((campaign) => (
              <li key={campaign.campaign_id}>
                <Link aria-current={selected === campaign.campaign_id ? "page" : undefined} className="flex justify-between gap-3 py-3 hover:text-accent" href={path + "?campaign=" + campaign.campaign_id}>
                  <span className="font-medium">{campaign.campaign_key}</span><span className="text-xs text-muted capitalize">{campaign.status}</span>
                </Link>
              </li>
            ))}
          </ul>}
        {page.p_before_id && <Link href={path} className="mr-4 text-sm text-accent underline">First page</Link>}
        {campaigns.length === 50 && last && <Link href={path + "?before=" + encodeURIComponent(last.created_at) + "&cursor=" + last.campaign_id} className="text-sm text-accent underline">Next page</Link>}
      </section>
      {config && <>
        <section className={panel}>
          <h2 className="text-lg font-semibold">{config.campaign.campaign_key} — draft content</h2>
          <p className="text-sm text-muted">{latest ? "Version " + latest.version_no + " · " + titleCase(reviewResult?.data ?? "unavailable_pending_review") : "No content version yet."} Saving appends an immutable version.</p>
          <ActionForm key={latest?.version_no ?? 0} action={appendDraftContent} className="space-y-3">
            <input type="hidden" name="campaign_id" value={config.campaign.id} />
            <input type="hidden" name="expected_version" value={latest?.version_no ?? 0} />
            <Field label="Title" name="title" defaultValue={latest?.title} required maxLength={160} />
            <Field label="Summary" name="summary" defaultValue={latest?.summary} maxLength={1000} />
            <label className="block space-y-1"><span className="text-sm font-medium">Suggested caption</span><textarea className="field-input min-h-32" name="message" defaultValue={latest?.message_snapshot} required maxLength={8000} /></label>
            <Field label="Destination path (GYMX2 only)" name="destination" placeholder="/signup" defaultValue={latestContent?.destination_path ?? ""} />
            <Field label="Social preview headline" name="og_title" maxLength={160} defaultValue={latestContent?.og_title ?? ""} />
            <Field label="Social preview description" name="og_description" maxLength={300} defaultValue={latestContent?.og_description ?? ""} />
            <SubmitButton className="btn-primary" pendingText="Saving…">Append draft version</SubmitButton>
            <FormStatus />
          </ActionForm>
        </section>
        {latest && <section className={panel}>
          <h2 className="text-lg font-semibold">Content review · version {latest.version_no}</h2>
          <p className="text-sm text-muted">Review the exact caption, destination and preview before approval. A commission-bearing share requires a distinct approval and visible disclosure. Approval does not activate the campaign.</p>
          <ActionForm key={latest.version_no + ":" + reviewResult?.data} action={reviewVersion} className="space-y-3">
            <input type="hidden" name="campaign_id" value={config.campaign.id} />
            <input type="hidden" name="version" value={latest.version_no} />
            <label className="block space-y-1"><span className="text-sm font-medium">Review decision</span><select className="field-input" name="decision" defaultValue="revoked"><option value="revoked">Withhold or revoke approval</option><option value="standard">Approve standard, non-commission sharing</option><option value="commission">Approve standard and commission-bearing sharing</option></select></label>
            <Field label="Review reason" name="reason" required maxLength={500} />
            <SubmitButton className="btn-primary" pendingText="Recording…">Record review</SubmitButton><FormStatus />
          </ActionForm>
        </section>}
        {latest && <section className={panel}>
          <h2 className="text-lg font-semibold">Campaign publication</h2>
          <p className="text-sm text-muted">Choose a version and schedule. The reviewed-version gate and master switch still apply.</p>
          <ActionForm action={saveCampaignState} className="grid gap-3 sm:grid-cols-2">
            <input type="hidden" name="campaign_id" value={config.campaign.id} />
            <label className="block space-y-1"><span className="text-sm font-medium">Version</span><select name="version" className="field-input" defaultValue={latest.version_no}>{config.versions.map(v=><option key={v.version_no} value={v.version_no}>{v.version_no}: {v.title}</option>)}</select></label>
            <label className="block space-y-1"><span className="text-sm font-medium">Status</span><select name="status" className="field-input" defaultValue="paused"><option value="draft">Draft</option><option value="active">Active</option><option value="scheduled">Scheduled</option><option value="paused">Paused</option><option value="archived">Archived</option></select></label>
            <Field label="Starts at (ISO with timezone)" name="starts_at" placeholder="2026-12-30T18:00:00-05:00" />
            <Field label="Ends at (optional ISO with timezone)" name="ends_at" placeholder="2027-01-31T23:59:00-05:00" />
            <Field label="Reason" name="reason" maxLength={500} required />
            <SubmitButton className="btn-primary" pendingText="Saving…">Save publication state</SubmitButton><FormStatus />
          </ActionForm>
        </section>}
        <section className={panel}>
          <h2 className="text-lg font-semibold">Audience permissions</h2>
          <p className="text-sm text-muted">Only explicitly included classes can access a campaign. Exclusions take priority.</p>
          {Object.entries(AUDIENCES).map(([key, label]) => (<ActionForm key={key} action={saveAudience} className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
            <input type="hidden" name="campaign_id" value={config.campaign.id} /><input type="hidden" name="audience" value={key} />
            <label className="flex flex-1 items-center justify-between gap-2 text-sm">{label}<select aria-label={label + " access"} name="effect" className="field-input w-36" defaultValue={config.audiences.find((a) => a.audience_key === key)?.effect ?? "clear"}>
              <option value="clear">Not included</option><option value="include">Include</option><option value="exclude">Exclude</option>
            </select></label>
            <SubmitButton className="btn-primary" pendingText="Saving…">Save</SubmitButton><FormStatus />
          </ActionForm>))}
        </section>
        <section className={panel}>
          <h2 className="text-lg font-semibold">Social channels</h2>
          <p className="text-sm text-muted">Configure campaign availability. Channel compatibility will be enforced by the sharing engine before release.</p>
          <div className="grid gap-3 md:grid-cols-2">{Object.entries(CHANNELS).map(([key, label]) => {
            const channel = config.channels.find((c) => c.channel_key === key);
            return <ActionForm key={key} className="space-y-2 rounded-xl border border-border p-3" action={saveChannel}>
              <h3 className="font-medium">{label}</h3>
              <input type="hidden" name="campaign_id" value={config.campaign.id} /><input type="hidden" name="channel" value={key} />
              {([
                ["enabled", "Channel enabled"], ["quick_share", "Quick Share"],
                ["copy_message_share", "Copy Message & Share"], ["native_share", "Native sharing"], ["copy_link", "Copy link"],
              ] as const).map(([field, caption]) => <label key={field} className="flex items-center gap-2 text-sm"><input type="checkbox" name={field} defaultChecked={channel?.[field] ?? false} />{caption}</label>)}
              <SubmitButton className="btn-primary" pendingText="Saving…">Save channel</SubmitButton><FormStatus />
            </ActionForm>;
          })}</div>
        </section>
      </>}
      <section className={panel}>
        <h2 className="text-lg font-semibold">Affiliate attribution assignments</h2>
        <p className="text-sm text-muted">Approved affiliates always use their own attribution. For other users, individual assignments take priority over campaign, role and global assignments. Explicit no affiliate stops inheritance. The sharing engine remains locked.</p>
        <ActionForm action={saveAssignment} className="grid gap-3 sm:grid-cols-2">
          <label className="block space-y-1"><span className="text-sm font-medium">Assignment scope</span><select className="field-input" name="scope"><option value="global">Global default</option><option value="role">Role</option><option value="campaign">Campaign</option><option value="individual">Individual user</option></select></label>
          <Field label="Scope key (blank for global)" name="target" placeholder="member, coach, nutritionist, dual or UUID" list="sharing-scope-keys" />
          <label className="block space-y-1"><span className="text-sm font-medium">Assignment decision</span><select className="field-input" name="decision" defaultValue="none"><option value="none">No affiliate</option><option value="inherit">Inherit broader setting</option><option value="affiliate">Assign an eligible affiliate</option></select></label>
          <Field label="Affiliate UUID (blank unless assigned)" name="beneficiary" list="sharing-affiliates" />
          <datalist id="sharing-affiliates">{affiliates.map(a => <option key={a.affiliate_id} value={a.affiliate_id}>{a.display_name} · {a.code}</option>)}</datalist>
          <Field label="Assignment reason" name="reason" required maxLength={500} />
          {affiliates.length === 100 && <p className="text-xs text-muted">The first 100 approved affiliates are suggested. Enter an exact affiliate UUID for others.</p>}
          <SubmitButton className="btn-primary" pendingText="Saving…">Save assignment</SubmitButton><FormStatus />
        </ActionForm>
        <h3 className="font-medium">Current assignments</h3>
        {assignments.length === 0 ? <p className="text-sm text-muted">No affiliate assignments. Non-affiliates have no beneficiary by default.</p> :
          <ul className="divide-y divide-border">{assignments.map(a => <li key={a.assignment_id} className="py-2 text-sm"><span className="font-medium capitalize">{a.scope_type} · {a.decision}</span><p className="break-all text-xs text-muted">{a.scope_key || "Default"}{a.beneficiary_id ? " · " + (affiliates.find(x => x.affiliate_id === a.beneficiary_id)?.display_name ?? a.beneficiary_id) : ""}</p></li>)}</ul>}
        {assignments.length === 100 && <p className="text-xs text-muted">Showing the 100 most recently changed scopes.</p>}
      </section>
      <section className={panel}>
        <h2 className="text-lg font-semibold">Global feature switches</h2>
        {Array.from(new Set(flags.map((f) => f.flag_group))).map((group) => <details key={group} className="rounded-xl border border-border p-3" open={group === "core"}>
          <summary className="cursor-pointer font-semibold capitalize">{titleCase(group)}</summary>
          {flags.filter((f) => f.flag_group === group).map((flag) => {
            const enabled = flag.global_override ?? flag.default_enabled;
            return <ActionForm action={saveGlobalSwitch} className="flex flex-wrap items-center gap-3 border-t border-border py-3" key={flag.flag_key + ":" + enabled}>
              <input type="hidden" name="flag" value={flag.flag_key} /><input type="hidden" name="enabled" value={String(!enabled)} />
              <div className="flex-1"><p className="font-medium capitalize">{titleCase(flag.flag_key)}</p><p className="text-xs text-muted">{flag.description}</p><p className="text-xs text-muted">{flag.scoped_override_count} scoped overrides</p></div>
              {flag.flag_key === "engine" && !enabled ? <span className="text-sm text-muted">Off — release locked</span> : <SubmitButton className="btn-primary" pendingText="Saving…">{enabled ? "Turn off" : "Turn on"}</SubmitButton>}
              <FormStatus />
            </ActionForm>;
          })}
        </details>)}
      </section>
      <section className={panel}>
        <h2 className="text-lg font-semibold">Scoped feature controls</h2>
        <p className="text-sm text-muted">Restrictions override permissions. An allowed setting cannot override a global disable. Enter a role or channel key, or a campaign or user UUID.</p>
        <ActionForm action={saveScopedSwitch} className="grid items-end gap-3 sm:grid-cols-2">
          <label className="block space-y-1"><span className="text-sm font-medium">Feature</span><select name="flag" className="field-input" required>{flags.filter((f) => f.allowed_scopes.some((scope) => scope !== "global")).map((f) => <option key={f.flag_key} value={f.flag_key}>{titleCase(f.flag_key)} ({f.allowed_scopes.filter((scope) => scope !== "global").join(", ")})</option>)}</select></label>
          <label className="block space-y-1"><span className="text-sm font-medium">Scope</span><select name="scope" className="field-input"><option value="role">Role</option><option value="channel">Channel</option><option value="campaign">Campaign</option><option value="user">Individual user</option></select></label>
          <Field label="Scope key" name="target" placeholder="coach or record UUID" required list="sharing-scope-keys" />
          <datalist id="sharing-scope-keys">{[...Object.keys(AUDIENCES), ...Object.keys(CHANNELS), ...campaigns.map((c) => c.campaign_id)].map((key) => <option key={key} value={key} />)}</datalist>
          <label className="block space-y-1"><span className="text-sm font-medium">Setting</span><select name="enabled" className="field-input"><option value="false">Restrict</option><option value="true">Allow if otherwise enabled</option></select></label>
          <SubmitButton className="btn-primary" pendingText="Saving…">Save override</SubmitButton><FormStatus />
        </ActionForm>
        <h3 className="font-medium">Recent scoped overrides</h3>
        <div className="max-h-72 overflow-auto rounded-xl border border-border p-3">
          {overrides.filter((o) => o.scope_type !== "global").length === 0 ? <p className="text-sm text-muted">No scoped overrides among the latest records.</p> :
            <ul className="divide-y divide-border">{overrides.filter((o) => o.scope_type !== "global").map((o) => <li className="py-2 text-sm" key={o.flag_key + ":" + o.scope_type + ":" + o.scope_key}><span className="font-medium">{titleCase(o.flag_key)} · {o.enabled ? "Allow" : "Restrict"}</span><p className="break-all text-xs text-muted">{o.scope_type}: {o.scope_key}</p></li>)}</ul>}
          {overrides.length === 100 && <p className="text-xs text-muted">Showing scoped entries among the 100 latest overrides.</p>}
        </div>
      </section>
    </div>
  );
}
