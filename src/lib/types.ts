export type UserRole = "member" | "coach" | "moderator" | "admin";

export type Profile = {
  id: string;
  role: UserRole;
  display_name: string;
  bio: string;
  coach_requested: boolean;
  requested_professional_classification: string;
  requested_professional_region: string | null;
  instagram_url: string | null;
  tiktok_url: string | null;
  youtube_url: string | null;
  x_url: string | null;
  website_url: string | null;
  email_updates: boolean;
  join_mode: "free" | "paid" | "both";
  share_tracking: boolean;
  protein_target_g: number | null;
  calorie_target: number | null;
  goals: string[];
  experience: "new" | "some" | "experienced" | null;
  focus: "mind" | "body" | "spirit" | null;
  onboarded_at: string | null;
  specialties: string[];
  public_slug: string | null;
  public_page: boolean;
  locale: "en" | "es";
  created_at: string;
  updated_at: string;
};

export type AdminUser = Pick<
  Profile,
  | "id"
  | "display_name"
  | "role"
  | "coach_requested"
  | "created_at"
  | "requested_professional_classification"
  | "requested_professional_region"
> & {
  email: string;
  access_state?: import("@/lib/registration-access").AccessState;
  email_verified?: boolean;
  is_owner?: boolean;
  registration_plan?: string;
};

export type VideoStatus = "uploading" | "processing" | "ready" | "failed";

export type Video = {
  id: string;
  coach_id: string;
  title: string;
  description: string;
  status: VideoStatus;
  duration_seconds: number | null;
  created_at: string;
};

export type Memo = {
  id: string;
  user_id: string;
  memo_date: string;
  body: string;
  shared_with_coaches: boolean;
};

export type ActionState = {
  error?: string;
  message?: string;
};

// Starting a purchase: either an error, or the secret that opens Stripe's checkout on the page.
export type CheckoutState = ActionState & { clientSecret?: string };

export type CalendarSession = {
  id: string;
  coach_id: string;
  title: string;
  notes: string;
  location: string;
  meeting_url: string | null;
  starts_at: string;
  ends_at: string;
};

export type Message = {
  id: string;
  coach_id: string;
  member_id: string;
  sender_id: string;
  body: string;
  read_at: string | null;
  created_at: string;
  // Signed links to attached photos, when there are any.
  photos?: string[];
};

export type ArmoryItem = {
  id: string;
  coach_id: string;
  kind: "link" | "download" | "paid" | "product" | "preview";
  sizes: string[];
  shipping_cents: number;
  category: string;
  required_membership_tier: "everyone" | "premium";
  title: string;
  description: string;
  price_cents: number | null;
  buy_url: string | null;
  file_path: string | null;
  file_name: string | null;
  image_path: string | null;
  visible_to_all: boolean;
  made_to_order: boolean;
  delivery_min_weeks: number | null;
  delivery_max_weeks: number | null;
  printful_sku: string | null;
  printful_sync_variant_id: string | null;
  printful_variant_mappings: {
    option: string;
    sku: string;
    sync_variant_id: string | null;
  }[];
  created_at: string;
};

export type PublicArmoryItem = Pick<
  ArmoryItem,
  | "id"
  | "coach_id"
  | "kind"
  | "category"
  | "required_membership_tier"
  | "title"
  | "description"
  | "price_cents"
  | "buy_url"
  | "sizes"
  | "shipping_cents"
  | "image_path"
  | "made_to_order"
  | "delivery_min_weeks"
  | "delivery_max_weeks"
  | "created_at"
> & { seller_label: string };
