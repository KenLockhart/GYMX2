"use server";

import { PROGRAM_STUDIO_PREVIEW_MESSAGE, isProgramStudioPreviewAvailable } from "@/lib/program-studio-preview";
import type { ActionState } from "@/lib/types";

export async function previewProgramStudio(
  _previousState: ActionState,
  _formData: FormData,
): Promise<ActionState> {
  void _previousState;
  void _formData;
  if (!isProgramStudioPreviewAvailable()) {
    return { error: PROGRAM_STUDIO_PREVIEW_MESSAGE };
  }

  return { message: PROGRAM_STUDIO_PREVIEW_MESSAGE };
}
