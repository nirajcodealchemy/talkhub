"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChatMessage, MessageItemProps } from "@/src/types";
import { useDeleteMessage } from "@/src/hooks";
import { Ban, Check, CheckCheck, Download, Loader2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import {
  MessageAttachment,
  MessageContextMenu,
  MessageTextContent,
  DeleteMessageModal,
  MessageImageGallery,
  MessageMixedMediaGallery,
  MessageMediaPreview,
  MessageVideoGallery,
  MessageStickerPreview,
} from "./message";
import {
  useMessageReactions,
  useSaveMessageReaction,
} from "@/src/hooks/useMessageReaction";
import { toast } from "@/src/lib/toast";
import {
  downloadBlob,
  requestSaveFileHandle,
  saveBlobAs,
} from "./message/attachmentDownload";
import {
  createMediaGroupArchive,
  type MediaArchiveProgress,
} from "./message/mediaGroupArchive";

function getMessageMediaKind(message: ChatMessage): "image" | "video" | null {
  const mimeType = message.attachment_type?.split(";")[0]?.trim().toLowerCase();
  if (mimeType?.startsWith("video/")) return "video";
  if (mimeType?.startsWith("image/")) return "image";
  if (message.message_type === "video" || message.message_type === "image") {
    return message.message_type;
  }
  return null;
}

export default function MessageItem({
  message,
  isMine,
  isGroup,
  currentUserId,
  quickReactions: suppliedQuickReactions,
  groupMessages,
  onEditRequest,
  onReply,
  onForward,
  onVideoFullscreenStart,
}: MessageItemProps) {
  const locale = useLocale();
  const [deleteError, setDeleteError] = useState("");
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [deleteTargetMessageIds, setDeleteTargetMessageIds] = useState<
    string[]
  >([]);
  const [deleteTargetMediaGroupId, setDeleteTargetMediaGroupId] = useState<
    string | null
  >(null);
  const [showAllGroupReactions, setShowAllGroupReactions] = useState(false);
  const [isMediaArchiveOpen, setIsMediaArchiveOpen] = useState(false);
  const [mediaArchiveFailure, setMediaArchiveFailure] = useState("");
  const [mediaArchiveProgress, setMediaArchiveProgress] =
    useState<MediaArchiveProgress | null>(null);
  const [mediaArchiveSaveAs, setMediaArchiveSaveAs] = useState(false);
  const isMediaArchiveRunning = useRef(false);

  const { mutateAsync: deleteMessage, isPending: isDeleting } =
    useDeleteMessage();
  const { mutate: saveReaction, isPending: isSavingReaction } =
    useSaveMessageReaction(currentUserId, message.id);

  const quickReactions = suppliedQuickReactions ?? [
    "👍",
    "❤️",
    "😂",
    "😮",
    "🙏",
    "🔥",
  ];
  const { data: reactionData } = useMessageReactions(message.id, currentUserId);
  const reactionCounts = reactionData?.counts ?? {};
  const myReactions = reactionData?.myEmojis ?? [];

  const time = new Date(message.created_at).toLocaleTimeString(locale, {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
  const repliedMessage = message.reply_to_message;
  const stickerMediaUrl =
    message.sticker_url ||
    (/^https?:\/\//i.test(message.content)
      ? message.content
      : message.attachment_url);
  const t = useTranslations("screen.chat.MessageItem");
  const replyMediaGroupPreview = repliedMessage?.media_group_reply_preview;
  const replyMediaGroupLabel = replyMediaGroupPreview
    ? [
        replyMediaGroupPreview.photoCount > 0
          ? t("replyMedia.photos", {
              count: replyMediaGroupPreview.photoCount,
            })
          : null,
        replyMediaGroupPreview.videoCount > 0
          ? t("replyMedia.videos", {
              count: replyMediaGroupPreview.videoCount,
            })
          : null,
      ]
        .filter((part): part is string => !!part)
        .join(", ")
    : null;
  const isRead = !!message.read_at || message.status === "read";

  useEffect(() => {
    if (!isMine || process.env.NODE_ENV !== "development") return;
    console.debug("[read-receipt] message tick state", {
      messageId: message.id,
      readAt: message.read_at,
      deliveredAt: message.delivered_at,
      status: message.status,
      isRead,
    });
  }, [
    isMine,
    isRead,
    message.delivered_at,
    message.id,
    message.read_at,
    message.status,
  ]);

  const isDelivered =
    isRead || !!message.delivered_at || message.status === "delivered";

  const isMixedMediaGroup = Boolean(
    groupMessages?.some((item) => getMessageMediaKind(item) === "image") &&
    groupMessages?.some((item) => getMessageMediaKind(item) === "video"),
  );
  const isImageGroup =
    getMessageMediaKind(message) === "image" &&
    !!groupMessages &&
    groupMessages.length > 1 &&
    !isMixedMediaGroup;
  const isVideoGroup =
    getMessageMediaKind(message) === "video" &&
    !!groupMessages &&
    groupMessages.length > 1 &&
    !isMixedMediaGroup;
  const isMediaGroup = isImageGroup || isVideoGroup || isMixedMediaGroup;

  const downloadMediaGroup = useCallback(
    async (saveAs: boolean) => {
      if (!isMediaGroup || isMediaArchiveRunning.current) return;
      const attachments = groupMessages?.length ? groupMessages : [message];
      const archivePrefix = isImageGroup
        ? "talkhub-images"
        : isVideoGroup
          ? "talkhub-videos"
          : "talkhub-media";
      const filename = `${archivePrefix}-${message.media_group_id ?? message.id}.zip`;
      isMediaArchiveRunning.current = true;
      setMediaArchiveSaveAs(saveAs);
      setMediaArchiveFailure("");
      setMediaArchiveProgress({
        phase: "downloading",
        completedFiles: 0,
        totalFiles: attachments.length,
        currentFile: "",
        loadedBytes: 0,
        totalBytes: 0,
        percent: 0,
      });
      setIsMediaArchiveOpen(true);

      try {
        // Invoke the picker from the menu click before awaiting network work.
        const handlePromise = saveAs ? requestSaveFileHandle(filename) : null;
        const fileHandle = handlePromise ? await handlePromise : null;
        const archive = await createMediaGroupArchive(
          attachments,
          setMediaArchiveProgress,
        );

        if (saveAs) {
          await saveBlobAs(
            archive,
            filename,
            fileHandle ? Promise.resolve(fileHandle) : null,
          );
        } else {
          downloadBlob(archive, filename);
        }

        setIsMediaArchiveOpen(false);
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") {
          setIsMediaArchiveOpen(false);
          return;
        }

        const errorMessage =
          error instanceof Error
            ? error.message
            : "Unable to download this media group. Please try again.";
        setMediaArchiveFailure(errorMessage);
        toast.error(errorMessage);
      } finally {
        isMediaArchiveRunning.current = false;
      }
    },
    [groupMessages, isImageGroup, isMediaGroup, isVideoGroup, message],
  );

  const isDeleted = message.is_deleted_for_everyone || message.deleted_for_me;

  const handleReaction = (emoji: string) => {
    if (isSavingReaction) return;

    saveReaction({
      messageId: message.id,
      conversationId: message.conversation_id,
      emoji,
      remove: myReactions.includes(emoji),
    });
  };

  const handleEdit = () => {
    if (!isMine || message.message_type !== "text") return;

    onEditRequest?.(message);
  };

  const handleOpenDeleteModal = (messageIds?: string[]) => {
    setDeleteError("");
    const isDeletingWholeGroup =
      messageIds === undefined &&
      ["image", "video"].includes(message.message_type || "") &&
      Boolean(message.media_group_id);
    setDeleteTargetMessageIds(
      messageIds ??
        (isDeletingWholeGroup && groupMessages?.length
          ? groupMessages.map((groupMessage) => groupMessage.id)
          : [message.id]),
    );
    setDeleteTargetMediaGroupId(
      isDeletingWholeGroup ? (message.media_group_id ?? null) : null,
    );
    setIsDeleteModalOpen(true);
  };

  const handleDelete = async (deleteForEveryone: boolean) => {
    if (isDeleting) return;

    try {
      setDeleteError("");

      await deleteMessage({
        messageId: message.id,
        messageIds: deleteTargetMessageIds,
        mediaGroupId: deleteTargetMediaGroupId,
        conversationId: message.conversation_id,
        deleteForEveryone,
      });

      setIsDeleteModalOpen(false);
      setDeleteTargetMessageIds([]);
      setDeleteTargetMediaGroupId(null);
    } catch (error) {
      console.error("Message deletion failed:", error);

      setDeleteError(
        error instanceof Error
          ? error.message
          : "Unable to delete this message.",
      );
    }
  };

  if (message.is_system) {
    return (
      <div className="flex w-full justify-center py-2">
        <div className="max-w-[85%] rounded-md px-4 py-2 text-center bg-white text-xs text-muted-foreground">
          {message.content}
        </div>
      </div>
    );
  }

  return (
    <div
      className={`group flex w-full min-w-0 ${
        isMine ? "justify-end" : "justify-start"
      }`}
    >
      <div className="relative w-fit min-w-30 max-w-[75%]">
        {isGroup && !isMine && (
          <p className="mb-1 px-2 text-xs font-semibold text-chart-4">
            {message.sender_profile?.full_name ||
              message.sender_profile?.username ||
              "Unknown member"}
          </p>
        )}
        {/* Message context menu */}
        <MessageContextMenu
          isMine={isMine}
          message={message}
          onEdit={handleEdit}
          onReact={handleReaction}
          isMediaGroup={isMediaGroup}
          quickReactions={quickReactions}
          onReply={() => onReply(message)}
          onDelete={handleOpenDeleteModal}
          onForward={() =>
            onForward(message, isMediaGroup ? groupMessages : undefined)
          }
          onDownloadGroup={() => downloadMediaGroup(false)}
          onDownloadGroupAs={() => downloadMediaGroup(true)}
        />
        {/* )} */}

        {/* Message bubble */}
        <div
          className={`relative shadow-sm ${
            isMine
              ? "bg-chart-4 text-primary-foreground"
              : "bg-conversation-item-bg text-foreground"
          } ${
            ["image", "video", "audio", "sticker"].includes(
              message.message_type || "",
            )
              ? isMediaGroup
                ? "px-1 py-1 rounded-[12px]"
                : "px-1 pb-2 pt-1 rounded-[12px]"
              : "px-4 py-2.5 rounded-[18px]"
          }`}
        >
          {/* Group sender name */}

          {isDeleted ? (
            <div
              className={`flex items-center gap-2 px-3 py-2 text-sm italic ${
                isMine ? "text-white" : "text-black"
              }`}
            >
              <Ban size={15} />

              <span>
                {message.is_deleted_for_everyone
                  ? t("thisMessageWasDeleted")
                  : t("youDeletedThisMessage")}
              </span>
            </div>
          ) : (
            <>
              {message.reply_to_message && (
                <button
                  type="button"
                  onClick={() => {
                    document
                      .getElementById(`message-${message.reply_to_message!.id}`)
                      ?.scrollIntoView({ behavior: "smooth", block: "center" });
                  }}
                  className={`mb-2 flex w-full cursor-pointer items-center gap-2 overflow-hidden rounded-md border-l-4 px-3 py-2 text-left ${
                    isMine
                      ? "border-white/70 bg-chart-0"
                      : "border-chart-4 bg-background/70"
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <p
                      className={`truncate text-xs font-semibold ${
                        isMine ? "text-white" : "text-chart-4"
                      }`}
                    >
                      {message.reply_to_message.sender_profile?.full_name ||
                        message.reply_to_message.sender_profile?.username ||
                        "Unknown user"}
                    </p>

                    <p
                      className={`truncate text-xs ${
                        isMine ? "text-white/80" : "text-muted-foreground"
                      }`}
                    >
                      {replyMediaGroupLabel ??
                        (message.reply_to_message.message_type === "image"
                          ? "Photo"
                          : message.reply_to_message.message_type === "video"
                            ? "Video"
                            : message.reply_to_message.message_type === "sticker"
                              ? "Sticker"
                              : message.reply_to_message.content ||
                                "Attachment")}
                    </p>
                  </div>

                  {replyMediaGroupPreview ? (
                    <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded bg-black">
                      {replyMediaGroupPreview.thumbnailUrl &&
                        (replyMediaGroupPreview.thumbnailType === "image" ? (
                          <Image
                            src={replyMediaGroupPreview.thumbnailUrl}
                            alt=""
                            height={48}
                            width={48}
                            className="h-12 w-12 object-cover"
                          />
                        ) : (
                          <video
                            src={replyMediaGroupPreview.thumbnailUrl}
                            preload="metadata"
                            muted
                            aria-hidden="true"
                            className="h-12 w-12 object-cover"
                          />
                        ))}
                      {replyMediaGroupPreview.thumbnailType === "video" && (
                        <span className="absolute inset-0 flex items-center justify-center text-xs text-white">
                          ▶
                        </span>
                      )}
                    </div>
                  ) : null}

                  {/* Replied image preview */}
                  {!replyMediaGroupPreview &&
                    message.reply_to_message.message_type === "image" && (
                    <div className="h-12 w-12 shrink-0 overflow-hidden rounded">
                      {repliedMessage?.message_type === "image" &&
                        repliedMessage.attachment_url && (
                          <Image
                            src={repliedMessage.attachment_url}
                            alt="Replied image"
                            height={48}
                            width={48}
                            className="h-12 w-12 shrink-0 rounded object-cover"
                          />
                        )}
                    </div>
                    )}

                  {/* Replied video preview */}
                  {!replyMediaGroupPreview &&
                    message.reply_to_message.message_type === "video" && (
                    <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded bg-black">
                      {repliedMessage?.message_type === "video" &&
                        repliedMessage.attachment_url && (
                          <video
                            src={repliedMessage.attachment_url}
                            preload="metadata"
                            muted
                            className="h-full w-full object-cover"
                            aria-label="Replied video preview"
                          />
                        )}
                      <span className="absolute inset-0 flex items-center justify-center text-xs text-white">
                        ▶
                      </span>
                    </div>
                    )}

                  {/* Replied sticker preview */}
                  {message.reply_to_message.message_type === "sticker" && (
                    <div className="h-12 w-12 shrink-0 overflow-hidden rounded">
                      {repliedMessage?.message_type === "sticker" &&
                        (repliedMessage.sticker_url ||
                          repliedMessage.content) && (
                          <Image
                            src={
                              repliedMessage.sticker_url ||
                              repliedMessage.content
                            }
                            height={48}
                            width={48}
                            alt="Replied sticker"
                            className="h-12 w-12 shrink-0 rounded object-contain"
                          />
                        )}
                    </div>
                  )}
                </button>
              )}
              {message.forwarded_from_id && (
                <p className="mb-1 text-xs italic opacity-70">Forwarded</p>
              )}
              {/* Image message */}
              {getMessageMediaKind(message) === "image" &&
                !isMixedMediaGroup && (
                  <MessageImageGallery
                    isMine={isMine}
                    message={message}
                    groupMessages={groupMessages}
                    onRequestDeleteImage={(imageId) =>
                      handleOpenDeleteModal([imageId])
                    }
                  />
                )}
              {(message.message_type === "sticker" ||
                message.message_type === "gif") && (
                <div className="max-w-[220px]">
                  {stickerMediaUrl || message.attachment_path ? (
                    <MessageStickerPreview
                      message={message}
                      source={stickerMediaUrl || ""}
                    />
                  ) : (
                    <span className="text-sm text-muted-foreground">
                      {message.message_type === "gif" ? "GIF" : "Sticker"}
                    </span>
                  )}
                </div>
              )}
              {(message.message_type === "sticker" ||
                message.message_type === "gif") &&
                message.content &&
                message.content !== stickerMediaUrl && (
                  <MessageTextContent message={message} isMine={isMine} />
                )}

              {isMixedMediaGroup && (
                <MessageMixedMediaGallery
                  groupMessages={groupMessages ?? [message]}
                  isMine={isMine}
                  onRequestDeleteAttachment={(attachmentId) =>
                    handleOpenDeleteModal([attachmentId])
                  }
                  onVideoFullscreenStart={onVideoFullscreenStart}
                />
              )}
              {getMessageMediaKind(message) === "video" &&
                !isMixedMediaGroup && (
                  <MessageVideoGallery
                    message={message}
                    groupMessages={groupMessages}
                    isMine={isMine}
                    onRequestDeleteAttachment={(attachmentId) =>
                      handleOpenDeleteModal([attachmentId])
                    }
                    onVideoFullscreenStart={onVideoFullscreenStart}
                  />
                )}
              {message.message_type === "audio" && (
                <MessageMediaPreview
                  message={message}
                  isMine={isMine}
                  onVideoFullscreenStart={onVideoFullscreenStart}
                />
              )}

              {/* File attachment */}
              <MessageAttachment message={message} isMine={isMine} />

              {/* Text message */}
              {message.message_type === "text" && (
                <MessageTextContent message={message} isMine={isMine} />
              )}
            </>
          )}

          {/* Timestamp and delivery/read status */}
          <div
            className={`mt-1 flex items-center justify-end gap-1 text-[11px] ${
              isMine ? "text-primary-foreground/80" : "text-muted-foreground"
            }`}
          >
            {message.edited_at && !isDeleted && (
              <span className="ml-1 text-[10px] opacity-70">
                ({t("edited")})
              </span>
            )}

            <span className={message.message_type === "image" ? "mr-2" : ""}>
              {time}
            </span>

            {!isDeleted &&
              isMine &&
              (isRead ? (
                <CheckCheck
                  size={15}
                  className="text-conversation-item-reads"
                  strokeWidth={2.5}
                />
              ) : isDelivered ? (
                <CheckCheck
                  size={15}
                  className={
                    !isMine
                      ? "text-muted-foreground"
                      : "text-primary-foreground/80"
                  }
                  strokeWidth={2.5}
                />
              ) : (
                <Check
                  size={15}
                  className={
                    isImageGroup
                      ? "text-muted-foreground"
                      : "text-primary-foreground/80"
                  }
                  strokeWidth={2.5}
                />
              ))}
          </div>
        </div>

        {/* Reactions */}
        {Object.keys(reactionCounts).length > 0 && (
          <div className="mt-1 flex items-center gap-1">
            {Object.entries(reactionCounts)
              .slice(0, isGroup && !showAllGroupReactions ? 3 : undefined)
              .map(([emoji, count]) => (
                <button
                  key={`${message.id}-${emoji}`}
                  type="button"
                  aria-label={`${count} reactions with ${emoji}`}
                  aria-pressed={myReactions.includes(emoji)}
                  disabled={isSavingReaction}
                  onClick={() => handleReaction(emoji)}
                  className={`flex cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 text-xs shadow-sm transition hover:bg-accent disabled:cursor-wait ${
                    myReactions.includes(emoji)
                      ? "border-chart-4 bg-chart-4/10 text-chart-4"
                      : "border-border bg-background"
                  }`}
                >
                  <span>{emoji}</span>
                  {count > 1 && <span>{count}</span>}
                </button>
              ))}
            {isGroup &&
              !showAllGroupReactions &&
              Object.keys(reactionCounts).length > 3 && (
                <button
                  type="button"
                  aria-label={`Show ${Object.keys(reactionCounts).length - 3} more reactions`}
                  onClick={() => setShowAllGroupReactions(true)}
                  className="flex cursor-pointer items-center rounded-full border border-border bg-background px-2 py-0.5 text-xs text-muted-foreground shadow-sm transition hover:bg-accent"
                >
                  +{Object.keys(reactionCounts).length - 3}
                </button>
              )}
          </div>
        )}

        {/* Replies */}
        {message.reply_count ? (
          <div className="mt-1.5 flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground">
            <span className="text-[13px]">↳</span>
            <span>{t("replies", { count: message.reply_count })}</span>
          </div>
        ) : null}
      </div>

      {/* Delete confirmation modal */}
      <DeleteMessageModal
        isMine={isMine}
        isDeleting={isDeleting}
        onDelete={handleDelete}
        deleteError={deleteError}
        isOpen={isDeleteModalOpen}
        onClose={() => setIsDeleteModalOpen(false)}
      />
      {isMediaArchiveOpen &&
        mediaArchiveProgress &&
        createPortal(
          <div className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/45 px-4">
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby={`media-archive-title-${message.id}`}
              className="w-full max-w-sm rounded-xl border border-border bg-background p-5 shadow-xl"
            >
              <div className="flex items-center gap-3">
                {mediaArchiveFailure ? (
                  <Download className="size-5 text-destructive" />
                ) : (
                  <Loader2 className="size-5 animate-spin text-primary" />
                )}
                <h2
                  id={`media-archive-title-${message.id}`}
                  className="text-base font-semibold text-foreground"
                >
                  {mediaArchiveFailure
                    ? t("mediaGroupDownloadFailed")
                    : t("downloadingMedia")}
                </h2>
              </div>

              <p className="mt-4 text-sm text-muted-foreground">
                {mediaArchiveFailure
                  ? mediaArchiveFailure
                  : mediaArchiveProgress.phase === "zipping"
                    ? t("preparingMediaArchive")
                    : t("mediaFilesProgress", {
                        completed: mediaArchiveProgress.completedFiles,
                        total: mediaArchiveProgress.totalFiles,
                      })}
              </p>

              {!mediaArchiveFailure && mediaArchiveProgress.currentFile && (
                <p className="mt-1 truncate text-xs text-muted-foreground">
                  {mediaArchiveProgress.currentFile}
                </p>
              )}

              <div className="mt-4 h-2 overflow-hidden rounded-full bg-muted">
                <div
                  role="progressbar"
                  aria-label={t("downloadingMedia")}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(mediaArchiveProgress.percent)}
                  className="h-full rounded-full bg-primary transition-[width] duration-150"
                  style={{
                    width: `${Math.max(0, Math.min(100, mediaArchiveProgress.percent))}%`,
                  }}
                />
              </div>
              <p className="mt-2 text-right text-xs text-muted-foreground">
                {Math.round(mediaArchiveProgress.percent)}%
              </p>

              {mediaArchiveFailure && (
                <div className="mt-5 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setIsMediaArchiveOpen(false)}
                    className="rounded-lg border border-border px-3 py-2 text-sm text-foreground hover:bg-accent"
                  >
                    {t("close")}
                  </button>
                  <button
                    type="button"
                    onClick={() => void downloadMediaGroup(mediaArchiveSaveAs)}
                    className="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
                  >
                    {t("retry")}
                  </button>
                </div>
              )}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
