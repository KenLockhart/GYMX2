"use client";

import Link from "next/link";
import { useState } from "react";
import { T } from "@/i18n/t";

export type WorkspaceContentKind = "program" | "recipe" | "template" | "ebook";
export type WorkspaceContentItem = {
  id: string;
  kind: WorkspaceContentKind;
  title: string;
  subtitle?: string;
  status: string;
  privateDraft?: boolean;
  enrollments?: number | null;
  price?: string | null;
  href: string;
  action: string;
  updatedAt: string;
};

const TABS: { id: WorkspaceContentKind; label: string }[] = [
  { id: "program", label: "Programs" },
  { id: "recipe", label: "Recipes" },
  { id: "template", label: "Templates" },
  { id: "ebook", label: "Ebooks" },
];

export function WorkspaceContentTabs({
  items,
  locale,
  title = "Your content",
  intro = "Manage your own programs and private nutrition drafts.",
  createEnabled = true,
  createKinds = TABS.map((tab) => tab.id),
  draftOnly = false,
}: {
  items: WorkspaceContentItem[];
  locale: string;
  title?: string;
  intro?: string;
  createEnabled?: boolean;
  createKinds?: WorkspaceContentKind[];
  draftOnly?: boolean;
}) {
  const [active, setActive] = useState<WorkspaceContentKind>("program");
  const shown = items.filter((item) =>
    item.kind === active && (!draftOnly || (item.privateDraft !== false && item.status !== "Published")),
  );
  const tabLabel = TABS.find((tab) => tab.id === active)?.label ?? "Programs";
  const allHref = active === "program" ? "/programs"
    : active === "ebook" ? "/armory"
      : active === "template" ? "/nutrition-meal-plans"
        : "/nutrition-studio?tab=recipes";

  return (
    <section className="space-y-4" aria-labelledby="workspace-content-title">
      <div>
        <h2 id="workspace-content-title" className="text-2xl font-semibold"><T>{title}</T></h2>
        <p className="mt-1 text-sm text-muted"><T>{intro}</T></p>
      </div>
      <div role="tablist" aria-label="Your content types" className="flex gap-2 overflow-x-auto pb-1">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            id={`workspace-tab-${tab.id}`}
            type="button"
            role="tab"
            aria-selected={active === tab.id}
            aria-controls="workspace-content-panel"
            onClick={() => setActive(tab.id)}
            className={`min-h-11 shrink-0 rounded-full border px-4 py-2 text-sm font-semibold ${active === tab.id ? "border-accent bg-accent text-accent-foreground" : "border-border bg-surface hover:border-accent"}`}
          >
            <T>{tab.label}</T>
          </button>
        ))}
      </div>
      <div id="workspace-content-panel" role="tabpanel" aria-labelledby={`workspace-tab-${active}`} className="overflow-hidden rounded-2xl border border-border bg-surface">
        {shown.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[48rem] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-border text-xs font-bold uppercase tracking-wide text-muted">
                  <th scope="col" className="px-4 py-3"><T>Name</T></th>
                  <th scope="col" className="px-4 py-3"><T>Status</T></th>
                  <th scope="col" className="px-4 py-3"><T>Enrolled</T></th>
                  <th scope="col" className="px-4 py-3"><T>Price</T></th>
                  <th scope="col" className="px-4 py-3 text-right"><T>Action</T></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
              {shown.map((item) => (
                <tr key={item.id}>
                  <td className="min-w-[16rem] px-4 py-3 align-top">
                    <Link href={item.href} className="break-words font-semibold text-link">{item.title}</Link>
                    <span className="mt-1 block text-xs text-muted"><T>{item.subtitle ?? ""}</T></span>
                  </td>
                  <td className="px-4 py-3 align-top"><span className="inline-flex min-h-7 items-center rounded-full border border-border px-2.5 text-xs"><T>{item.status}</T></span></td>
                  <td className="px-4 py-3 align-top tabular-nums">{item.enrollments ?? "—"}</td>
                  <td className="px-4 py-3 align-top tabular-nums">{item.price ?? "—"}</td>
                  <td className="px-4 py-3 text-right align-top">
                    <Link className="inline-flex min-h-11 items-center justify-end font-semibold text-link" href={item.href}><T>{item.action}</T><span aria-hidden className="ml-1">→</span></Link>
                  </td>
                </tr>
              ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="p-5 text-sm text-muted">
            <p><T>No {tabLabel.toLocaleLowerCase()} yet.</T></p>
            {createEnabled && createKinds.includes(active) && <Link href={active === "program" ? "/programs/new" : active === "ebook" ? "/armory/new" : active === "template" ? "/nutrition-meal-plans" : "/nutrition-studio?tab=recipes"} className="mt-3 inline-flex min-h-11 items-center text-link">
              <T>{active === "program" ? "Create a program" : active === "ebook" ? "Add an ebook" : active === "template" ? "Create a meal plan" : "Create a recipe"}</T>
            </Link>}
          </div>
        )}
      </div>
      <Link href={allHref} className="inline-flex min-h-11 items-center font-semibold text-link"><T>See all content</T><span aria-hidden className="ml-1">→</span></Link>
    </section>
  );
}
