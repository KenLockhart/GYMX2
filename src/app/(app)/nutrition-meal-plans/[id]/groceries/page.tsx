import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { GroceryListEditor } from "@/components/nutrition-meal-plans/grocery-list-editor";
import { requireAuthenticatedAccount } from "@/lib/auth";
import { loadNutritionGroceryHistory, loadOwnNutritionGroceryList } from "@/lib/nutrition-meal-plans-server";

export const metadata: Metadata = { title: "Private grocery list" };

export default async function NutritionMealPlanGroceriesPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ listId?: string }>;
}) {
  const { profile } = await requireAuthenticatedAccount();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const listId = query.listId && /^[0-9a-f-]{36}$/i.test(query.listId) ? query.listId : undefined;
  const [data, history] = await Promise.all([
    loadOwnNutritionGroceryList(id, profile.id, listId),
    loadNutritionGroceryHistory(id, profile.id),
  ]);
  return <GroceryListEditor {...data} history={history} />;
}
