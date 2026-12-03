BEGIN;

CREATE OR REPLACE FUNCTION public.can_manage_group_avatar(
  p_conversation_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.conversation_members AS member
    WHERE member.conversation_id = p_conversation_id
      AND member.user_id = (SELECT auth.uid())
      AND member.is_banned = false
  );
$function$;

CREATE OR REPLACE FUNCTION public.require_active_member_for_group_avatar_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF OLD.is_group
    AND NEW.avatar_url IS DISTINCT FROM OLD.avatar_url
    AND auth.uid() IS NOT NULL
    AND NOT public.can_manage_group_avatar(OLD.id)
  THEN
    RAISE EXCEPTION 'Only active group members can change the group avatar';
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS require_active_member_for_group_avatar_change
  ON public.conversations;
CREATE TRIGGER require_active_member_for_group_avatar_change
  BEFORE UPDATE OF avatar_url ON public.conversations
  FOR EACH ROW
  EXECUTE FUNCTION public.require_active_member_for_group_avatar_change();

CREATE OR REPLACE FUNCTION public.update_group_avatar(
  p_conversation_id uuid,
  p_avatar_url text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.conversations AS conversation
    JOIN public.conversation_members AS member
      ON member.conversation_id = conversation.id
    WHERE conversation.id = p_conversation_id
      AND conversation.is_group = true
      AND member.user_id = (SELECT auth.uid())
      AND member.is_banned = false
  ) THEN
    RAISE EXCEPTION 'Only active group members can change the group avatar';
  END IF;

  UPDATE public.conversations
  SET avatar_url = p_avatar_url
  WHERE id = p_conversation_id
    AND is_group = true;
END;
$function$;

REVOKE ALL ON FUNCTION public.can_manage_group_avatar(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_manage_group_avatar(uuid)
  TO authenticated;
REVOKE ALL ON FUNCTION public.update_group_avatar(uuid, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_group_avatar(uuid, text)
  TO authenticated;
REVOKE ALL ON FUNCTION public.require_active_member_for_group_avatar_change()
  FROM PUBLIC, anon;

DROP POLICY IF EXISTS "Group admins can upload group avatars"
  ON storage.objects;
CREATE POLICY "Active group members can upload group avatars"
ON storage.objects
FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'group-avatars'
  AND CASE
    WHEN (storage.foldername(name))[1] ~*
      '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    THEN public.can_manage_group_avatar(
      ((storage.foldername(name))[1])::uuid
    )
    ELSE false
  END
);

COMMIT;
