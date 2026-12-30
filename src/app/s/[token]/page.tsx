import type { Metadata } from "next";
import Link from "next/link";
import { readPublicShare } from "@/lib/social-sharing-public";
import { getSiteUrl } from "@/lib/supabase/env";

type Props={params:Promise<{token:string}>};
export async function generateMetadata({params}:Props):Promise<Metadata>{
  const share=await readPublicShare((await params).token);
  if (!share) return {title:"Discover GYMX2",robots:{index:false,follow:false}};
  const description=[share.disclosure,share.description].filter(Boolean).join(" ");
  return {title:share.title,description,robots:{index:false,follow:false},openGraph:{title:share.title,description,siteName:"GYMX2",images:[new URL("/icon-512.png",getSiteUrl()).href]}};
}
export default async function PublicSharePage({params}:Props){
  const {token}=await params;
  const share=await readPublicShare(token);
  return <main className="mx-auto flex max-w-xl flex-1 flex-col justify-center gap-4 p-6 text-center">
    <p className="text-accent font-semibold tracking-wider">GYMX2</p>
    <h1 className="text-4xl font-bold">{share?.title ?? "Discover GYMX2"}</h1>
    <p>{share?.description ?? "This sharing link is no longer available."}</p>
    {share?.disclosure && <p className="text-sm border border-border rounded-lg p-3">{share.disclosure}</p>}
    {share ? <form method="post" action={"/s/"+token+"/continue"}><button className="btn-primary" type="submit">Explore GYMX2</button></form> : <Link className="btn-primary" href="/">Visit GYMX2</Link>}
  </main>;
}
