"use client";

import { useEffect, useRef, useState } from "react";
import type { ChatMessage } from "@/src/types/chat";
import { refreshAttachmentUrl } from "./attachmentDownload";
import { Loader2, CircleAlert } from "lucide-react";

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
  const [playbackError, setPlaybackError] = useState(false);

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
        setPlaybackError(true);
      });
  }, [message.attachment_path, message.attachment_url, url]);

  const handleMediaError = async () => {
    setPlaybackError(true);
    if (
      !message.attachment_path ||
      refreshAttemptedFor.current === (url ?? "")
    ) {
      return;
    }

    refreshAttemptedFor.current = url ?? "";
    try {
      const refreshedUrl = await refreshAttachmentUrl(message.attachment_path);
      setPlaybackError(false);
      setRefreshedAttachment({
        baseUrl: message.attachment_url ?? null,
        url: refreshedUrl,
      });
    } catch (error) {
      console.error("Media preview URL refresh failed:", error);
    }
  };

  if (!url) {
    return message.attachment_path && !playbackError ? (
      <div role="status" className="flex items-center gap-2 rounded-lg bg-black/5 px-3 py-2 text-xs text-muted-foreground">
        <Loader2 size={14} className="animate-spin" /> Loading media…
      </div>
    ) : <p role="alert" className="flex items-center gap-1 text-xs text-destructive"><CircleAlert size={14} /> Media unavailable.</p>;
  }

  return (
    <div>
      {message.message_type === "video" ? (
        <video
          key={url}
          src={url}
          controls
          preload="metadata"
          onError={() => void handleMediaError()}
          onLoadedMetadata={() => setPlaybackError(false)}
          className="max-h-80 max-w-full rounded-lg"
        />
      ) : (
        <audio
          key={url}
          src={url}
          controls
          preload="metadata"
          onError={() => void handleMediaError()}
          onLoadedMetadata={() => setPlaybackError(false)}
          className="w-[min(280px,65vw)] max-w-full"
        />
      )}
      {playbackError && <p role="alert" className="mt-1 text-xs text-destructive">Media playback failed. Try again or download the attachment.</p>}
    </div>
  );
}
