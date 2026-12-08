-- The edge functions use the service_role. Newer Supabase projects don't give it
-- access to new tables by default, so grant only what the functions use.
-- rate_limit is reached only through hit_rate_limit() (security definer), so it needs no grant.
grant select, insert, update on public.waitlist_signup      to service_role;
grant select, insert, update on public.founding_application to service_role;
