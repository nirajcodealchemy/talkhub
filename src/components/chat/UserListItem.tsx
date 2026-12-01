"use client";

import { useTranslations } from "next-intl";
import { UserListItemProps } from "@/src/types";
import { formatMessageTime } from "@/src/utils";
import {
  Check,
  Loader2,
  FileText,
  CheckCheck,
  Image as ImageIcon,
  Mic,
  Video,
  Film,
  Tag,
} from "lucide-react";
import Avatar from "../common/Avatar";

export default function UserListItem({
  user,
  onClick,
  lastMessage,
  isCurrentUser,
  lastMessageAt,
  currentUserId,
  unreadCount = 0,
  lastMessageType,
  isOpening = false,
  lastMessageReadAt,
  lastMessageSenderId,
  lastMessageDeliveredAt,
  isDeletedForMe = false,
  isDeletedForEveryone = false,
}: UserListItemProps) {
  const t = useTranslations("screen.UserListItem");

  const name = user.full_name || user.username || t("defaultUser");

  const isOwnMessage = !!currentUserId && lastMessageSenderId === currentUserId;

  const renderMessageStatus = () => {
    if (!isOwnMessage) return null;

    if (lastMessageReadAt) {
      return (
        <CheckCheck
          size={15}
          className="shrink-0 text-conversation-item-reads"
        />
      );
    }

    if (lastMessageDeliveredAt) {
      return <CheckCheck size={15} className="shrink-0 text-grey-400" />;
    }

    return <Check size={15} className="shrink-0 text-grey-400" />;
  };

  const renderLastMessage = () => {
    // Deleted messages
    if (isDeletedForEveryone) {
      return t("deletedMessagePlaceholder");
    }

    if (isDeletedForMe) {
      return t("youDeletedMessage");
    }

    // Image message
    if (lastMessageType === "image" || lastMessage?.startsWith("[Image]")) {
      return (
        <span className="flex items-center gap-1">
          <ImageIcon size={13} className="shrink-0" />
          <span>{t("image")}</span>
        </span>
      );
    }

    // File message
    if (lastMessageType === "file") {
      return (
        <span className="flex items-center gap-1">
          <FileText size={13} className="shrink-0" />
          <span>{t("document")}</span>
        </span>
      );
    }

    if (lastMessageType === "video") {
      return (
        <span className="flex items-center gap-1">
          <Video size={13} className="shrink-0" />
          <span>Video</span>
        </span>
      );
    }

    if (lastMessageType === "audio") {
      return (
        <span className="flex items-center gap-1">
          <Mic size={13} className="shrink-0" />
          <span>Voice message</span>
        </span>
      );
    }

    // Keep sticker and GIF previews compact and media-free.
    if (lastMessageType === "sticker" || lastMessageType === "gif") {
      const mediaLabel = lastMessageType === "gif" ? "GIF" : "Sticker";

      return (
        <span className="inline-flex max-w-full items-center gap-1">
          {lastMessageType === "gif" ? (
            <Film size={13} className="shrink-0" />
          ) : (
            <Tag size={13} className="shrink-0" />
          )}
          <span className="truncate">{mediaLabel}</span>
        </span>
      );
    }

    // Normal text message
    if (lastMessage) {
      return lastMessage;
    }

    return user.username ? `@${user.username}` : "";
  };

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={isCurrentUser || isOpening}
      className="flex h-17 w-full cursor-pointer items-center gap-3 bg-background px-4 text-left transition-colors hover:bg-muted disabled:cursor-default disabled:hover:bg-background"
    >
      <div className="relative h-12 w-12 shrink-0">
        <Avatar
          src={user.avatar_url}
          name={name}
          size={48}
          className="h-12 w-12"
        />
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <h3 className="truncate text-[15px] font-semibold text-foreground">
            {name}
          </h3>

          {lastMessageAt && (
            <span className="shrink-0 text-[11px] text-muted-foreground">
              {formatMessageTime(lastMessageAt)}
            </span>
          )}
        </div>

        <div className="mt-1 flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-1 text-muted-foreground">
            {renderMessageStatus()}

            <p className="truncate text-[12px]">{renderLastMessage()}</p>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {unreadCount > 0 && (
              <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-chart-4 px-1.5 text-[11px] font-semibold text-primary-foreground">
                {unreadCount > 99 ? "99+" : unreadCount}
              </span>
            )}

            {isOpening && (
              <Loader2 size={15} className="animate-spin text-chart-4" />
            )}
          </div>
        </div>
      </div>
    </button>
  );
}
