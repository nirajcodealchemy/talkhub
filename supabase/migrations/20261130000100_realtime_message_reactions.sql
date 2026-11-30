BEGIN;

ALTER TABLE public.message_reactions
  ADD COLUMN IF NOT EXISTS conversation_id uuid;

UPDATE public.message_reactions AS reaction
SET conversation_id = message.conversation_id
FROM public.messages AS message
WHERE reaction.message_id = message.id
  AND reaction.conversation_id IS NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'message_reactions_conversation_id_fkey'
      AND conrelid = 'public.message_reactions'::regclass
  ) THEN
    ALTER TABLE public.message_reactions
      ADD CONSTRAINT message_reactions_conversation_id_fkey
      FOREIGN KEY (conversation_id)
      REFERENCES public.conversations(id)
      ON DELETE CASCADE;
  END IF;
END;
$$;

ALTER TABLE public.message_reactions
  ALTER COLUMN conversation_id SET NOT NULL;

CREATE INDEX IF NOT EXISTS message_reactions_conversation_id_idx
  ON public.message_reactions(conversation_id);

ALTER TABLE public.message_reactions REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime'
  ) AND NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'message_reactions'
  ) THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public.message_reactions';
  END IF;
END;
$$;

COMMIT;
