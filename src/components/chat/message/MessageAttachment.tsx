"use client";

import { useLocale, useTranslations } from "next-intl";
import { formatFileSize } from "@/src/utils";
import { useEffect, useState } from "react";
import { Download, FileText, Loader2 } from "lucide-react";
import type { ChatAttachmentProps } from "@/src/types";
import {
  downloadAttachment,
  refreshAttachmentUrl,
} from "./attachmentDownload";
import { AttachmentUnavailableError } from "./attachmentDownload";
import {
  getAttachmentAvailabilityKey,
  markAttachmentUnavailable,
  useUnavailableAttachments,
} from "@/src/utils/attachmentAvailability";

export default function MessageAttachment({
  message,
  isMine,
}: ChatAttachmentProps) {
  const locale = useLocale();
  const t = useTranslations("screen.chat.MessageItem");
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState(false);
  const [refreshedAttachment, setRefreshedAttachment] = useState<{
    baseUrl: string | null;
    url: string;
  } | null>(null);
  const attachmentUrl =
    refreshedAttachment &&
    refreshedAttachment.baseUrl === (message.attachment_url ?? null)
      ? refreshedAttachment.url
      : message.attachment_url;
  const unavailableAttachments = useUnavailableAttachments([
    getAttachmentAvailabilityKey(message),
  ]);
  const isUnavailable = unavailableAttachments.has(
    getAttachmentAvailabilityKey(message),
  );
  const availabilityKey = getAttachmentAvailabilityKey(message);

  useEffect(() => {
    if (attachmentUrl || !message.attachment_path) return;
    void refreshAttachmentUrl(message.attachment_path)
      .then((url) =>
        setRefreshedAttachment({
          baseUrl: message.attachment_url ?? null,
          url,
        }),
      )
      .catch((error) => {
        console.error("Attachment preview URL refresh failed:", error);
        if (error instanceof Error && /attachment unavailable/i.test(error.message)) {
          markAttachmentUnavailable(availabilityKey);
        }
      });
  }, [attachmentUrl, availabilityKey, message.attachment_path, message.attachment_url]);

  if (message.message_type !== "file") {
    return null;
  }

  if (isUnavailable || (!attachmentUrl && !message.attachment_path)) {
    return (
      <p role="status" className="rounded-lg px-3 py-2 text-xs text-muted-foreground">
        {t("attachmentUnavailable")}
      </p>
    );
  }

  const fileName = message.attachment_name || message.content || "File";
  const fileExtension =
    message.attachment_name?.split(".").pop()?.toUpperCase() || "FILE";

  const fileDate = new Date(message.created_at).toLocaleDateString(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

  const handleDownload = async () => {
    if (isDownloading) return;
    setIsDownloading(true);
    setDownloadError(false);

    try {
      let url = attachmentUrl;
      if (!url && message.attachment_path) {
        url = await refreshAttachmentUrl(message.attachment_path);
        setRefreshedAttachment({
          baseUrl: message.attachment_url ?? null,
          url,
        });
      }
      if (!url) throw new Error("Attachment is unavailable.");

      try {
        await downloadAttachment(url, fileName);
      } catch (error) {
        if (!message.attachment_path) throw error;
        url = await refreshAttachmentUrl(message.attachment_path);
        setRefreshedAttachment({
          baseUrl: message.attachment_url ?? null,
          url,
        });
        await downloadAttachment(url, fileName);
      }
    } catch (error) {
      console.error("Attachment download failed:", error);
      if (
        error instanceof AttachmentUnavailableError ||
        (error instanceof Error && /attachment unavailable/i.test(error.message))
      ) {
        markAttachmentUnavailable(availabilityKey);
      }
      setDownloadError(true);
    } finally {
      setIsDownloading(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void handleDownload()}
        disabled={isDownloading}
        aria-label={t("download")}
        className={`flex w-[230px] max-w-full cursor-pointer items-center gap-3 rounded-xl p-2.5 text-left transition-colors disabled:cursor-wait ${
          isMine
            ? "bg-white/15 hover:bg-white/20"
            : "bg-background/80 hover:bg-background"
        }`}
      >
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-white">
          <FileText size={25} className="text-red-500" strokeWidth={2} />
        </div>

        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold">{fileName}</p>

          <p
            className={`mt-1 text-[10px] ${
              isMine ? "text-primary-foreground/75" : "text-muted-foreground"
            }`}
          >
            {fileDate}
            {message.attachment_size
              ? ` · ${formatFileSize(message.attachment_size)}`
              : ""}
            {` · ${fileExtension}`}
          </p>
        </div>

        {isDownloading ? (
          <Loader2
            size={17}
            className={`shrink-0 animate-spin ${isMine ? "text-primary-foreground/80" : "text-chart-4"}`}
          />
        ) : (
          <Download
            size={17}
            className={`shrink-0 ${
              isMine ? "text-primary-foreground/80" : "text-chart-4"
            }`}
          />
        )}
      </button>
      {downloadError && (
        <p role="alert" className="mt-1 text-xs text-destructive">
          {t("downloadError")}
        </p>
      )}
    </>
  );
}
