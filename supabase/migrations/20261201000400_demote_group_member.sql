BEGIN;

CREATE OR REPLACE FUNCTION public.demote_group_member(
  p_conversation_id uuid,
  p_member_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_target_role text;
  v_remaining_admin_count integer;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  PERFORM 1
  FROM public.conversations
  WHERE id = p_conversation_id
    AND is_group = true
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Group not found';
  END IF;

  IF p_member_id = v_user_id THEN
    RAISE EXCEPTION 'You cannot demote yourself';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.conversation_members
    WHERE conversation_id = p_conversation_id
      AND user_id = v_user_id
      AND role = 'admin'
      AND is_banned = false
  ) THEN
    RAISE EXCEPTION 'Only active group admins can demote another admin';
  END IF;

  SELECT role
  INTO v_target_role
  FROM public.conversation_members
  WHERE conversation_id = p_conversation_id
    AND user_id = p_member_id
    AND is_banned = false
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active group member not found';
  END IF;

  IF v_target_role <> 'admin' THEN
    RAISE EXCEPTION 'Selected member is not an admin';
  END IF;

  SELECT COUNT(*)
  INTO v_remaining_admin_count
  FROM public.conversation_members
  WHERE conversation_id = p_conversation_id
    AND user_id <> p_member_id
    AND role = 'admin'
    AND is_banned = false;

  IF v_remaining_admin_count < 1 THEN
    RAISE EXCEPTION 'A group must retain at least one active admin';
  END IF;

  UPDATE public.conversation_members
  SET role = 'member'
  WHERE conversation_id = p_conversation_id
    AND user_id = p_member_id
    AND role = 'admin'
    AND is_banned = false;

  RETURN FOUND;
END;
$function$;

REVOKE ALL ON FUNCTION public.demote_group_member(uuid, uuid)
  FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.demote_group_member(uuid, uuid)
  TO authenticated;

COMMIT;
