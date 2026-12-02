export const PROGRAM_STUDIO_PREVIEW_MESSAGE =
  "Preview only. Nothing was saved.";

export type ProgramStudioPreviewEnvironment = {
  NODE_ENV?: string;
  VERCEL_ENV?: string;
};

export function isProgramStudioPreviewAvailable(
  environment: ProgramStudioPreviewEnvironment = process.env,
) {
  return (
    environment.NODE_ENV === "development" ||
    environment.VERCEL_ENV === "preview"
  );
}
