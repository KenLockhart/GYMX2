"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import type { ActionState } from "@/lib/types";
import { AUDIENCES, CHANNELS, isUuid } from "./configuration";

const PATH = "/admin/social-sharing";
const text = (data: FormData, key: string) => {
  const value = data.get(key);
  return typeof value === "string" ? value.trim() : "";
};

async function mutate(name: string, params: Record<string, unknown>): Promise<ActionState> {
  const db = await createClient();
  const { error } = await db.rpc(name, params);
  if (error) {
    console.error("Social sharing configuration failed", name, error.code);
    return { error: "Could not save the configuration. Check the fields and reload before retrying." };
  }
  revalidatePath(PATH);
  return { message: "Configuration saved. Sharing remains unavailable until release approval." };
}

export async function createDraft(_: ActionState, data: FormData): Promise<ActionState> {
  await requireAdmin();
  const key = text(data, "key");
  if (!/^[a-z0-9][a-z0-9_-]{1,62}$/.test(key)) return { error: "Enter a unique campaign key (2–63 lowercase letters, digits, dashes or underscores)." };
  return mutate("admin_sharing_create_campaign", { p_campaign_key: key });
}

export async function appendDraftContent(_: ActionState, data: FormData): Promise<ActionState> {
  await requireAdmin();
  const id = text(data, "campaign_id");
  const version = text(data, "expected_version");
  const title = text(data, "title");
  const message = text(data, "message");
  const summary = text(data, "summary");
  const destination = text(data, "destination");
  const ogTitle = text(data, "og_title");
  const ogDescription = text(data, "og_description");
  if (!isUuid(id) || !/^\d{1,9}$/.test(version) || !title || title.length > 160 ||
      !message || message.length > 8000 || summary.length > 1000 ||
      ogTitle.length > 160 || ogDescription.length > 300) {
    return { error: "Check the campaign title, message, preview fields and version." };
  }
  // Preserve fields not edited by this draft form, including channel-specific captions.
  // The expected-version argument still detects concurrent updates at the RPC boundary.
  const previous: Record<string, unknown> = {};
  if (Number(version) > 0) {
    const db = await createClient();
    const { data: prior, error } = await db.rpc("admin_sharing_get_campaign_content", {
      p_campaign_id: id, p_version_no: Number(version),
    });
    if (error || !prior) return { error: "Could not read the previous version. Nothing was saved." };
    if (prior.content) {
      for (const key of ["headline", "call_to_action", "hashtags"]) {
        if (Object.hasOwn(prior.content, key)) previous[key] = prior.content[key];
      }
    }
    if (Array.isArray(prior.captions)) previous.captions = prior.captions;
  }
  return mutate("admin_sharing_append_campaign_content_version", {
    p_campaign_id: id, p_expected_version: Number(version), p_title: title,
    p_summary: summary, p_message_text: message, p_template_id: null, p_template_version_no: null,
    p_content: { ...previous, destination_path: destination || null, og_title: ogTitle, og_description: ogDescription },
  });
}

export async function saveAudience(_: ActionState, data: FormData): Promise<ActionState> {
  await requireAdmin();
  const id = text(data, "campaign_id");
  const audience = text(data, "audience");
  const effect = text(data, "effect");
  if (!isUuid(id) || !Object.hasOwn(AUDIENCES, audience) || !["include", "exclude", "clear"].includes(effect)) {
    return { error: "Select a valid campaign and audience." };
  }
  return mutate("admin_sharing_set_campaign_audience", {
    p_campaign_id: id, p_audience_key: audience, p_effect: effect,
  });
}

export async function saveChannel(_: ActionState, data: FormData): Promise<ActionState> {
  await requireAdmin();
  const id = text(data, "campaign_id");
  const channel = text(data, "channel");
  if (!isUuid(id) || !Object.hasOwn(CHANNELS, channel)) return { error: "Select a valid campaign and channel." };
  return mutate("admin_sharing_set_campaign_channel", {
    p_campaign_id: id, p_channel_key: channel, p_enabled: data.has("enabled"),
    p_quick_share: data.has("quick_share"), p_copy_message_share: data.has("copy_message_share"),
    p_native_share: data.has("native_share"), p_copy_link: data.has("copy_link"),
  });
}

export async function saveGlobalSwitch(_: ActionState, data: FormData): Promise<ActionState> {
  await requireAdmin();
  const key = text(data, "flag");
  const state = text(data, "enabled");
  if (!/^[a-z][a-z0-9_]{1,63}$/.test(key) || !["true", "false"].includes(state)) {
    return { error: "Select a valid feature and state." };
  }
  // This is a pre-release administration slice. Do not expose master activation
  // until the database disclosure gate and share/attribution flows are verified.
  if (key === "engine" && state === "true") return { error: "Master activation is locked pending release verification." };
  return mutate("admin_sharing_set_feature_override", {
    p_flag_key: key, p_scope_type: "global", p_scope_key: "", p_enabled: state === "true",
  });
}

export async function saveScopedSwitch(_: ActionState, data: FormData): Promise<ActionState> {
  await requireAdmin();
  const key = text(data, "flag");
  const scope = text(data, "scope");
  const target = text(data, "target");
  const state = text(data, "enabled");
  if (!/^[a-z][a-z0-9_]{1,63}$/.test(key) || !["true", "false"].includes(state) ||
      (scope === "role" ? !Object.hasOwn(AUDIENCES, target) :
        scope === "channel" ? !Object.hasOwn(CHANNELS, target) :
        scope === "campaign" || scope === "user" ? !isUuid(target) : true)) {
    return { error: "Enter a supported scope and its matching role, channel or record ID." };
  }
  // A scoped enable cannot override the global master gate in the database.
  return mutate("admin_sharing_set_feature_override", {
    p_flag_key: key, p_scope_type: scope, p_scope_key: target, p_enabled: state === "true",
  });
}

export async function reviewVersion(_: ActionState, data: FormData): Promise<ActionState> {
  await requireAdmin();
  const id = text(data, "campaign_id");
  const version = text(data, "version");
  const decision = text(data, "decision");
  const reason = text(data, "reason");
  if (!isUuid(id) || !/^[1-9]\d{0,8}$/.test(version) ||
      !["standard", "commission", "revoked"].includes(decision) || !reason || reason.length > 500) {
    return { error: "Select the content version, review decision and reason." };
  }
  return mutate("admin_sharing_review_version", {
    p_campaign_id: id, p_version_no: Number(version), p_decision: decision, p_reason: reason,
  });
}

export async function saveAssignment(_: ActionState, data: FormData): Promise<ActionState> {
  await requireAdmin();
  const scope = text(data, "scope");
  const target = text(data, "target").toLowerCase();
  const decision = text(data, "decision");
  const beneficiary = text(data, "beneficiary").toLowerCase();
  const reason = text(data, "reason");
  if (!(scope === "global" ? target === "" : scope === "role" ?
    ["member", "coach", "nutritionist", "dual"].includes(target) :
    ["campaign", "individual"].includes(scope) && isUuid(target)) ||
    !["inherit", "none", "affiliate"].includes(decision) ||
    (decision === "affiliate" ? !isUuid(beneficiary) : beneficiary !== "") ||
    !reason || reason.length > 500) {
    return { error: "Check the assignment scope, decision, beneficiary and reason." };
  }
  return mutate("admin_sharing_set_assignment", {
    p_scope_type: scope, p_scope_key: target, p_decision: decision,
    p_beneficiary_id: beneficiary || null, p_reason: reason,
  });
}

export async function saveCampaignState(_: ActionState, data: FormData): Promise<ActionState> {
  await requireAdmin();
  const id = text(data, "campaign_id"), status = text(data, "status"), version = text(data, "version");
  const starts = text(data, "starts_at"), ends = text(data, "ends_at"), reason = text(data, "reason");
  if (!isUuid(id) || !["draft","active","scheduled","paused","archived"].includes(status) || !/^[1-9]\d{0,8}$/.test(version) ||
    !reason || reason.length>500 || [starts,ends].some(v=>v && (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(Z|[+-]\d{2}:\d{2})$/.test(v)||!Number.isFinite(Date.parse(v)))) ||
    (status==="scheduled"&&!starts) || (starts&&ends&&Date.parse(starts)>=Date.parse(ends))) return {error:"Check the status, version and ISO timestamps with timezone."};
  return mutate("admin_sharing_set_campaign_state",{p_campaign_id:id,p_published_version_no:Number(version),
    p_status:status,p_starts_at:starts||null,p_ends_at:ends||null,p_reason:reason});
}
