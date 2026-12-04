"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Film,
  Loader2,
  Play,
  Trash2,
  X,
} from "lucide-react";
import type { ChatMessage } from "@/src/types";
import MessageVideoGallery from "./MessageVideoGallery";
import { getDownloadedVideoUrl } from "./videoDownload";
import { refreshAttachmentUrl } from "./attachmentDownload";
import {
  getAttachmentAvailabilityKey,
  markAttachmentUnavailable,
  useUnavailableAttachments,
} from "@/src/utils/attachmentAvailability";
import { getVideoThumbnail } from "./videoThumbnail";
import {
  downloadMediaForViewing,
  getAttachmentMediaKey,
  getMediaDownloadState,
  hydrateDownloadedMedia,
  useAttachmentMediaStates,
} from "./mediaDownload";

type Props = {
  isMine: boolean;
  groupMessages: ChatMessage[];
  onVideoFullscreenStart?: () => void;
  onRequestDeleteAttachment?: (attachmentId: string) => void;
};

function mediaKind(item: ChatMessage): "image" | "video" | null {
  const mimeType = item.attachment_type?.split(";")[0]?.trim().toLowerCase();
  if (item.message_type === "video" || mimeType?.startsWith("video/"))
    return "video";
  if (item.message_type === "image" || mimeType?.startsWith("image/"))
    return "image";
  return null;
}

function videoKey(item: ChatMessage) {
  return item.attachment_path || item.id;
}

export default function MessageMixedMediaGallery({
  isMine,
  groupMessages,
  onVideoFullscreenStart,
  onRequestDeleteAttachment,
}: Props) {
  const t = useTranslations("screen.chat.MessageItem");
  const candidateItems = useMemo(
    () => groupMessages.filter((item) => mediaKind(item) !== null),
    [groupMessages],
  );
  const unavailableAttachments = useUnavailableAttachments(
    candidateItems.map(getAttachmentAvailabilityKey),
  );
  const items = useMemo(
    () =>
      candidateItems.filter(
        (item) =>
          !unavailableAttachments.has(getAttachmentAvailabilityKey(item)) &&
          Boolean(item.attachment_path || item.attachment_url),
      ),
    [candidateItems, unavailableAttachments],
  );
  const groupCaption =
    candidateItems.find((item) => item.content?.trim())?.content ?? "";
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const mediaStates = useAttachmentMediaStates(
    items.map(getAttachmentMediaKey),
  );
  const [videoThumbnailUrls, setVideoThumbnailUrls] = useState<
    Record<string, string>
  >({});
  const [imageUrls, setImageUrls] = useState<Record<string, string>>({});
  const imageRefreshAttempts = useRef(new Set<string>());
  const currentActiveIndex =
    activeIndex === null || items.length === 0
      ? null
      : Math.min(activeIndex, items.length - 1);
  const activeItem =
    currentActiveIndex === null ? null : items[currentActiveIndex];
  const caption = groupCaption;
  void mediaStates;

  const downloadItem = async (item: ChatMessage) => {
    await downloadMediaForViewing(
      getAttachmentMediaKey(item),
      imageUrls[item.id] || item.attachment_url || null,
      item.attachment_name || (mediaKind(item) === "video" ? "video" : "image"),
      item.attachment_size ?? 0,
    ).catch((error) => console.error("Media download failed:", error));
  };

  useEffect(() => {
    let cancelled = false;
    void Promise.all(
      items.map(async (item) => {
        hydrateDownloadedMedia(getAttachmentMediaKey(item));
        if (mediaKind(item) === "video") {
          const localUrl = await getDownloadedVideoUrl(videoKey(item));
          let sourceUrl = item.attachment_url || localUrl;
          let thumbnail = sourceUrl
            ? await getVideoThumbnail(videoKey(item), sourceUrl)
            : null;
          if (!thumbnail && item.attachment_path && !cancelled) {
            try {
              sourceUrl = await refreshAttachmentUrl(item.attachment_path);
              thumbnail = await getVideoThumbnail(videoKey(item), sourceUrl);
            } catch {
              // A video with no decodable frame uses the video icon fallback.
              if (item.attachment_path) {
                markAttachmentUnavailable(getAttachmentAvailabilityKey(item));
              }
            }
          }
          const generatedThumbnail = thumbnail;
          if (generatedThumbnail && !cancelled) {
            setVideoThumbnailUrls((current) => ({
              ...current,
              [item.id]: generatedThumbnail,
            }));
          }
        } else if (!item.attachment_url && item.attachment_path) {
          try {
            const url = await refreshAttachmentUrl(item.attachment_path);
            if (!cancelled)
              setImageUrls((current) => ({ ...current, [item.id]: url }));
          } catch (error) {
            console.error("Mixed media image URL refresh failed:", error);
            markAttachmentUnavailable(getAttachmentAvailabilityKey(item));
          }
        }
      }),
    );
    return () => {
      cancelled = true;
    };
  }, [items]);

  useEffect(() => {
    if (activeIndex === null) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setActiveIndex(null);
      if (event.key === "ArrowLeft")
        setActiveIndex((current) =>
          current === null ? null : (current + items.length - 1) % items.length,
        );
      if (event.key === "ArrowRight")
        setActiveIndex((current) =>
          current === null ? null : (current + 1) % items.length,
        );
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [activeIndex, items.length]);

  const move = (direction: -1 | 1) => {
    setActiveIndex((current) =>
      current === null
        ? null
        : (current + direction + items.length) % items.length,
    );
  };
  const visibleItems = items.slice(0, 4);

  if (items.length === 0) {
    return (
      <div>
        <p role="status" className="rounded-lg px-3 py-2 text-xs text-muted-foreground">
          {t("attachmentUnavailable")}
        </p>
        {groupCaption && <p className="whitespace-pre-wrap break-words px-3 pt-2 text-[14.5px] leading-[1.4]">{groupCaption}</p>}
      </div>
    );
  }

  return (
    <>
      <div
        className={`relative grid w-full max-w-[min(80vw,22rem)] gap-0.5 overflow-hidden rounded-xl bg-black ${items.length === 2 ? "aspect-[4/3] grid-cols-2" : items.length === 3 ? "aspect-[4/3] grid-cols-2 grid-rows-2" : "aspect-square grid-cols-2 grid-rows-2"}`}
      >
        {visibleItems.map((item, index) => {
          const kind = mediaKind(item);
          const itemState = getMediaDownloadState(getAttachmentMediaKey(item));
          const imageUrl =
            itemState.localUrl || imageUrls[item.id] || item.attachment_url;
          const videoUnlocked = isMine || itemState.status === "downloaded";
          return (
            <div
              role="button"
              tabIndex={0}
              key={item.id}
              onClick={() => setActiveIndex(index)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  setActiveIndex(index);
                }
              }}
              aria-label={
                kind === "video"
                  ? `Open video ${index + 1} of ${items.length}`
                  : `Open image ${index + 1} of ${items.length}`
              }
              className={`group relative min-h-0 min-w-0 cursor-pointer overflow-hidden bg-black ${items.length === 3 && index === 0 ? "row-span-2" : ""}`}
            >
              {kind === "image" ? (
                imageUrl ? (
                  <img
                    src={imageUrl}
                    alt={item.attachment_name || "Image"}
                    onError={() => {
                      if (!item.attachment_path || imageRefreshAttempts.current.has(item.id)) {
                        markAttachmentUnavailable(getAttachmentAvailabilityKey(item));
                        return;
                      }
                      imageRefreshAttempts.current.add(item.id);
                      void refreshAttachmentUrl(item.attachment_path)
                        .then((url) => setImageUrls((current) => ({ ...current, [item.id]: url })))
                        .catch(() => markAttachmentUnavailable(getAttachmentAvailabilityKey(item)));
                    }}
                    className={`h-full w-full object-cover transition-all ${videoUnlocked ? "" : "scale-105 blur-md brightness-50"}`}
                  />
                ) : (
                  <span className="flex h-full items-center justify-center text-xs text-white/70">
                    Image unavailable
                  </span>
                )
              ) : (
                <>
                  {videoThumbnailUrls[item.id] ? (
                    <img
                      src={videoThumbnailUrls[item.id]}
                      alt=""
                      className={`h-full w-full object-cover ${videoUnlocked ? "" : "scale-110 blur-xl brightness-50"}`}
                    />
                  ) : (
                    <span className="absolute inset-0 flex items-center justify-center bg-zinc-900 text-white/60">
                      <Film size={24} />
                    </span>
                  )}
                  {!videoUnlocked && (
                    <span className="absolute inset-0 bg-black/25" />
                  )}
                  <span className="absolute inset-0 flex items-center justify-center">
                    <span className="flex size-14 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-sm transition group-hover:bg-black/65">
                      <Play size={28} fill="currentColor" />
                    </span>
                  </span>
                </>
              )}
              {!videoUnlocked && (
                <button
                  type="button"
                  disabled={itemState.status === "downloading"}
                  onClick={(event) => {
                    event.stopPropagation();
                    void downloadItem(item);
                  }}
                  title={itemState.error || undefined}
                  aria-label={
                    itemState.status === "failed"
                      ? "Retry download"
                      : "Download attachment"
                  }
                  className="absolute bottom-2 left-1/2 z-10 cursor-pointer flex -translate-x-1/2 items-center gap-1 rounded-full bg-black/70 px-2.5 py-1.5 text-[11px] font-medium text-white backdrop-blur disabled:cursor-wait disabled:opacity-60"
                >
                  {itemState.status === "downloading" ? (
                    <Loader2 className="animate-spin" size={13} />
                  ) : (
                    <span className="flex items-center gap-1">
                      {/* <LockKeyhole size={12} /> */}
                      <Download size={13} />
                    </span>
                  )}
                  {itemState.status === "downloading"
                    ? `${itemState.total ? Math.min(100, Math.round((itemState.loaded / itemState.total) * 100)) : 0}%`
                    : itemState.status === "failed"
                      ? "Retry"
                      : "Download"}
                  {itemState.status === "downloading" && (
                    <span className="h-1 w-10 overflow-hidden rounded bg-white/30">
                      <span
                        className="block h-full bg-white"
                        style={{
                          width: `${itemState.total ? Math.min(100, (itemState.loaded / itemState.total) * 100) : 0}%`,
                        }}
                      />
                    </span>
                  )}
                </button>
              )}
              {index === 3 && items.length > 4 && (
                <span className="absolute inset-0 z-20 flex items-center justify-center bg-black/55 text-2xl font-semibold text-white">
                  +{items.length - 4}
                </span>
              )}
            </div>
          );
        })}
        <span className="pointer-events-none absolute bottom-2 right-2 z-30 rounded-full bg-black/60 px-2.5 py-1 text-xs font-semibold text-white">
          {items.length} items
        </span>
      </div>
      {caption && (
        <p className="whitespace-pre-wrap break-words px-3 pt-2 text-[14.5px] leading-[1.4]">
          {caption}
        </p>
      )}

      {activeItem && currentActiveIndex !== null && (
        <div
          className="fixed inset-0 z-[120] flex flex-col bg-black p-3 text-white sm:p-5"
          role="dialog"
          aria-modal="true"
          aria-label="Media gallery"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setActiveIndex(null);
          }}
        >
          <div className="flex shrink-0 items-center justify-between gap-3">
            <span className="text-sm font-medium">
              {currentActiveIndex + 1} / {items.length}
            </span>
            <div className="flex items-center gap-2">
              {onRequestDeleteAttachment && (
                <button
                  type="button"
                  onClick={() => onRequestDeleteAttachment(activeItem.id)}
                  className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-full bg-white/15 text-white transition hover:bg-destructive/80"
                  aria-label="Delete current attachment"
                  title="Delete current attachment"
                >
                  <Trash2 size={18} />
                </button>
              )}
              {!isMine &&
                getMediaDownloadState(getAttachmentMediaKey(activeItem))
                  .status !== "downloaded" && (
                  <button
                    type="button"
                    disabled={
                      getMediaDownloadState(getAttachmentMediaKey(activeItem))
                        .status === "downloading"
                    }
                    onClick={() => void downloadItem(activeItem)}
                    title={
                      getMediaDownloadState(getAttachmentMediaKey(activeItem))
                        .error || undefined
                    }
                    aria-label="Download current attachment"
                    className="flex h-10 cursor-pointer items-center gap-2 rounded-full bg-white/15 px-4 text-sm font-medium transition hover:bg-white/25 disabled:cursor-wait disabled:opacity-60"
                  >
                    {getMediaDownloadState(getAttachmentMediaKey(activeItem))
                      .status === "downloading" ? (
                      <Loader2 size={18} className="animate-spin" />
                    ) : (
                      <Download size={17} />
                    )}
                    {(() => {
                      const state = getMediaDownloadState(
                        getAttachmentMediaKey(activeItem),
                      );
                      if (state.status === "downloading")
                        return `${state.total ? Math.min(100, Math.round((state.loaded / state.total) * 100)) : 0}%`;
                      if (state.status === "failed") return "Retry download";
                      return "Download";
                    })()}
                  </button>
                )}
              <button
                type="button"
                onClick={() => setActiveIndex(null)}
                aria-label="Close gallery"
                className="flex size-10 cursor-pointer items-center justify-center rounded-full bg-white/15 hover:bg-white/25"
              >
                <X size={21} />
              </button>
            </div>
          </div>
          <div className="relative flex min-h-0 flex-1 items-center justify-center py-4">
            {mediaKind(activeItem) === "image" ? (
              getMediaDownloadState(getAttachmentMediaKey(activeItem))
                .localUrl ||
              imageUrls[activeItem.id] ||
              activeItem.attachment_url ? (
                <img
                  src={
                    getMediaDownloadState(getAttachmentMediaKey(activeItem))
                      .localUrl ||
                    imageUrls[activeItem.id] ||
                    activeItem.attachment_url ||
                    undefined
                  }
                  alt={activeItem.attachment_name || "Image"}
                  className={`max-h-[80vh] max-w-[88vw] object-contain transition-all ${!isMine && getMediaDownloadState(getAttachmentMediaKey(activeItem)).status !== "downloaded" ? "scale-105 blur-md brightness-50" : ""}`}
                />
              ) : (
                <p className="text-sm text-white/70">Image is unavailable.</p>
              )
            ) : (
              <MessageVideoGallery
                key={activeItem.id}
                message={activeItem}
                isMine={isMine}
                onVideoFullscreenStart={onVideoFullscreenStart}
                viewerMode
              />
            )}
            {items.length > 1 && (
              <button
                type="button"
                onClick={() => move(-1)}
                aria-label="Previous item"
                className="absolute left-1 z-10 flex size-10 cursor-pointer items-center justify-center rounded-full bg-white/15 hover:bg-white/25"
              >
                <ChevronLeft size={26} />
              </button>
            )}
            {items.length > 1 && (
              <button
                type="button"
                onClick={() => move(1)}
                aria-label="Next item"
                className="absolute right-1 z-10 flex cursor-pointer size-10 items-center justify-center rounded-full bg-white/15 hover:bg-white/25"
              >
                <ChevronRight size={26} />
              </button>
            )}
          </div>
          <div className="flex shrink-0 justify-center gap-2 overflow-x-auto pb-1">
            {items.map((item, index) => (
              <button
                type="button"
                key={item.id}
                onClick={() => setActiveIndex(index)}
                aria-label={`Show item ${index + 1}`}
                className={`relative flex h-12 w-12 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-md border-2 ${currentActiveIndex === index ? "border-white" : "border-transparent opacity-60 hover:opacity-100"}`}
              >
                {mediaKind(item) === "image" ? (
                  getMediaDownloadState(getAttachmentMediaKey(item)).localUrl ||
                  imageUrls[item.id] ||
                  item.attachment_url ? (
                    <img
                      src={
                        getMediaDownloadState(getAttachmentMediaKey(item))
                          .localUrl ||
                        imageUrls[item.id] ||
                        item.attachment_url!
                      }
                      alt=""
                      className={`h-full w-full object-cover ${!isMine && getMediaDownloadState(getAttachmentMediaKey(item)).status !== "downloaded" ? "scale-110 blur-sm" : ""}`}
                    />
                  ) : (
                    <span className="flex h-full w-full items-center justify-center bg-zinc-900 text-xs text-white/70">
                      Image unavailable
                    </span>
                  )
                ) : (
                  <span className="relative flex h-full w-full items-center justify-center overflow-hidden bg-zinc-900 text-white/70">
                    {videoThumbnailUrls[item.id] ? (
                      <img
                        src={videoThumbnailUrls[item.id]}
                        alt=""
                        className={`h-full w-full object-cover ${!isMine && getMediaDownloadState(getAttachmentMediaKey(item)).status !== "downloaded" ? "scale-110 blur-sm" : ""}`}
                      />
                    ) : (
                      <Film size={17} />
                    )}
                    <span className="absolute inset-0 flex items-center justify-center bg-black/25">
                      <Play size={16} fill="currentColor" />
                    </span>
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
