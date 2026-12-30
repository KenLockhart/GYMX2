import { beforeEach, describe, expect, it, vi } from "vitest";
const { requireAdmin, rpc, revalidatePath } = vi.hoisted(() => ({
  requireAdmin: vi.fn(), rpc: vi.fn(), revalidatePath: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ requireAdmin }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc }) }));
vi.mock("next/cache", () => ({ revalidatePath }));
import { appendDraftContent, createDraft, saveAudience, saveChannel, saveGlobalSwitch, saveScopedSwitch } from "./actions";
const campaign = "82734c81-c0f2-4ea4-9a03-cbde9099b9ae";

function form(values: Record<string, string>) {
  const data = new FormData();
  for (const [k, v] of Object.entries(values)) data.set(k, v);
  return data;
}

beforeEach(() => {
  vi.resetAllMocks();
  requireAdmin.mockResolvedValue(undefined);
  rpc.mockResolvedValue({ data: null, error: null });
});

describe("inactive social sharing Admin configuration", () => {
  it("checks Admin access on every mutation before calling the database", async () => {
    requireAdmin.mockRejectedValue(new Error("Unauthorized"));
    for (const fn of [createDraft, appendDraftContent, saveAudience, saveChannel, saveGlobalSwitch, saveScopedSwitch]) {
      await expect(fn({}, form({}))).rejects.toThrow("Unauthorized");
    }
    expect(rpc).not.toHaveBeenCalled();
  });

  it("creates a draft only", async () => {
    expect(await createDraft({}, form({ key: "welcome-coaches" }))).toHaveProperty("message");
    expect(rpc).toHaveBeenCalledWith("admin_sharing_create_campaign", { p_campaign_key: "welcome-coaches" });
    expect(revalidatePath).toHaveBeenCalledWith("/admin/social-sharing");
  });

  it("rejects invalid input without database access", async () => {
    expect(await createDraft({}, form({ key: "not valid!" }))).toHaveProperty("error");
    expect(await saveAudience({}, form({ campaign_id: campaign, audience: "admin", effect: "include" }))).toHaveProperty("error");
    expect(await saveChannel({}, form({ campaign_id: campaign, channel: "other" }))).toHaveProperty("error");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("uses role and channel configuration RPCs without service role access", async () => {
    await saveAudience({}, form({ campaign_id: campaign, audience: "coach", effect: "include" }));
    expect(rpc).toHaveBeenCalledWith("admin_sharing_set_campaign_audience", { p_campaign_id: campaign, p_audience_key: "coach", p_effect: "include" });
    await saveChannel({}, form({ campaign_id: campaign, channel: "facebook", enabled: "on", quick_share: "on", copy_message_share: "on" }));
    expect(rpc).toHaveBeenCalledWith("admin_sharing_set_campaign_channel", {
      p_campaign_id: campaign, p_channel_key: "facebook", p_enabled: true, p_quick_share: true,
      p_copy_message_share: true, p_native_share: false, p_copy_link: false,
    });
  });

  it("allows Admin to enable the verified core and keeps unfinished features off", async () => {
    expect(await saveGlobalSwitch({}, form({ flag: "platform_specific_media", enabled: "true" }))).toHaveProperty("error");
    expect(rpc).not.toHaveBeenCalled();
    await saveGlobalSwitch({}, form({ flag: "engine", enabled: "true" }));
    expect(rpc).toHaveBeenCalledWith("admin_sharing_set_feature_override", { p_flag_key: "engine", p_scope_type: "global", p_scope_key: "", p_enabled: true });
    await saveGlobalSwitch({}, form({ flag: "engine", enabled: "false" }));
    expect(rpc).toHaveBeenCalledWith("admin_sharing_set_feature_override", { p_flag_key: "engine", p_scope_type: "global", p_scope_key: "", p_enabled: false });
  });

  it("saves overrides with scoped keys and rejects malformed targets", async () => {
    await saveScopedSwitch({}, form({ flag: "channel_enabled", scope: "channel", target: "facebook", enabled: "false" }));
    expect(rpc).toHaveBeenCalledWith("admin_sharing_set_feature_override", { p_flag_key: "channel_enabled", p_scope_type: "channel", p_scope_key: "facebook", p_enabled: false });
    rpc.mockClear();
    expect(await saveScopedSwitch({}, form({ flag: "engine", scope: "user", target: "non-id", enabled: "true" }))).toHaveProperty("error");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("new versions use the database's immutable append and preserve prior captions", async () => {
    rpc.mockResolvedValueOnce({ data: { content: { headline: "Existing headline", hashtags: ["GYMX2"] }, captions: [{ channel_key: "facebook", variant_no: 1, text: "Prior caption" }] }, error: null });
    await appendDraftContent({}, form({ campaign_id: campaign, expected_version: "2", title: "Title", message: "New message", destination: "/signup" }));
    expect(rpc).toHaveBeenLastCalledWith("admin_sharing_append_campaign_content_version", expect.objectContaining({
      p_expected_version: 2,
      p_content: expect.objectContaining({ headline: "Existing headline", hashtags: ["GYMX2"], captions: [{ channel_key: "facebook", variant_no: 1, text: "Prior caption" }], destination_path: "/signup" }),
    }));
  });

  it("does not append if prior content cannot be retrieved", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: "P0002" } });
    expect(await appendDraftContent({}, form({ campaign_id: campaign, expected_version: "1", title: "Title", message: "New message" }))).toHaveProperty("error");
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("does not report a successful save on RPC failure", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    rpc.mockResolvedValue({ data: null, error: { code: "42501" } });
    expect(await createDraft({}, form({ key: "welcome-coaches" }))).toHaveProperty("error");
    expect(revalidatePath).not.toHaveBeenCalled();
    error.mockRestore();
  });
});
