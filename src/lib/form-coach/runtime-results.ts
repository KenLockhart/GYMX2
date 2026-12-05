import { z } from "zod";
import { isFormCoachRepSummary, type FormCoachRepSummary } from "./worker-protocol";

const PersistableFaultSchema = z.enum([
  "elbow_drift",
  "torso_swing",
  "short_rom_bottom",
  "short_rom_top",
  "eccentric_too_fast",
  "shoulder_shrug",
  "clean_rep",
] as const);

const FormCoachRepSubmissionSchema = z
  .object({
    rep_number: z.number().finite().int().min(1).max(20),
    score: z.number().finite().min(0).max(100),
    rom_min_angle: z.number().finite().min(0).max(180),
    rom_max_angle: z.number().finite().min(0).max(180),
    rom_score: z.number().finite().min(0).max(100),
    max_upper_arm_drift: z.number().finite().min(0).max(180),
    max_torso_swing: z.number().finite().min(0).max(180),
    max_shrug: z.number().finite().min(0).max(1),
    concentric_ms: z.number().finite().int().min(1).max(15_000),
    top_pause_ms: z.number().finite().int().min(0).max(15_000),
    eccentric_ms: z.number().finite().int().min(1).max(15_000),
    curve_similarity: z.number().finite().min(0).max(100),
    elbow_score: z.number().finite().min(0).max(100),
    torso_score: z.number().finite().min(0).max(100),
    tempo_score: z.number().finite().min(0).max(100),
    shoulders_score: z.number().finite().min(0).max(100),
    faults: z.array(PersistableFaultSchema).max(20),
  })
  .strict()
  .refine((rep) => rep.rom_min_angle < rep.rom_max_angle, {
    message: "Rep range minimum must be below its maximum.",
    path: ["rom_min_angle"],
  })
  .refine((rep) => {
    const durationMs = rep.concentric_ms + rep.top_pause_ms + rep.eccentric_ms;
    return durationMs >= 600 && durationMs <= 15_000;
  }, {
    message: "Rep duration must be between 600 and 15000 milliseconds.",
    path: ["concentric_ms"],
  });

export type PersistableFormCoachRepResult = z.infer<typeof FormCoachRepSubmissionSchema>;

export type FormCoachRepSerialization =
  | Readonly<{ ok: true; value: PersistableFormCoachRepResult }>
  | Readonly<{ ok: false; reason: "invalid-worker-result" | "outside-persisted-result-domain" }>;

/** Maps only bounded numeric rep measurements and known fault codes into a strict result. */
export function serializeFormCoachRepResult(summary: FormCoachRepSummary): FormCoachRepSerialization {
  if (!isFormCoachRepSummary(summary)) return { ok: false, reason: "invalid-worker-result" };

  // Round measured cumulative boundaries so fractional browser timestamps remain measured,
  // while adjacent integer phases still sum to the rounded total duration.
  const concentricBoundary = Math.round(summary.concentricMs);
  const topBoundary = Math.round(summary.concentricMs + summary.topPauseMs);
  const endBoundary = Math.round(summary.concentricMs + summary.topPauseMs + summary.eccentricMs);
  const payload = {
    rep_number: summary.repNumber,
    score: summary.score,
    rom_min_angle: summary.romMinAngle,
    rom_max_angle: summary.romMaxAngle,
    rom_score: summary.romScore,
    max_upper_arm_drift: summary.maxUpperArmDrift,
    max_torso_swing: summary.maxTorsoSwing,
    max_shrug: summary.maxShrug,
    concentric_ms: concentricBoundary,
    top_pause_ms: topBoundary - concentricBoundary,
    eccentric_ms: endBoundary - topBoundary,
    curve_similarity: summary.curveSimilarity,
    elbow_score: summary.componentScores.elbow,
    torso_score: summary.componentScores.torso,
    tempo_score: summary.componentScores.tempo,
    shoulders_score: summary.componentScores.shoulders,
    faults: [...summary.faults],
  };
  const parsed = FormCoachRepSubmissionSchema.safeParse(payload);
  if (!parsed.success) return { ok: false, reason: "outside-persisted-result-domain" };
  return { ok: true, value: parsed.data };
}