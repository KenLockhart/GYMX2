import type { Metadata } from "next";
import { FreeInviteAdmin } from "@/components/free-invite-admin";
import { requireAdmin } from "@/lib/auth";
import {
  getAdminFreeInvitePermissions,
  listFreeInvites,
  type FreeInviteDuration,
  type FreeInviteFilters,
  type FreeInviteRole,
  type FreeInviteStatus,
} from "@/lib/free-invites";

export const metadata: Metadata = { title: "Free Invites" };

const roles: readonly FreeInviteRole[] = [
  "member",
  "coach",
  "nutritionist",
  "coach_nutritionist",
];
const statuses: readonly FreeInviteStatus[] = [
  "pending",
  "accepted",
  "expired",
  "revoked",
  "active_comp",
  "converted",
  "ended",
];

function param(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function parseDuration(value: string | undefined): FreeInviteDuration | undefined {
  if (value === "lifetime") return value;
  if (value === "1" || value === "3" || value === "6" || value === "12")
    return Number(value) as Exclude<FreeInviteDuration, "lifetime">;
  return undefined;
}

function parseDate(value: string | undefined) {
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(`${value}T00:00:00Z`))
    ? value
    : undefined;
}

export default async function AdminFreeInvitesPage({
  searchParams,
}: {
  searchParams: Promise<{
    role?: string | string[];
    duration?: string | string[];
    status?: string | string[];
    sentBy?: string | string[];
    fromDate?: string | string[];
    toDate?: string | string[];
  }>;
}) {
  await requireAdmin();
  const query = await searchParams;
  const roleValue = param(query.role);
  const statusValue = param(query.status);
  const sentByValue = param(query.sentBy)?.trim();
  const filters: FreeInviteFilters = {
    ...(roleValue && roles.includes(roleValue as FreeInviteRole)
      ? { role: roleValue as FreeInviteRole }
      : {}),
    ...(parseDuration(param(query.duration)) !== undefined
      ? { duration: parseDuration(param(query.duration))! }
      : {}),
    ...(statusValue && statuses.includes(statusValue as FreeInviteStatus)
      ? { status: statusValue as FreeInviteStatus }
      : {}),
    ...(sentByValue && sentByValue.length <= 254 ? { sentBy: sentByValue } : {}),
    ...(parseDate(param(query.fromDate)) ? { fromDate: parseDate(param(query.fromDate)) } : {}),
    ...(parseDate(param(query.toDate)) ? { toDate: parseDate(param(query.toDate)) } : {}),
  };
  const [permissions, result] = await Promise.all([
    getAdminFreeInvitePermissions(),
    listFreeInvites(filters),
  ]);
  return (
    <FreeInviteAdmin
      invites={result.ok ? result.data : []}
      filters={filters}
      isOwner={permissions.isOwner}
      loadError={result.ok ? undefined : result.error}
    />
  );
}
