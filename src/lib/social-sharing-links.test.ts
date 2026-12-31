import { describe, expect, it } from "vitest";
import { compactShareToken, composeText, expandShareToken, publicDestination, shareUrl, sharingComposer } from "./social-sharing-links";
const uuid="8fa2c381-eb31-41a6-b7a7-425e1d6b6aa3";
const compact=compactShareToken(uuid);
const link="https://gymx2.com/s/"+compact;
const caption="I'm excited about GYMX2! #GYMX2 & more";
const disclosure="I may earn a commission if you sign up or make a qualifying purchase through my link.";
const input={link,caption,disclosure,method:"copy_message_share" as const};
describe("social sharing link and composer helpers",()=>{
  it("keeps the required disclosure prominent and does not alter the caption or link",()=>expect(composeText(caption,disclosure,link)).toBe([disclosure,caption,link].join("\n\n")));
  it("copies an unassigned non-affiliate share without any earning disclaimer",()=>expect(composeText(caption,"",link)).toBe(caption+"\n\n"+link));
  it("keeps the specifically approved assigned-affiliate wording intact",()=> {
    const assigned="A GYMX2 affiliate may earn a commission if you sign up or make a qualifying purchase through this link.";
    expect(composeText(caption,assigned,link)).toBe([assigned,caption,link].join("\n\n"));
  });
  it("shortens the URL without losing any receipt bits or invalidating older posts",()=>{
    expect(compact).toHaveLength(22);
    expect(expandShareToken(compact)).toBe(uuid);
    expect(expandShareToken(uuid.toUpperCase())).toBe(uuid);
    expect(shareUrl("https://gymx2.com",uuid)).toBe(link);
    expect(shareUrl("https://gymx2.com",compact)).toBe(link);
    expect(shareUrl("https://gymx2.com","8fa2c381-eb31-41a6-b7a7-425e1d6b6aa4")).not.toBe(link);
  });
  it.each(["bogus","../../signup","aaaaaaaaaaaaaaaaaaaaa!","aaaaaaaaaaaaaaaaaaaaab","a".repeat(23)])("rejects malformed or noncanonical tokens: %s",token=>expect(expandShareToken(token)).toBeNull());
  it("uses only a configured site origin and refuses insecure origins",()=>{
    expect(shareUrl("https://gymx2.com/foo",link.split("/").at(-1)!)).toBe(link);
    expect(()=>shareUrl("http://example.com",link)).toThrow();
  });
  it.each(["//other.com","/foo/../r/code","/r/code","/dashboard","/%2e%2e/r/code","/signup?to=//evil.test",null])("refuses unsafe destination %s",p=>expect(publicDestination(p)).toBeNull());
  it.each(["/","/signup","/armory"])("accepts public destination %s",p=>expect(publicDestination(p)).toBe(p));
  it("prefills WhatsApp with full prepared text",()=>{
    const c=sharingComposer({...input,channel:"whatsapp"});
    expect(new URL(c.href!).searchParams.get("text")).toBe(composeText(caption,disclosure,link));
  });
  it("prefills Telegram without duplicating the URL",()=>{
    const c=sharingComposer({...input,channel:"telegram"});
    const url=new URL(c.href!);
    expect(url.searchParams.get("text")).toBe(disclosure+"\n\n"+caption);
    expect(url.searchParams.get("url")).toBe(link);
  });
  it("does not pretend to prefill a Facebook caption",()=>{
    const c=sharingComposer({...input,channel:"facebook"});
    expect(c).toEqual({href:"https://www.facebook.com/",manual:true});
    const d=sharingComposer({...input,channel:"facebook",facebookAppId:"123456"});
    expect(new URL(d.href!).searchParams.get("href")).toBe(link);
    expect(d.manual).toBe(true);
    expect(sharingComposer({...input,method:"quick_share",channel:"facebook",facebookAppId:"invalid"}).manual).toBe(true);
  });
  it("Quick Share sends the link alone",()=>{
    const c=sharingComposer({...input,disclosure:"",method:"quick_share",channel:"whatsapp"});
    expect(new URL(c.href!).searchParams.get("text")).toBe(link);
  });
  it("long captions keep all text available for manual sharing",()=>{
    const c=sharingComposer({...input,channel:"whatsapp",caption:"A".repeat(4000)});
    expect(c.manual).toBe(true);
    expect(c.href).toBe("https://web.whatsapp.com/");
  });
  it("manual-only channels do not promise a composer",()=>{
    expect(sharingComposer({...input,channel:"instagram"}).manual).toBe(true);
    expect(sharingComposer({...input,channel:"tiktok"}).manual).toBe(true);
  });
});
