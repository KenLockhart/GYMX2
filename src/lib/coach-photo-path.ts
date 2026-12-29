export function isOwnedCoachPhotoPath(
  coachId: string,
  path: string | null | undefined,
): path is string {
  if (!path) return false;
  const [ownerId, filename, ...extra] = path.split("/");
  return (
    ownerId === coachId &&
    extra.length === 0 &&
    /^[0-9a-f-]{36}\.(jpg|jpeg|png|webp)$/.test(filename ?? "")
  );
}
