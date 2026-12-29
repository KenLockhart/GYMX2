// What each role sees in the top bar, the profile menu and the Admin Console sidebar. Icons are
// named here and drawn by the components, so this file works on the server and in tests.

export type Role = "member" | "coach" | "moderator" | "admin";

export type IconName =
  | "dashboard"
  | "tasks"
  | "calendar"
  | "library"
  | "dailyContent"
  | "armory"
  | "community"
  | "programs"
  | "coaches"
  | "members"
  | "messages"
  | "memos"
  | "groups"
  | "checkin"
  | "track"
  | "progress"
  | "profile"
  | "coachProfile"
  | "memberships"
  | "insights"
  | "reports"
  | "admin"
  | "affiliate"
  | "purchases"
  | "notifications"
  | "overview"
  | "users"
  | "affiliates"
  | "credentials"
  | "weights"
  | "reviews"
  | "conversations"
  | "emails"
  | "leaderboard"
  | "sales";

export type NavItem = { href: string; label: string; icon: IconName };
export type NavGroup = { title: string; items: NavItem[] };
export type NavOptions = {
  nutritionProfile?: boolean;
  trainerProfile?: boolean;
  nutritionAuthor?: boolean;
  nutritionistOnly?: boolean;
  /** A Coach or an approved Nutritionist: shows the AI Agents page. */
  aiAgents?: boolean;
};

const item = (href: string, label: string, icon: IconName): NavItem => ({
  href,
  label,
  icon,
});

// The top bar: the handful of places each role visits most.
export function primaryNav(
  role: Role,
  options: Pick<NavOptions, "trainerProfile" | "nutritionistOnly"> = {},
): NavItem[] {
  const trainerProfile = options.trainerProfile ?? true;
  const nutritionistOnly = options.nutritionistOnly ?? false;
  const start = [
    item("/dashboard", "Dashboard", "dashboard"),
    item("/tasks", "Tasks", "tasks"),
    item("/calendar", "Calendar", "calendar"),
    item("/library", "Library", "library"),
  ];
  const end = [
    item("/community", "Community", "community"),
    item("/programs", "Programs", "programs"),
  ];
  if (role === "coach" && nutritionistOnly)
    return [
      start[0],
      item("/programs", "My programs", "programs"),
      item("/nutrition-studio", "Food library", "library"),
      end[0],
      item("/armory/payouts", "Earnings", "sales"),
    ];
  if (role === "coach" && !trainerProfile)
    return [
      start[0],
      start[3],
      item("/armory", "Armory", "armory"),
      ...end,
    ];
  if (role === "coach")
    return [
      ...start,
      item("/members", "Members", "members"),
      item("/armory", "Armory", "armory"),
      ...end,
    ];
  if (role === "admin")
    return [...start, item("/armory", "Armory", "armory"), ...end];
  return [
    ...start,
    item("/coaches", "Coaches", "coaches"),
    item("/armory", "Armory", "armory"),
    ...end,
  ];
}

// Everything else, grouped in the profile menu.
export function menuGroups(
  role: Role,
  options: NavOptions = {},
): NavGroup[] {
  const nutritionProfile = options.nutritionProfile ?? false;
  const trainerProfile = options.trainerProfile ?? true;
  const nutritionAuthor = options.nutritionAuthor ?? false;
  const nutritionistOnly = options.nutritionistOnly ?? false;
  const aiAgents = role === "coach" && (options.aiAgents ?? false);
  const aiAgentsItem = aiAgents ? [item("/ai-agents", "AI Agents", "programs")] : [];
  if (role === "coach" && nutritionistOnly)
    return [
      ...(nutritionAuthor || aiAgents ? [{
        title: "Nutrition tools",
        items: [
          ...(nutritionAuthor ? [item("/nutrition-templates", "Template workspace", "programs")] : []),
          ...aiAgentsItem,
        ],
      }] : []),
      {
        title: "Content",
        items: [
          item("/library", "Library", "library"),
          item("/armory", "Armory", "armory"),
        ],
      },
      {
        title: "Professional",
        items: [
          // Credentials and the nutrition application are a tab of My profile, so there's no
          // separate Nutrition profile link (/nutrition redirects there).
          item("/profile/coach", "My profile", "coachProfile"),
          ...(nutritionProfile ? [item("/nutrition/members", "Shared intakes", "members")] : []),
          ...(nutritionAuthor ? [item("/nutrition-journal/shared", "Review shared journals", "track")] : []),
          item("/groups", "My community", "groups"),
          item("/moderation", "Reports", "reports"),
        ],
      },
      {
        title: "More",
        items: [
          item("/memos", "Memos", "memos"),
          item("/progress", "Progress", "progress"),
        ],
      },
      {
        title: "Account",
        items: [
          // Notification settings are a section of Account settings, linked from Notifications.
          item("/profile", "Account settings", "profile"),
          item("/notifications", "Notifications", "notifications"),
          item("/nutrition-meal-plans", "Meal plans and groceries", "library"),
          item("/affiliate", "Affiliate program", "affiliate"),
          item("/membership", "Platform membership", "memberships"),
          item("/armory/purchases", "My purchases", "purchases"),
        ],
      },
    ];
  const showNutritionAuthoring = role === "coach" && nutritionAuthor;
  const account: NavGroup = {
    title: "Account",
    items: [
      // Coaches have a separate public profile, so theirs is only account settings.
      item("/profile", role === "coach" ? "Account settings" : "Profile and settings", "profile"),
      item("/notifications", "Notifications", "notifications"),
      ...(role === "member"
        ? [
            item("/assigned-meal-plans", "Assigned meal plans", "library"),
            item("/nutrition-journal", "Food and water journal", "track"),
            item("/nutrition-journal/sharing", "Journal sharing", "track"),
          ]
        : []),
      item("/nutrition-meal-plans", "Meal plans and groceries", "library"),
      item("/membership", "Platform membership", "memberships"),
      ...(role === "admin"
        ? []
        : [item("/armory/purchases", "Purchases", "purchases")]),
      ...(role === "admin"
        ? []
        : [item("/affiliate", "Affiliate program", "affiliate")]),
    ],
  };
  if (role === "admin")
    return [
      {
        title: "Admin",
        items: [
          item("/admin", "Admin Console", "admin"),
          item("/moderation", "Community reports", "reports"),
        ],
      },
      {
        title: "More",
        items: [
          item("/groups", "Coach communities", "groups"),
          item("/memos", "Memos", "memos"),
        ],
      },
      account,
    ];
  if (role === "coach")
    return [
      ...(showNutritionAuthoring
        ? [{
            title: "Nutrition tools",
            items: [
              item("/nutrition-studio", "Food library and recipes", "library"),
              item("/nutrition-templates", "Template workspace", "programs"),
            ],
          }]
        : []),
      {
        title: trainerProfile ? "Coaching" : "Professional",
        items: [
          item("/profile/coach", "Coach profile", "coachProfile"),
          ...aiAgentsItem,
          ...(nutritionProfile
            ? [
                item("/nutrition", "Nutrition profile", "coachProfile"),
                item("/nutrition/members", "Shared intakes", "members"),
              ]
            : []),
          ...(trainerProfile || nutritionAuthor
            ? [item("/nutrition-journal/shared", "Review shared journals", "track")]
            : []),
          ...(trainerProfile
            ? [
                item("/plans", "Memberships", "memberships"),
                item("/insights", "Insights", "insights"),
                item("/checkins", "Check-ins", "checkin"),
                item("/library/daily-content", "Daily content", "dailyContent"),
              ]
            : []),
          item("/groups", "My community", "groups"),
          item("/moderation", "Reports", "reports"),
        ],
      },
      {
        title: "More",
        items: [
          item("/memos", "Memos", "memos"),
          item("/progress", "Progress", "progress"),
        ],
      },
      account,
    ];
  return [
    {
      title: "Your training",
      items: [
        item("/checkin", "Weekly check-in", "checkin"),
        ...(role === "member" ? [item("/intake/sharing", "Intake sharing", "profile")] : []),
        item("/track", "Track", "track"),
        item("/progress", "Progress", "progress"),
        item("/memos", "Memos", "memos"),
        item("/groups", "Coach communities", "groups"),
      ],
    },
    ...(role === "moderator"
      ? [
          {
            title: "Moderation",
            items: [item("/moderation", "Reports", "reports")],
          },
        ]
      : []),
    account,
  ];
}

// Messages live beside the bell. Admins review conversations instead of sending messages.
export function messagesHref(role: Role) {
  return role === "admin" ? "/admin/messages" : "/messages";
}

// The Admin Console sidebar.
export const ADMIN_NAV: { overview: NavItem; groups: NavGroup[] } = {
  overview: item("/admin", "Overview", "overview"),
  groups: [
    {
      title: "People",
      items: [
        item("/admin/users", "Members and roles", "users"),
        item("/admin/invites", "Free Invites", "users"),
        item("/admin/affiliates", "Affiliates", "affiliates"),
        item("/admin/coach-profiles", "Coach profiles", "coachProfile"),
        item("/admin/credentials", "Credentials", "credentials"),
      ],
    },
    {
      title: "Operations",
      items: [
        item("/admin/matching", "Match weights", "weights"),
        item("/admin/reviews", "Reviews", "reviews"),
        item("/admin/messages", "Conversations", "conversations"),
        item("/admin/daily-content", "Daily content", "dailyContent"),
          item("/admin/nutrition-templates", "Nutrition template review", "reviews"),
          item("/admin/food-catalog", "Whole-food catalog review", "reviews"),
        item("/admin/ai-agents", "AI agents", "admin"),
        item("/admin/emails", "Emails", "emails"),
      ],
    },
    {
      title: "Insights and reports",
      items: [
        item("/admin/leaderboard", "Leaderboard", "leaderboard"),
        item("/insights", "Coach insights", "insights"),
        item("/admin/reports", "Review and coach reports", "reports"),
        item("/moderation", "Community reports", "community"),
      ],
    },
    {
      title: "Commerce",
      items: [
        item("/admin/revenue", "Revenue and comps", "sales"),
        item("/armory/sales", "Armory sales", "sales"),
      ],
    },
  ],
};

// Whether a link is the current page: exact for the dashboard-style roots, otherwise the section.
export function isActive(pathname: string, href: string) {
  if (href === "/admin" || href === "/dashboard" || href === "/profile")
    return pathname === href;
  return pathname === href || pathname.startsWith(`${href}/`);
}

// Every destination for a role, for search.
export function allDestinations(
  role: Role,
  options: NavOptions = {},
): NavItem[] {
  const seen = new Set<string>();
  const list = [
    ...primaryNav(role, options),
    item(
      messagesHref(role),
      role === "admin" ? "Review conversations" : "Messages",
      "messages",
    ),
    ...menuGroups(role, options).flatMap((g) => g.items),
    ...(role === "admin"
      ? [ADMIN_NAV.overview, ...ADMIN_NAV.groups.flatMap((g) => g.items)]
      : []),
  ];
  return list.filter((entry) =>
    seen.has(entry.href) ? false : (seen.add(entry.href), true),
  );
}

export function initials(name: string) {
  const withoutRoleSuffix = name.replace(
    /\s*[-–—]\s*\(?\s*ai\s+coach\s*\)?\s*$/i,
    "",
  );
  const words = withoutRoleSuffix
    .replace(/^Coach\s+/i, "")
    .trim()
    .split(/\s+/)
    .map((word) => word.match(/\p{L}/u)?.[0] ?? "")
    .filter(Boolean);
  return ((words[0] ?? "") + (words[1] ?? "")).toLocaleUpperCase() || "?";
}
