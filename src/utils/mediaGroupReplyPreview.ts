import type { ChatMessage, MediaGroupReplyPreview } from "@/src/types";

export type MessageWithDeletionRows = ChatMessage & {
  message_deletions?: { message_id: string }[] | null;
};

export function buildMediaGroupReplyPreview(
  rows: MessageWithDeletionRows[],
  hiddenMessageIds: Set<string>,
  signedUrls: Map<string, string>,
): MediaGroupReplyPreview | null {
  const visibleMedia = rows
    .filter((row) => {
      if (row.is_deleted_for_everyone || row.deleted_for_me) return false;
      if (hiddenMessageIds.has(row.id)) return false;
      if (row.message_deletions?.some((item) => item.message_id === row.id)) {
        return false;
      }
      return true;
    })
    .map((row) => {
      const mimeType = row.attachment_type?.split(";")[0]?.toLowerCase();
      const type: "image" | "video" | null =
        row.message_type === "image" || mimeType?.startsWith("image/")
          ? "image"
          : row.message_type === "video" || mimeType?.startsWith("video/")
            ? "video"
            : null;
      return type ? { row, type } : null;
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)
    .sort(
      (first, second) =>
        (first.row.media_group_order ?? Number.MAX_SAFE_INTEGER) -
          (second.row.media_group_order ?? Number.MAX_SAFE_INTEGER) ||
        new Date(first.row.created_at).getTime() -
          new Date(second.row.created_at).getTime(),
    );

  const photoCount = visibleMedia.filter((item) => item.type === "image").length;
  const videoCount = visibleMedia.filter((item) => item.type === "video").length;
  if (photoCount + videoCount < 2) return null;

  const thumbnail = visibleMedia.find((item) => item.row.attachment_path);
  if (!thumbnail) return null;

  return {
    photoCount,
    videoCount,
    thumbnailType: thumbnail.type,
    thumbnailPath: thumbnail.row.attachment_path ?? null,
    thumbnailUrl:
      (thumbnail.row.attachment_path
        ? signedUrls.get(thumbnail.row.attachment_path)
        : null) ??
      thumbnail.row.attachment_url ??
      null,
  };
}
