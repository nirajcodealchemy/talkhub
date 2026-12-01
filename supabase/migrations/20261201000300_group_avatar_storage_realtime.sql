BEGIN;

INSERT INTO storage.buckets (id, name, public)
VALUES ('group-avatars', 'group-avatars', true)
ON CONFLICT (id) DO UPDATE
SET public = EXCLUDED.public;

DROP POLICY IF EXISTS "Anyone can read public group avatars"
  ON storage.objects;

CREATE POLICY "Anyone can read public group avatars"
ON storage.objects
FOR SELECT TO public
USING (bucket_id = 'group-avatars');

DROP POLICY IF EXISTS "Group admins can upload group avatars"
  ON storage.objects;

CREATE POLICY "Group admins can upload group avatars"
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
