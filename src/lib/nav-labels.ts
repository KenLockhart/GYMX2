import type { NavItem, Role } from "@/lib/nav";

type NavText = {
  links: Record<string, string>;
  nutritionistLinks: Record<string, string>;
  coachGroups: string;
  coachAccount: string;
};

// The menu name for one link in the viewer's language. A Nutritionist's workspace has a few
// names of its own (e.g. "My profile"); every other link uses the shared name, so no menu item
// is left in English. Admins keep their English console menu except for the shared Help page.
export function navLabel(
  entry: NavItem,
  role: Role,
  nutritionistOnly: boolean,
  text: NavText,
): string {
  if (role === "admin" && entry.href !== "/help") return entry.label;
  if (nutritionistOnly && text.nutritionistLinks[entry.href])
    return text.nutritionistLinks[entry.href];
  if (entry.href === "/groups" && role === "coach") return text.coachGroups;
  if (entry.href === "/profile" && role === "coach") return text.coachAccount;
  return text.links[entry.href] ?? entry.label;
}
