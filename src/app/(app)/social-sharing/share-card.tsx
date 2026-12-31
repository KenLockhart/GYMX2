"use client";

import { useState, useTransition } from "react";
import Image from "next/image";
import { generateShareLink, setSharingFavorite, type IssuedShare } from "./actions";
import { composeText, sharingChannels, sharingComposer, sharingMethods, sharingPreview, type SharingChannel, type SharingMethod } from "@/lib/social-sharing-links";

export type Campaign = { campaign_id: string; campaign_version_id: string; title: string; summary: string; message_snapshot: string };
export type Choice = { channel_key: SharingChannel; method_key: SharingMethod };
export type Caption = { channel_key: SharingChannel | null; variant_no: number; text: string };
export function ShareCard({ campaign, choices, captions, facebookAppId, favoriteChannels, initialFavorites }: { campaign: Campaign; choices: Choice[]; captions: Caption[]; facebookAppId?: string; favoriteChannels: boolean; initialFavorites: SharingChannel[] }) {
  const [favorites,setFavorites]=useState(initialFavorites);
  const firstChoice=choices.find(c=>initialFavorites.includes(c.channel_key))??choices[0];
  const [channel, setChannel] = useState<SharingChannel>(firstChoice?.channel_key ?? "copy_link");
  const [method, setMethod] = useState<SharingMethod>(firstChoice?.method_key ?? "copy_link");
  const [variant, setVariant] = useState(1);
  const [result, setResult] = useState<IssuedShare>();
  const [feedback, setFeedback] = useState("");
  const [pending, startTransition] = useTransition();
  const [accepted, setAccepted] = useState(false);
  const channels = Array.from(new Set(choices.map(c => c.channel_key))).sort((a,b)=>Number(favorites.includes(b))-Number(favorites.includes(a)));
  const methods = choices.filter(c => c.channel_key === channel);
  const variants = Array.from(new Set([1, ...captions.filter(c => c.channel_key === channel || c.channel_key === null).map(c => c.variant_no)])).sort((a,b)=>a-b);
  const preview = captions.find(c=>c.channel_key===channel&&c.variant_no===variant)?.text ??
    captions.find(c=>c.channel_key===null&&c.variant_no===variant)?.text ?? campaign.message_snapshot;
  const composer = result ? sharingComposer({ channel, method, ...result, facebookAppId }) : null;
  const message = result ? (method === "quick_share" || method === "copy_link" ? result.link :
    composeText(result.caption, result.disclosure, result.link)) : "";
  function clear() { setResult(undefined); setAccepted(false); setFeedback(""); }
  function generate() {
    clear();
    startTransition(async () => {
      const response = await generateShareLink({ campaignId: campaign.campaign_id, versionId: campaign.campaign_version_id,
        channel, method, variantNo: variant });
      if (response.error || !response.share) setFeedback(response.error ?? "Sharing is unavailable.");
      else setResult(response.share);
    });
  }
  function toggleFavorite() {
    startTransition(async ()=>{
      const favorite=!favorites.includes(channel);
      const response=await setSharingFavorite({campaignId:campaign.campaign_id,channel,favorite});
      if(response.error) setFeedback(response.error);
      else setFavorites(old=>favorite?[...old,channel]:old.filter(c=>c!==channel));
    });
  }
  async function copy() {
    try { await navigator.clipboard.writeText(message); setFeedback(channel === "facebook" ? "Copied. Paste into your Facebook post and let the link preview load before publishing." : "Copied. Paste into your post before publishing."); }
    catch { setFeedback("Clipboard was unavailable. Select and copy the text manually."); }
  }
  async function nativeShare() {
    if (!result || typeof navigator.share !== "function") { setFeedback("Device sharing is unavailable. Copy the message instead."); return; }
    try { await navigator.share({ text: message }); setFeedback("Share sheet closed. GYMX2 cannot verify whether a post was published."); }
    catch { setFeedback("Sharing was canceled or unavailable. You can copy the message instead."); }
  }
  return <article id={"campaign-"+campaign.campaign_id} className="scroll-mt-36 rounded-2xl border border-border bg-surface p-5 space-y-4">
    <h2 className="text-xl font-bold">{campaign.title}</h2>
    {campaign.summary && <p className="text-sm text-muted">{campaign.summary}</p>}
    <p className="whitespace-pre-wrap rounded-xl bg-surface-raised p-4">{preview.replaceAll("{{campaign_title}}",campaign.title)}</p>
    {choices.length === 0 ? <p className="text-muted text-sm">No sharing methods are currently available.</p> : <>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1"><span className="block text-sm font-medium">Social channel</span><select className="field-input" value={channel} disabled={pending} onChange={e=>{const c=e.target.value as SharingChannel;setChannel(c);setMethod(choices.find(x=>x.channel_key===c)!.method_key);setVariant(1);clear();}}>{channels.map(c=><option key={c} value={c}>{sharingChannels[c]}</option>)}</select></label>
        <label className="space-y-1"><span className="block text-sm font-medium">Sharing method</span><select className="field-input" value={method} disabled={pending} onChange={e=>{setMethod(e.target.value as SharingMethod);clear();}}>{methods.map(c=><option key={c.method_key} value={c.method_key}>{sharingMethods[c.method_key]}</option>)}</select></label>
      </div>
      {favoriteChannels && <button type="button" className="text-accent text-sm underline" disabled={pending} aria-pressed={favorites.includes(channel)} onClick={toggleFavorite}>{favorites.includes(channel)?"Remove favorite":"Save as favorite"}</button>}
      {variants.length>1 && <label className="space-y-1"><span className="block text-sm font-medium">Caption variation</span><select className="field-input" value={variant} disabled={pending} onChange={e=>{setVariant(Number(e.target.value));clear();}}>{variants.map(v=><option key={v} value={v}>Caption {v}</option>)}</select></label>}
      <button type="button" className="btn-primary" disabled={pending} onClick={generate}>{pending ? "Preparing…" : "Prepare share"}</button>
      {result && <div className="space-y-3 border-t border-border pt-4">
        {result.disclosure && <div className="rounded-xl border border-accent p-3">
          <p className="font-semibold">Required commission disclosure</p><p>{result.disclosure}</p>
          <label className="flex gap-2 items-start mt-2 text-sm"><input type="checkbox" checked={accepted} onChange={e=>setAccepted(e.target.checked)} />I will keep this disclosure visible with the link in my post.</label>
        </div>}
        <label className="block space-y-1"><span className="text-sm font-medium">Ready to share</span><textarea readOnly rows={6} className="field-input w-full" value={message}/></label>
        <figure className="overflow-hidden rounded-xl border border-border bg-surface-raised">
          <Image src={sharingPreview.path} width={sharingPreview.width} height={sharingPreview.height}
            alt={sharingPreview.alt} className="w-full h-auto" />
          <figcaption className="px-4 py-3 text-sm text-muted">Link preview artwork · The social platform controls the final appearance.</figcaption>
        </figure>
        {(!result.disclosure || accepted) && <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-primary" onClick={copy}>Copy {method === "quick_share" || method === "copy_link" ? "link" : "message & link"}</button>
          {method === "native_share" || channel === "native" ? <button type="button" className="btn-primary" onClick={nativeShare}>Open share sheet</button> :
            method !== "copy_link" && composer?.href && <a href={composer.href} className="btn-primary" target="_blank" rel="noopener noreferrer">Open {sharingChannels[channel]}</a>}
        </div>}
        {composer?.manual && method !== "copy_link" && <p className="text-sm text-muted">Copy the prepared text and paste it into your own post after opening the channel. GYMX2 will not publish on your behalf.</p>}
      </div>}
    </>}
    {feedback && <p aria-live="polite" className="text-sm">{feedback}</p>}
  </article>;
}
