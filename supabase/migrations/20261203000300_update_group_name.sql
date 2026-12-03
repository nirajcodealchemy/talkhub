BEGIN;

CREATE OR REPLACE FUNCTION public.require_active_member_for_group_name_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF OLD.is_group
    AND NEW.title IS DISTINCT FROM OLD.title
    AND auth.uid() IS NOT NULL
    AND NOT EXISTS (
      SELECT 1
      FROM public.conversation_members AS member
      WHERE member.conversation_id = OLD.id
        AND member.user_id = (SELECT auth.uid())
        AND member.is_banned = false
    )
  THEN
    RAISE EXCEPTION 'Only active group members can change the group name';
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS require_active_member_for_group_name_change
  ON public.conversations;
CREATE TRIGGER require_active_member_for_group_name_change
  BEFORE UPDATE OF title ON public.conversations
  FOR EACH ROW
  EXECUTE FUNCTION public.require_active_member_for_group_name_change();

CREATE OR REPLACE FUNCTION public.update_group_name(
  p_conversation_id uuid,
  p_title text
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_title text := btrim(p_title);
  v_old_title text;
  v_actor_name text;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF v_title IS NULL OR v_title = '' THEN
    RAISE EXCEPTION 'Group name cannot be empty';
  END IF;

  IF char_length(v_title) > 100 THEN
    RAISE EXCEPTION 'Group name must be 100 characters or fewer';
  END IF;

  SELECT conversation.title
  INTO v_old_title
  FROM public.conversations AS conversation
  WHERE conversation.id = p_conversation_id
    AND conversation.is_group = true
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Group not found';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.conversation_members AS member
    WHERE member.conversation_id = p_conversation_id
      AND member.user_id = v_user_id
      AND member.is_banned = false
  ) THEN
    RAISE EXCEPTION 'Only active group members can change the group name';
  END IF;

  IF v_title = v_old_title THEN
    RETURN v_old_title;
  END IF;

  SELECT COALESCE(
    NULLIF(btrim(profile.full_name), ''),
    NULLIF(btrim(profile.username), ''),
    'Someone'
  )
  INTO v_actor_name
  FROM public.profiles AS profile
  WHERE profile.id = v_user_id;

  v_actor_name := COALESCE(v_actor_name, 'Someone');

  UPDATE public.conversations
  SET title = v_title,
      updated_at = now()
  WHERE id = p_conversation_id;

  INSERT INTO public.messages (
    conversation_id,
    sender_id,
    content,
    message_type,
    is_system,
    system_event_type,
    metadata
  )
  VALUES (
    p_conversation_id,
    v_user_id,
    v_actor_name || ' changed the group name to ' || v_title || '.',
    'text',
    true,
    'group_name_changed',
    jsonb_build_object(
      'actor_id', v_user_id,
      'old_title', v_old_title,
      'new_title', v_title
    )
  );

  RETURN v_title;
END;
$function$;

REVOKE ALL ON FUNCTION public.update_group_name(uuid, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_group_name(uuid, text)
  TO authenticated;

REVOKE ALL ON FUNCTION public.require_active_member_for_group_name_change()
  FROM PUBLIC, anon;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_publication
    WHERE pubname = 'supabase_realtime'
  )
  AND NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'conversations'
  ) THEN
    ALTER PUBLICATION supabase_realtime
      ADD TABLE public.conversations;
  END IF;
END;
$$;

COMMIT;
