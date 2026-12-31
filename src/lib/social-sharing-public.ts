import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { expandShareToken, publicDestination } from "@/lib/social-sharing-links";
import { idSchema } from "@/lib/validation";
export async function readPublicShare(token:string) {
  const uuid = expandShareToken(token);
  if (!uuid || !idSchema.safeParse(uuid).success) return null;
  const { data, error } = await createAdminClient().rpc("service_read_share_link", {p_token:uuid});
  if (error || !data || typeof data.title!=="string" || typeof data.description!=="string" || typeof data.disclosure!=="string") return null;
  const destination=publicDestination(data.destination);
  if (!destination) return null;
  if (data.affiliate_code!==null && (typeof data.affiliate_code!=="string" || !/^[a-z0-9][a-z0-9-]{2,23}$/.test(data.affiliate_code))) return null;
  return {title:data.title as string,description:data.description as string,disclosure:data.disclosure as string,destination, affiliateCode:data.affiliate_code as string|null};
}
