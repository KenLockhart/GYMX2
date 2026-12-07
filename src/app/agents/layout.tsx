import Link from "next/link";
import { BrandLink } from "@/components/brand-link";
import { T } from "@/i18n/t";

// Public pages for people setting up an AI agent with GYMX2. They hold no account data.
export default function AgentDocsLayout({ children }: LayoutProps<"/agents">) {
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col px-4 sm:px-6">
      <header className="flex items-center justify-between py-5">
        <BrandLink />
        <nav className="flex items-center gap-4 text-sm">
          <Link href="/agents/kit" className="text-link"><T>Agent kit</T></Link>
          <Link href="/agents/setup" className="text-link"><T>Every agent</T></Link>
          <Link href="/ai-agents" className="text-link"><T>AI Agents</T></Link>
        </nav>
      </header>
      <main className="flex-1 space-y-8 py-8 sm:py-12">{children}</main>
    </div>
  );
}
