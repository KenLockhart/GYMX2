import { aiAgents } from "./ai-agents";
import { coachPortal } from "./coach-portal";
import { coachRegistration } from "./coach-registration";
import { combinedDashboard } from "./combined-dashboard";
import { combinedProfile } from "./combined-profile";
import { nutritionistWorkspace } from "./nutritionist-workspace";
import { nutritionUpgrade } from "./nutrition-upgrade";
import { coachTools } from "./coach-tools";
import { coachToolsB } from "./coach-tools-b";
import { emails } from "./emails";
import { freeInvites } from "./free-invites";
import { lists } from "./lists";
import { memberPortal } from "./member-portal";
import { nutritionCalculator } from "./nutrition-calculator";
import { nutritionStudio } from "./nutrition-studio";
import { sharedA } from "./shared-a";
import { sharedB } from "./shared-b";
import { sharedC } from "./shared-c";

// Spanish for phrases used with <T> and tr(), keyed by the English wording. One file per area.
// AI agents comes first so the older, shared files keep their wording for common words.
const parts: Record<string, string>[] = [
  aiAgents,
  coachPortal,
  coachTools,
  coachToolsB,
  emails,
  freeInvites,
  lists,
  memberPortal,
  nutritionCalculator,
  nutritionStudio,
  sharedA,
  sharedB,
  sharedC,
  nutritionistWorkspace,
  nutritionUpgrade,
  coachRegistration,
  combinedDashboard,
  combinedProfile,
];

export const esPhrases: Record<string, string> = Object.assign({}, ...parts);
