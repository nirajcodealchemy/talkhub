alter table public.messages
  add column if not exists media_group_deleted boolean not null default false;

-- Preserve the existing group tombstone for groups that were already deleted
-- as a whole before the deletion scope was recorded explicitly.
update public.messages as message
set media_group_deleted = true
where message.media_group_id is not null
  and message.is_deleted_for_everyone = true
  and exists (
    select 1
    from public.messages as group_message
    where group_message.media_group_id = message.media_group_id
    group by group_message.media_group_id
    having bool_and(group_message.is_deleted_for_everyone)
      and count(distinct group_message.deleted_at) = 1
  );
