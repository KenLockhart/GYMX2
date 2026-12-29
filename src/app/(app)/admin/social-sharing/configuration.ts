export const AUDIENCES = {
  member: "Subscribing member",
  coach: "Coach",
  nutritionist: "Nutritionist",
  dual: "Coach + Nutritionist",
  affiliate: "Affiliate entitlement",
} as const;

export const CHANNELS = {
  facebook: "Facebook",
  instagram: "Instagram",
  tiktok: "TikTok",
  x: "X",
  linkedin: "LinkedIn",
  threads: "Threads",
  whatsapp: "WhatsApp",
  telegram: "Telegram",
  pinterest: "Pinterest",
  snapchat: "Snapchat",
  email: "Email",
  sms: "SMS",
  native: "Native device sharing",
  copy_link: "Copy link",
} as const;

export function isUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
}
