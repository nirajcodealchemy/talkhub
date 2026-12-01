"use client";

import { useEffect, useRef, useState } from "react";
import type { ChatMessage } from "@/src/types/chat";
import { refreshAttachmentUrl } from "./attachmentDownload";

type Props = {
  message: ChatMessage;
};

export default function MessageMediaPreview({ message }: Props) {
  const [refreshedAttachment, setRefreshedAttachment] = useState<{
    baseUrl: string | null;
    url: string;
  } | null>(null);
  const url =
    refreshedAttachment &&
    refreshedAttachment.baseUrl === (message.attachment_url ?? null)
      ? refreshedAttachment.url
      : message.attachment_url;
  const refreshAttemptedFor = useRef<string | null>(null);

  useEffect(() => {
    if (url || !message.attachment_path) return;
    refreshAttemptedFor.current = "";
    void refreshAttachmentUrl(message.attachment_path)
      .then((refreshedUrl) =>
        setRefreshedAttachment({
          baseUrl: message.attachment_url ?? null,
          url: refreshedUrl,
        }),
      )
      .catch((error) => {
        console.error("Media preview URL refresh failed:", error);
      });
  }, [message.attachment_path, message.attachment_url, url]);

  const handleMediaError = async () => {
    if (
      !message.attachment_path ||
      refreshAttemptedFor.current === (url ?? "")
    ) {
      return;
    }

    refreshAttemptedFor.current = url ?? "";
    try {
      const refreshedUrl = await refreshAttachmentUrl(message.attachment_path);
      setRefreshedAttachment({
        baseUrl: message.attachment_url ?? null,
        url: refreshedUrl,
      });
    } catch (error) {
      console.error("Media preview URL refresh failed:", error);
    }
  };

  if (!url) return null;

  return message.message_type === "video" ? (
    <video
      key={url}
      src={url}
      controls
      preload="metadata"
      onError={() => void handleMediaError()}
      className="max-h-80 max-w-full rounded-lg"
    />
  ) : (
    <audio
      key={url}
      src={url}
      controls
      preload="metadata"
      onError={() => void handleMediaError()}
      className="max-w-full"
    />
  );
}
