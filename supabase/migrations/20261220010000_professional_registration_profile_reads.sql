-- Trusted server lookups need only the registration state and profile key.
-- Keep profile reads column-scoped; do not grant table-wide SELECT.
grant select (
  id,
  role,
  coach_requested,
  requested_professional_classification
) on table public.profiles to service_role;
