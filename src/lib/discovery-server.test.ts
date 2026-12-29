import { beforeEach, describe, expect, it, vi } from "vitest";

const { createClient, createSignedUrls, from } = vi.hoisted(() => ({
  createClient: vi.fn(),
  createSignedUrls: vi.fn(),
  from: vi.fn(() => ({ createSignedUrls })),
}));

vi.mock("@/lib/supabase/server", () => ({ createClient }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ storage: { from } }),
}));
vi.mock("@/lib/coach-profile-server", () => ({ PHOTO_BUCKET: "coach-photos" }));
vi.mock("@/lib/coach-draft", () => ({
  readDraft: () => ({
    packages: [],
    specialties: [],
    headline: "Coach",
    location: "",
    formats: [],
    acceptingClients: true,
    availability: { languages: "" },
    style: { motivation: { primary: null }, accountability: { primary: null } },
    populations: [],
  }),
}));
vi.mock("@/lib/coach-profile", () => ({ startingMonthlyPrice: () => null }));
vi.mock("@/lib/matching", () => ({ computeMatch: vi.fn() }));
vi.mock("@/lib/matching-server", () => ({
  loadCoachIdentities: vi.fn(),
  loadMatchWeights: vi.fn(),
  loadMyAnswers: vi.fn(),
}));

import { loadDiscoveryCards } from "./discovery-server";

const COACH_ID = "10000000-0000-4000-8000-000000000001";
const OTHER_COACH_ID = "30000000-0000-4000-8000-000000000001";
const OWN_PATH = `${OTHER_COACH_ID}/20000000-0000-4000-8000-000000000001.webp`;
const FOREIGN_PATH = OWN_PATH;

function query(data: unknown) {
  const result = { data, error: null };
  const q: Record<string, unknown> = {};
  q.select = () => q;
  q.eq = () => q;
  q.not = () => q;
  q.then = (resolve: (value: typeof result) => unknown) =>
    Promise.resolve(result).then(resolve);
  return q;
}

describe("loadDiscoveryCards photo signing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const profiles = [
      { id: COACH_ID, display_name: "Coach One", bio: "" },
      { id: OTHER_COACH_ID, display_name: "Coach Two", bio: "" },
    ];
    const published = [
      { coach_id: COACH_ID, data: {}, photo_path: FOREIGN_PATH },
      { coach_id: OTHER_COACH_ID, data: {}, photo_path: OWN_PATH },
    ];
    const supabase = {
      from: (table: string) => {
        const rows: Record<string, unknown[]> = {
          profiles,
          coach_profiles_public: published,
          coach_reviews: [],
          coach_plans: [],
          coach_members: [],
        };
        return query(rows[table] ?? []);
      },
      rpc: async (name: string) => ({
        data:
          name === "list_trainer_profiles"
            ? profiles.map((profile) => ({ coach_id: profile.id }))
            : [],
        error: null,
      }),
    };
    createClient.mockResolvedValue(supabase);
    createSignedUrls.mockResolvedValue({
      data: [{ path: OWN_PATH, signedUrl: "https://storage.test/own-photo" }],
    });
  });

  it("does not sign or reuse another coach's path in discovery cards", async () => {
    const cards = await loadDiscoveryCards({ id: COACH_ID, role: "coach" });

    expect(createSignedUrls).toHaveBeenCalledExactlyOnceWith([OWN_PATH], 3600);
    expect(cards.find((card) => card.id === COACH_ID)?.photoUrl).toBeNull();
    expect(cards.find((card) => card.id === OTHER_COACH_ID)?.photoUrl).toBe(
      "https://storage.test/own-photo",
    );
  });
});
