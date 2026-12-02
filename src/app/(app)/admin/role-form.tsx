"use client";

import { ActionForm, FormStatus, SubmitButton } from "@/components/form-parts";
import type { AdminUser } from "@/lib/types";
import { setUserRole } from "./actions";
import { PROFESSIONAL_CLASSIFICATIONS } from "@/lib/credentials";

export function RoleForm({ user }: { user: AdminUser }) {
  return (
    <ActionForm action={setUserRole} className="space-y-2">
      <input type="hidden" name="user_id" value={user.id} />
      {user.coach_requested && user.role === "member" && (
        <p className="text-xs text-muted">
          Requested: {PROFESSIONAL_CLASSIFICATIONS.find((item) => item.value === user.requested_professional_classification)?.label ?? "Fitness trainer"}
          {user.requested_professional_region ? ` · ${user.requested_professional_region}, US` : ""}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <select
          name="role"
          defaultValue={user.coach_requested ? "coach" : user.role}
          aria-label={`Role for ${user.display_name}`}
          className="field-input w-auto py-2 text-sm"
        >
          <option value="member">Member</option>
          <option value="coach">Coach</option>
          <option value="moderator">Moderator</option>
          <option value="admin">Admin</option>
        </select>
        <select
          name="professional_classification"
          defaultValue={
            user.role === "coach"
              ? "keep"
              : user.coach_requested
                ? user.requested_professional_classification
                : "fitness_trainer"
          }
          aria-label={`Professional classification for ${user.display_name}`}
          className="field-input w-auto py-2 text-sm"
        >
          <option value="keep">Keep current capabilities</option>
          {PROFESSIONAL_CLASSIFICATIONS.map((item) => (
            <option key={item.value} value={item.value}>{item.label}</option>
          ))}
        </select>
        <SubmitButton
          pendingText="Saving..."
          className="btn-secondary px-3 py-2 text-sm"
        >
          Save
        </SubmitButton>
      </div>
      <FormStatus />
    </ActionForm>
  );
}
