"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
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
import MessageMediaPreview from "./MessageMediaPreview";
import { refreshAttachmentUrl } from "./attachmentDownload";
import {
  downloadVideoForPlayback,
  getDownloadedVideoUrl,
} from "./videoDownload";
import { getVideoThumbnail } from "./videoThumbnail";
import {
  getAttachmentMediaKey,
  getMediaDownloadState,
  hydrateDownloadedMedia,
  useAttachmentMediaStates,
} from "./mediaDownload";
import { getVideoPreviewStyle } from "./videoPreviewLayout";
import {
  getAttachmentAvailabilityKey,
  markAttachmentUnavailable,
  useUnavailableAttachments,
} from "@/src/utils/attachmentAvailability";

type Props = {
  isMine: boolean;
  message: ChatMessage;
  groupMessages?: ChatMessage[];
  viewerMode?: boolean;
  onVideoFullscreenStart?: () => void;
  onRequestDeleteAttachment?: (attachmentId: string) => void;
};

function getVideoKey(message: ChatMessage) {
  return message.attachment_path || message.id;
}

function isVideoAttachment(message: ChatMessage) {
  return (
    message.message_type === "video" ||
    message.attachment_type
      ?.split(";")[0]
      ?.trim()
      .toLowerCase()
      .startsWith("video/") === true
  );
}

function formatBytes(bytes: number) {
  if (!bytes) return "";
  return bytes < 1024 * 1024
    ? `${(bytes / 1024).toFixed(0)} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function MessageVideoGallery({
  isMine,
  message,
  groupMessages,
  viewerMode = false,
  onVideoFullscreenStart,
  onRequestDeleteAttachment,
}: Props) {
  const t = useTranslations("screen.chat.MessageItem");
  const candidateVideos = useMemo(() => {
    const groupedVideos = groupMessages?.filter(isVideoAttachment) ?? [];
    return groupedVideos.length > 1 ? groupedVideos : [message];
  }, [groupMessages, message]);
  const unavailableAttachments = useUnavailableAttachments(
    candidateVideos.map(getAttachmentAvailabilityKey),
  );
  const videos = useMemo(
    () =>
      candidateVideos.filter(
        (video) =>
          !unavailableAttachments.has(getAttachmentAvailabilityKey(video)) &&
          Boolean(video.attachment_path || video.attachment_url),
      ),
    [candidateVideos, unavailableAttachments],
  );
  const groupCaption =
    candidateVideos.find((video) => video.content?.trim())?.content ?? "";
  const isGroup = videos.length > 1;
  const mediaStates = useAttachmentMediaStates(
    videos.map(getAttachmentMediaKey),
  );
  const caption = groupCaption;
  const [downloadedUrls, setDownloadedUrls] = useState<Record<string, string>>(
    {},
  );
  void mediaStates;
  const [thumbnailUrls, setThumbnailUrls] = useState<Record<string, string>>(
    {},
  );
  const [sourceUrls, setSourceUrls] = useState<Record<string, string>>({});
  const [videoAspectRatios, setVideoAspectRatios] = useState<
    Record<string, number>
  >({});
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [progress, setProgress] = useState<
    Record<string, { loaded: number; total: number }>
  >({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [downloading, setDownloading] = useState<Set<string>>(new Set());

  useEffect(() => {
    let cancelled = false;
    void Promise.all(
      videos.map(async (video) => {
        const key = getVideoKey(video);
        hydrateDownloadedMedia(key);
        const localUrl = await getDownloadedVideoUrl(key);
        if (localUrl && !cancelled) {
          setDownloadedUrls((current) => ({
            ...current,
            [video.id]: localUrl,
          }));
        }
        let sourceUrl = video.attachment_url || localUrl;
        let thumbnail = sourceUrl
          ? await getVideoThumbnail(key, sourceUrl)
          : null;
        if (!thumbnail && video.attachment_path && !cancelled) {
          try {
            const freshUrl = await refreshAttachmentUrl(video.attachment_path);
            sourceUrl = freshUrl;
            if (!cancelled) {
              setSourceUrls((current) => ({
                ...current,
                [video.id]: freshUrl,
              }));
            }
            thumbnail = await getVideoThumbnail(key, freshUrl);
          } catch (error) {
            console.error("Video thumbnail generation failed:", error);
            markAttachmentUnavailable(getAttachmentAvailabilityKey(video));
          }
        }
        const generatedThumbnail = thumbnail;
        if (generatedThumbnail && !cancelled) {
          setThumbnailUrls((current) => ({
            ...current,
            [video.id]: generatedThumbnail,
          }));
        }
      }),
    );
    return () => {
      cancelled = true;
    };
  }, [videos]);

  const downloadVideo = useCallback(
    async (video: ChatMessage) => {
      const key = getVideoKey(video);
      if (downloading.has(video.id)) return;
      setDownloading((current) => new Set(current).add(video.id));
      setErrors((current) => ({ ...current, [video.id]: "" }));
      setProgress((current) => ({
        ...current,
        [video.id]: { loaded: 0, total: video.attachment_size ?? 0 },
      }));
      try {
        const localUrl = await downloadVideoForPlayback(
          key,
          sourceUrls[video.id] || video.attachment_url || null,
          video.attachment_name || "video",
          video.attachment_size ?? 0,
          (loaded, total) =>
            setProgress((current) => ({
              ...current,
              [video.id]: { loaded, total },
            })),
        );
        setDownloadedUrls((current) => ({ ...current, [video.id]: localUrl }));
      } catch (error) {
        setErrors((current) => ({
          ...current,
          [video.id]:
            error instanceof Error
              ? error.message
              : "Download failed. Try again.",
        }));
      } finally {
        setDownloading((current) => {
          const next = new Set(current);
          next.delete(video.id);
          return next;
        });
      }
    },
    [downloading, sourceUrls],
  );

  const moveVideo = useCallback(
    (direction: -1 | 1) => {
      setActiveIndex((current) =>
        current === null
          ? current
          : (current + direction + videos.length) % videos.length,
      );
    },
    [videos.length],
  );

  useEffect(() => {
    if (activeIndex === null) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setActiveIndex(null);
      if (event.key === "ArrowRight") moveVideo(1);
      if (event.key === "ArrowLeft") moveVideo(-1);
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [activeIndex, moveVideo]);

  if (videos.length === 0) {
    return <div>
      <p role="status" className="rounded-lg px-3 py-2 text-xs text-muted-foreground">{t("attachmentUnavailable")}</p>
      {groupCaption && <p className="whitespace-pre-wrap break-words px-3 pt-2 text-[14.5px] leading-[1.4]">{groupCaption}</p>}
    </div>;
  }

  const renderLocked = (
    video: ChatMessage,
    compact = false,
    showDownloadAction = true,
  ) => {
    const sharedState = getMediaDownloadState(getAttachmentMediaKey(video));
    const busy =
      sharedState.status === "downloading" || downloading.has(video.id);
    const currentProgress =
      sharedState.status === "downloading"
        ? { loaded: sharedState.loaded, total: sharedState.total }
        : progress[video.id];
    const percent = currentProgress?.total
      ? Math.min(
          100,
          Math.round((currentProgress.loaded / currentProgress.total) * 100),
        )
      : 0;
    return (
      <div className="relative flex h-full w-full items-center justify-center overflow-hidden bg-zinc-900">
        {thumbnailUrls[video.id] && (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            src={thumbnailUrls[video.id]}
            alt=""
            onLoad={(event) => {
              const { naturalWidth, naturalHeight } = event.currentTarget;
              if (!naturalWidth || !naturalHeight) return;
              const ratio = naturalWidth / naturalHeight;
              setVideoAspectRatios((current) =>
                current[video.id] === ratio
                  ? current
                  : { ...current, [video.id]: ratio },
              );
            }}
            className="absolute inset-0 h-full w-full scale-110 object-cover blur-xl brightness-50"
            aria-hidden="true"
          />
        )}
        <div className="absolute inset-0 bg-black/25" />
        <div className="relative z-10 flex flex-col items-center gap-2 px-3 text-center text-white">
          {busy ? (
            <Loader2 className="animate-spin" size={compact ? 20 : 28} />
          ) : showDownloadAction && !viewerMode ? (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                void downloadVideo(video);
              }}
              className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-black/55 px-4 py-2.5 text-sm font-semibold shadow-lg backdrop-blur-sm hover:bg-black/70"
              aria-label="Download video"
            >
              <Download size={compact ? 16 : 19} />{" "}
              {!busy && video.attachment_size && (
                <span className="text-xs text-white/75">
                  {formatBytes(video.attachment_size)}
                </span>
              )}
            </button>
          ) : null}
          {busy && <span className="text-xs">Downloading {percent}%</span>}
          {busy && (
            <div className="h-1.5 w-32 overflow-hidden rounded-full bg-white/30">
              <div
                className="h-full bg-white transition-[width]"
                style={{ width: `${percent}%` }}
              />
            </div>
          )}
          {/* {!busy && video.attachment_size && (
            <span className="text-xs text-white/75">
              {formatBytes(video.attachment_size)}
            </span>
          )} */}
          {(sharedState.status === "failed" || errors[video.id]) && (
            <span role="alert" className="text-xs text-red-200">
              {sharedState.error || errors[video.id]}{" "}
              <button
                type="button"
                onClick={() => void downloadVideo(video)}
                className="underline"
              >
                Retry
              </button>
            </span>
          )}
        </div>
      </div>
    );
  };

  if (!isGroup) {
    const video = videos[0];
    const localUrl =
      getMediaDownloadState(getAttachmentMediaKey(video)).localUrl ||
      downloadedUrls[video.id];
    if (isMine || localUrl) {
      return (
        <MessageMediaPreview
          key={video.id}
          message={{ ...video, message_type: "video" }}
          isMine={isMine}
          onVideoFullscreenStart={onVideoFullscreenStart}
          sourceUrl={localUrl}
          initialAspectRatio={videoAspectRatios[video.id]}
          viewerMode={viewerMode}
        />
      );
    }
    return (
      <div
        style={
          viewerMode
            ? undefined
            : getVideoPreviewStyle(videoAspectRatios[video.id])
        }
        className={`relative max-w-full overflow-hidden ${viewerMode ? "flex h-full max-h-[80vh] w-[min(88vw,80rem)] items-center justify-center" : "rounded-xl"}`}
        role="group"
      >
        {renderLocked(video)}
      </div>
    );
  }

  const visibleVideos = videos.slice(0, 4);
  const currentActiveIndex =
    activeIndex === null || videos.length === 0
      ? null
      : Math.min(activeIndex, videos.length - 1);
  const activeVideo =
    currentActiveIndex === null ? null : videos[currentActiveIndex];
  const activeLocalUrl = activeVideo
    ? getMediaDownloadState(getAttachmentMediaKey(activeVideo)).localUrl ||
      downloadedUrls[activeVideo.id]
    : undefined;

  return (
    <>
      <div
        className={`relative grid w-full max-w-[min(80vw,22rem)] gap-0.5 overflow-hidden rounded-xl bg-black ${videos.length === 2 ? "aspect-[4/3] grid-cols-2" : videos.length === 3 ? "aspect-[4/3] grid-cols-2 grid-rows-2" : "aspect-square grid-cols-2 grid-rows-2"}`}
      >
        {visibleVideos.map((video, index) => {
          return (
            <div
              role="button"
              tabIndex={0}
              key={video.id}
              onClick={() => setActiveIndex(index)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  setActiveIndex(index);
                }
              }}
              aria-label={`Open video ${index + 1} of ${videos.length}`}
              className={`group relative min-h-0 min-w-0 overflow-hidden bg-black ${videos.length === 3 && index === 0 ? "row-span-2" : ""}`}
            >
              {thumbnailUrls[video.id] ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={thumbnailUrls[video.id]}
                  alt=""
                  className={`h-full w-full object-cover cursor-pointer ${!isMine && getMediaDownloadState(getAttachmentMediaKey(video)).status !== "downloaded" ? "scale-110 blur-xl brightness-50" : ""}`}
                />
              ) : (
                <span className="absolute inset-0 bg-zinc-900" />
              )}
              {!isMine &&
                getMediaDownloadState(getAttachmentMediaKey(video)).status !==
                  "downloaded" && (
                  <span className="absolute inset-0 bg-black/20" />
                )}
              <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <span className="flex size-14 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-sm transition group-hover:bg-black/65">
                  <Play size={28} fill="currentColor" />
                </span>
              </span>

              {!isMine &&
                getMediaDownloadState(getAttachmentMediaKey(video)).status !==
                  "downloaded" && (
                  <button
                    type="button"
                    disabled={
                      getMediaDownloadState(getAttachmentMediaKey(video))
                        .status === "downloading"
                    }
                    onClick={(event) => {
                      event.stopPropagation();
                      void downloadVideo(video);
                    }}
                    title={
                      getMediaDownloadState(getAttachmentMediaKey(video))
                        .error || undefined
                    }
                    aria-label={
                      getMediaDownloadState(getAttachmentMediaKey(video))
                        .status === "failed"
                        ? "Retry video download"
                        : "Download video"
                    }
                    className="absolute bottom-2 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1 rounded-full bg-black/70 px-2 py-1 text-[10px] font-medium text-white backdrop-blur disabled:cursor-wait disabled:opacity-60"
                  >
                    {getMediaDownloadState(getAttachmentMediaKey(video))
                      .status === "downloading" ? (
                      <Loader2 className="animate-spin" size={12} />
                    ) : (
                      <Download size={12} />
                    )}
                    {(() => {
                      const state = getMediaDownloadState(
                        getAttachmentMediaKey(video),
                      );
                      return state.status === "downloading"
                        ? `${state.total ? Math.min(100, Math.round((state.loaded / state.total) * 100)) : 0}%`
                        : state.status === "failed"
                          ? "Retry"
                          : "Download";
                    })()}
                  </button>
                )}
              {index === 3 && videos.length > 4 && (
                <span className="absolute inset-0 z-20 flex items-center justify-center bg-black/55 text-2xl font-semibold text-white">
                  +{videos.length - 4}
                </span>
              )}
            </div>
          );
        })}
        <span className="pointer-events-none absolute bottom-2 right-2 z-30 rounded-full bg-black/60 px-2.5 py-1 text-xs font-semibold text-white">
          {videos.length} videos
        </span>
      </div>
      {caption && (
        <p className="whitespace-pre-wrap break-words px-3 pt-2 text-[14.5px] leading-[1.4]">
          {caption}
        </p>
      )}

      {activeVideo && (
        <div
          className="fixed inset-0 z-[120] flex flex-col bg-black p-3 text-white sm:p-5"
          role="dialog"
          aria-modal="true"
          aria-label="Video gallery"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setActiveIndex(null);
          }}
        >
          <div className="flex shrink-0 items-center justify-between gap-3">
            <span className="text-sm font-medium">
              {currentActiveIndex! + 1} / {videos.length}
            </span>
            <div className="flex items-center gap-2">
              {onRequestDeleteAttachment && (
                <button
                  type="button"
                  onClick={() => onRequestDeleteAttachment(activeVideo.id)}
                  className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-full bg-white/15 text-white transition hover:bg-destructive/80"
                  aria-label="Delete current video"
                  title="Delete current video"
                >
                  <Trash2 size={18} />
                </button>
              )}
              {!isMine &&
                getMediaDownloadState(getAttachmentMediaKey(activeVideo))
                  .status !== "downloaded" && (
                  <button
                    type="button"
                    disabled={
                      getMediaDownloadState(getAttachmentMediaKey(activeVideo))
                        .status === "downloading"
                    }
                    onClick={() => void downloadVideo(activeVideo)}
                    title={
                      getMediaDownloadState(getAttachmentMediaKey(activeVideo))
                        .error || undefined
                    }
                    aria-label="Download current video"
                    className="flex h-10 cursor-pointer items-center gap-2 rounded-full bg-white/15 px-4 text-sm font-medium transition hover:bg-white/25 disabled:cursor-wait disabled:opacity-60"
                  >
                    {getMediaDownloadState(getAttachmentMediaKey(activeVideo))
                      .status === "downloading" ? (
                      <Loader2 size={18} className="animate-spin" />
                    ) : (
                      <Download size={17} />
                    )}
                    {(() => {
                      const state = getMediaDownloadState(
                        getAttachmentMediaKey(activeVideo),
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
                aria-label="Close video gallery"
                className="flex size-10 cursor-pointer items-center justify-center rounded-full bg-white/15 hover:bg-white/25"
              >
                <X size={21} />
              </button>
            </div>
          </div>
          <div className="relative flex min-h-0 flex-1 items-center justify-center py-4">
            {activeLocalUrl || isMine ? (
              <MessageMediaPreview
                key={activeVideo.id}
                message={{ ...activeVideo, message_type: "video" }}
                isMine={isMine}
                onVideoFullscreenStart={onVideoFullscreenStart}
                sourceUrl={activeLocalUrl}
                viewerMode
              />
            ) : (
              <div className="h-full max-h-[75vh] w-full max-w-4xl">
                {renderLocked(activeVideo, false, false)}
              </div>
            )}
            {videos.length > 1 && (
              <button
                type="button"
                onClick={() => moveVideo(-1)}
                aria-label="Previous video"
                className="absolute cursor-pointer left-1 z-10 flex size-10 items-center justify-center rounded-full bg-white/15 hover:bg-white/25"
              >
                <ChevronLeft size={26} />
              </button>
            )}
            {videos.length > 1 && (
              <button
                type="button"
                onClick={() => moveVideo(1)}
                aria-label="Next video"
                className="absolute right-1 z-10 cursor-pointer flex size-10 items-center justify-center rounded-full bg-white/15 hover:bg-white/25"
              >
                <ChevronRight size={26} />
              </button>
            )}
          </div>
          <div className="flex shrink-0 justify-center gap-2 overflow-x-auto pb-1">
            {videos.map((video, index) => (
              <button
                type="button"
                key={video.id}
                onClick={() => setActiveIndex(index)}
                aria-label={`Show video ${index + 1}`}
                className={`relative h-14 w-14 cursor-pointer shrink-0 overflow-hidden rounded-md border-2 ${currentActiveIndex === index ? "border-white" : "border-transparent opacity-60 hover:opacity-100"}`}
              >
                {thumbnailUrls[video.id] ? (
                  <img
                    src={thumbnailUrls[video.id]}
                    alt=""
                    className={`h-full w-full object-cover ${!isMine && getMediaDownloadState(getAttachmentMediaKey(video)).status !== "downloaded" ? "scale-110 blur-sm" : ""}`}
                  />
                ) : (
                  <span className="flex h-full w-full items-center justify-center bg-zinc-800 text-white/70">
                    <Film size={17} />
                  </span>
                )}
                <span className="absolute inset-0 flex items-center justify-center bg-black/20 text-white">
                  <Play size={16} fill="currentColor" />
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
