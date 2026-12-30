import type { Metadata } from "next";
import { requireAccount } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { sharingChannels, sharingMethods, type SharingChannel, type SharingMethod } from "@/lib/social-sharing-links";
import { ShareCard, type Campaign, type Choice, type Caption } from "./share-card";

export const metadata: Metadata = { title: "Spread the excitement" };
export default async function SocialSharingPage() {
  await requireAccount();
  const db = await createClient();
  const { data, error } = await db.rpc("list_my_share_campaigns", { p_limit: 25 });
  if (error) return <p role="alert">Social sharing is currently unavailable.</p>;
  const campaigns = (data ?? []) as Campaign[];
  const rows = await Promise.all(campaigns.map(async (campaign) => {
    const [channels, content, experience] = await Promise.all([
      db.rpc("list_my_share_campaign_channels", { p_campaign_id: campaign.campaign_id }),
      db.rpc("get_my_share_campaign_content", { p_campaign_id: campaign.campaign_id }),
      db.rpc("my_sharing_experience", { p_campaign_id: campaign.campaign_id }),
    ]);
    return channels.error || content.error || !content.data ? null : { campaign, choices: experience.error || experience.data?.can_issue!==true ? [] : ((channels.data ?? []) as Choice[]).filter(c => experience.data?.requires_disclosure!==true || c.method_key==="copy_message_share" || c.method_key==="native_share"), captions: (content.data.captions ?? []) as Caption[], favoriteChannels: !experience.error && experience.data?.favorite_channels===true, initialFavorites: (!experience.error && Array.isArray(experience.data?.favorites)?experience.data.favorites:[]) as SharingChannel[] };
  }));
  const history=await db.rpc("list_my_sharing_history");
  const receipts=(!history.error && Array.isArray(history.data)?history.data:[]) as {campaign_id:string;title:string;channel_key:SharingChannel;method_key:SharingMethod;issued_at:string;can_share_again:boolean}[];
  return <section className="space-y-5 max-w-4xl mx-auto">
    <header><h1 className="text-3xl font-bold">Spread the excitement</h1><p className="text-muted">Choose a GYMX2 campaign and your favorite social channel.</p></header>
    {campaigns.length===0 && <p className="text-muted">No campaigns are available for your account right now.</p>}
    {rows.map((row,i)=>row?<ShareCard key={row.campaign.campaign_id} {...row} facebookAppId={process.env.NEXT_PUBLIC_FACEBOOK_APP_ID}/>:<p key={i} role="alert">A campaign could not be loaded.</p>)}
    {receipts.length>0 && <section className="rounded-2xl border border-border bg-surface p-5 space-y-3"><h2 className="text-lg font-bold">Sharing history</h2><p className="text-muted text-sm">Prepared shares only. These records do not establish that a post was published.</p><ul className="divide-y divide-border">{receipts.map((r,i)=><li key={r.issued_at+":"+i} className="py-3 flex flex-wrap gap-2 justify-between"><div><p className="font-medium">{r.title}</p><p className="text-muted text-xs">{sharingChannels[r.channel_key]} · {sharingMethods[r.method_key]} · {new Date(r.issued_at).toLocaleDateString("en-US",{timeZone:"UTC"})} UTC</p></div>{r.can_share_again && campaigns.some(c=>c.campaign_id===r.campaign_id) && <a href={"#campaign-"+r.campaign_id} className="text-accent underline text-sm">Share again</a>}</li>)}</ul></section>}
  </section>;
}
