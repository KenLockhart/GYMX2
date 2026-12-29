"use server";

import { requireAccount } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { getSiteUrl } from "@/lib/supabase/env";
import { shareUrl, sharingChannels, sharingMethods } from "@/lib/social-sharing-links";
import { idSchema } from "@/lib/validation";

export type IssuedShare = { link: string; caption: string; disclosure: string };
export async function generateShareLink(input: { campaignId: string; versionId: string; channel: string; method: string; variantNo: number }): Promise<{ share?: IssuedShare; error?: string }> {
  await requireAccount();
  if (!idSchema.safeParse(input.campaignId).success || !idSchema.safeParse(input.versionId).success ||
      !Object.hasOwn(sharingChannels, input.channel) || !Object.hasOwn(sharingMethods, input.method) ||
      !Number.isInteger(input.variantNo) || input.variantNo < 1 || input.variantNo > 10) return { error: "Invalid sharing choice." };
  const db = await createClient();
  const { data, error } = await db.rpc("issue_my_share_link", {
    p_campaign_id: input.campaignId, p_expected_version_id: input.versionId,
    p_channel_key: input.channel, p_method_key: input.method, p_variant_no: input.variantNo,
  });
  if (error || !data || !idSchema.safeParse(data.token).success ||
      typeof data.caption !== "string" || typeof data.disclosure !== "string") {
    return { error: "This sharing method is unavailable. Refresh the campaign or choose Copy Message & Share if available." };
  }
  try { return { share: { link: shareUrl(getSiteUrl(), data.token), caption: data.caption, disclosure: data.disclosure } }; }
  catch { return { error: "The sharing destination is not configured." }; }
}

export async function setSharingFavorite(input:{campaignId:string;channel:string;favorite:boolean}):Promise<{error?:string}> {
  await requireAccount();
  if (!idSchema.safeParse(input.campaignId).success || !Object.hasOwn(sharingChannels,input.channel) || typeof input.favorite!=="boolean") return {error:"Invalid favorite channel."};
  const db=await createClient();
  const {error}=await db.rpc("set_my_sharing_favorite",{p_campaign_id:input.campaignId,p_channel_key:input.channel,p_favorite:input.favorite});
  return error ? {error:"Favorite channel could not be saved."} : {};
}
