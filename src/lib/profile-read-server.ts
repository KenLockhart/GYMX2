import "server-only";

export type TrackingPreferences = {
  share_tracking: boolean;
  protein_target_g: number | null;
  calorie_target: number | null;
};

export type LinkedMemberIdentity = {
  id: string;
  display_name: string;
};

type RpcResponse = {
  data: unknown;
  error: { message?: string } | null;
};

type RpcReader = {
  rpc: (
    functionName: string,
    args?: Record<string, unknown>,
  ) => PromiseLike<RpcResponse>;
};

function firstRow(data: unknown): Record<string, unknown> | null {
  if (Array.isArray(data)) {
    const row = data[0];
    return row && typeof row === "object"
      ? (row as Record<string, unknown>)
      : null;
  }
  return data && typeof data === "object"
    ? (data as Record<string, unknown>)
    : null;
}

function parseTrackingPreferences(row: Record<string, unknown>): TrackingPreferences {
  const { share_tracking, protein_target_g, calorie_target } = row;
  if (
    typeof share_tracking !== "boolean" ||
    (protein_target_g !== null && typeof protein_target_g !== "number") ||
    (calorie_target !== null && typeof calorie_target !== "number")
  ) {
    throw new Error("Tracking preferences were not available.");
  }
  return { share_tracking, protein_target_g, calorie_target };
}

export async function readMyTrackingPreferences(
  client: RpcReader,
): Promise<TrackingPreferences> {
  const { data, error } = await client.rpc(
    "read_my_profile_tracking_preferences",
  );
  if (error) throw new Error("Tracking preferences were not available.");
  const row = firstRow(data);
  if (!row) throw new Error("Tracking preferences were not available.");
  return parseTrackingPreferences(row);
}

export async function readLinkedMemberTrackingPreferences(
  client: RpcReader,
  memberId: string,
): Promise<TrackingPreferences | null> {
  const { data, error } = await client.rpc(
    "read_linked_member_tracking_preferences",
    { target_member_id: memberId },
  );
  if (error) throw new Error("Shared tracking preferences are unavailable.");
  if (data === null) throw new Error("Shared tracking preferences are unavailable.");
  const row = firstRow(data);
  return row ? parseTrackingPreferences(row) : null;
}

export async function listLinkedMemberIdentities(
  client: RpcReader,
): Promise<LinkedMemberIdentity[]> {
  const { data, error } = await client.rpc("list_linked_member_identities");
  if (error) throw new Error("Linked member identities are unavailable.");

  if (!Array.isArray(data))
    throw new Error("Linked member identities were not available.");

  return data.map((value) => {
    if (!value || typeof value !== "object")
      throw new Error("Linked member identities were not available.");
    const row = value as Record<string, unknown>;
    if (typeof row.id !== "string" || typeof row.display_name !== "string")
      throw new Error("Linked member identities were not available.");
    return { id: row.id, display_name: row.display_name };
  });
}
