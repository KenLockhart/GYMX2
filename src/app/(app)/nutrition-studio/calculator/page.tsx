import type { Metadata } from "next";
import { NutritionCalculator } from "@/components/nutrition-studio/nutrition-calculator";
import { requireAccount } from "@/lib/auth";

export const metadata: Metadata = { title: "Optional nutrition calculator" };
export const dynamic = "force-dynamic";

export default async function NutritionCalculatorPage() {
  const { profile } = await requireAccount();
  return <NutritionCalculator key={profile.id} />;
}
