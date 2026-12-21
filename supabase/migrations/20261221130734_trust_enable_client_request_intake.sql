-- Open only the existing client request RPC to signed-in users.
-- The RPC checks auth.uid() and restricts list and close to the owner.
-- Anonymous callers and direct client mutations stay denied.
REVOKE EXECUTE ON FUNCTION public.trust_client_requests(text,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.trust_client_requests(text,jsonb) TO authenticated;
