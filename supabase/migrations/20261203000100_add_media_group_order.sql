alter table public.messages
  add column if not exists media_group_order smallint;
