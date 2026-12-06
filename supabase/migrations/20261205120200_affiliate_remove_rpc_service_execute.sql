-- Normalize the hosted default function ACL for the Admin-only removal RPC.
-- Keep authenticated Admin access; service callers must not invoke this function.
revoke execute on function public.admin_remove_affiliate(uuid, text) from service_role;
