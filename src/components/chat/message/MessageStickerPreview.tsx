"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import type { ChatMessage } from "@/src/types/chat";
import { refreshAttachmentUrl } from "./attachmentDownload";

type Props = {
  message: ChatMessage;
  source: string;
};

export default function MessageStickerPreview({ message, source }: Props) {
  const [refreshed, setRefreshed] = useState<{
    baseUrl: string;
    url: string;
  } | null>(null);
  const url = refreshed?.baseUrl === source ? refreshed.url : source;
  const refreshAttemptedFor = useRef<string | null>(null);

  useEffect(() => {
    if (source || !message.attachment_path) return;
    void refreshAttachmentUrl(message.attachment_path)
      .then((refreshedUrl) => setRefreshed({ baseUrl: source, url: refreshedUrl }))
      .catch((error) => {
        console.error("Sticker preview URL refresh failed:", error);
      });
  }, [message.attachment_path, source]);

  const handleError = async () => {
    if (
      !message.attachment_path ||
      refreshAttemptedFor.current === url
    ) {
      return;
    }

    refreshAttemptedFor.current = url;
    try {
      const refreshedUrl = await refreshAttachmentUrl(message.attachment_path);
      setRefreshed({ baseUrl: source, url: refreshedUrl });
    } catch (error) {
      console.error("Sticker preview URL refresh failed:", error);
    }
  };

  if (!url) {
    return (
      <span className="text-sm text-muted-foreground">
        {message.message_type === "gif" ? "GIF" : "Sticker"}
      </span>
    );
  }

  return (
    <Image
      src={url}
      alt={message.message_type === "gif" ? "GIF" : "Sticker"}
      width={220}
      height={220}
      unoptimized
      onError={() => void handleError()}
      className="block h-auto max-h-[220px] w-auto max-w-full object-contain"
      loading="lazy"
    />
  );
}
