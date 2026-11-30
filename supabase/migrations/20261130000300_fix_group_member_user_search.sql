-- The paginated overload was created as SECURITY INVOKER. The later profile
-- policy only exposes users who already share a conversation, so a user
-- picker could not see prospective members. Return only the fields needed by
-- the picker through an authenticated, read-only SECURITY DEFINER function.
DROP FUNCTION IF EXISTS public.search_chat_users(text, integer, integer);

CREATE FUNCTION public.search_chat_users(
  p_query text DEFAULT '',
  p_limit integer DEFAULT 10,
  p_offset integer DEFAULT 0
)
RETURNS TABLE (
  id uuid,
  username text,
  full_name text,
  avatar_url text,
  email text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT p.id, p.username, p.full_name, p.avatar_url, u.email::text
  FROM public.profiles AS p
  JOIN auth.users AS u ON u.id = p.id
  WHERE auth.uid() IS NOT NULL
    AND p.id <> auth.uid()
    AND (
      NULLIF(TRIM(COALESCE(p_query, '')), '') IS NULL
      OR COALESCE(p.full_name, '') ILIKE '%' || TRIM(p_query) || '%'
      OR COALESCE(p.username, '') ILIKE '%' || TRIM(p_query) || '%'
      OR COALESCE(u.email, '') ILIKE '%' || TRIM(p_query) || '%'
    )
  ORDER BY p.full_name ASC NULLS LAST, p.id ASC
  LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 10), 50))
  OFFSET GREATEST(COALESCE(p_offset, 0), 0);
$function$;

REVOKE ALL ON FUNCTION public.search_chat_users(text, integer, integer)
FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.search_chat_users(text, integer, integer)
TO authenticated;
