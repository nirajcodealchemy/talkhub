"use client";

import { useEffect, useRef, useState } from "react";
import type { ChatMessage } from "@/src/types/chat";
import { refreshAttachmentUrl } from "./attachmentDownload";
import {
  CircleAlert,
  Download,
  Loader2,
  Maximize,
  Pause,
  Play,
} from "lucide-react";

type Props = {
  message: ChatMessage;
  isMine: boolean;
  onVideoFullscreenStart?: () => void;
};

const formatTime = (seconds: number) => {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";

  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = Math.floor(seconds % 60);

  return `${minutes}:${remainingSeconds.toString().padStart(2, "0")}`;
};

export default function MessageMediaPreview({
  message,
  isMine,
  onVideoFullscreenStart,
}: Props) {
  const mediaRef = useRef<HTMLMediaElement | null>(null);

  const [refreshedAttachment, setRefreshedAttachment] = useState<{
    baseUrl: string | null;
    url: string;
  } | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [playbackError, setPlaybackError] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isVideoViewerOpen, setIsVideoViewerOpen] = useState(false);
  const url =
    refreshedAttachment &&
    refreshedAttachment.baseUrl === (message.attachment_url ?? null)
      ? refreshedAttachment.url
      : message.attachment_url;

  const isVideo = message.message_type === "video";

  useEffect(() => {
    if (url || !message.attachment_path) return;

    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setIsRefreshing(true);

    void refreshAttachmentUrl(message.attachment_path)
      .then((refreshedUrl) => {
        if (cancelled) return;

        setRefreshedAttachment({
          baseUrl: message.attachment_url ?? null,
          url: refreshedUrl,
        });
        setPlaybackError(false);
      })
      .catch((error) => {
        console.error("Media preview URL refresh failed:", error);
        if (!cancelled) setPlaybackError(true);
      })
      .finally(() => {
        if (!cancelled) setIsRefreshing(false);
      });

    return () => {
      cancelled = true;
    };
  }, [message.attachment_path, message.attachment_url, url]);

  const handleMediaError = async () => {
    setPlaybackError(true);

    if (!message.attachment_path || isRefreshing) return;

    setIsRefreshing(true);

    try {
      const refreshedUrl = await refreshAttachmentUrl(message.attachment_path);

      setRefreshedAttachment({
        baseUrl: message.attachment_url ?? null,
        url: refreshedUrl,
      });

      setPlaybackError(false);
    } catch (error) {
      console.error("Media URL refresh failed:", error);
    } finally {
      setIsRefreshing(false);
    }
  };

  const togglePlayback = async () => {
    const media = mediaRef.current;
    if (!media) return;

    if (media.paused) {
      try {
        await media.play();
      } catch (error) {
        console.error("Media playback failed:", error);
        setPlaybackError(true);
      }
    } else {
      media.pause();
    }
  };

  const handleDownload = () => {
    if (!url) return;
    const a = document.createElement("a");
    a.href = url;
    a.download = "";
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const openVideoFullscreen = async () => {
    onVideoFullscreenStart?.();

    const video = mediaRef.current;
    if (!video) return;

    try {
      if (video.requestFullscreen) {
        await video.requestFullscreen();
      } else {
        // Fallback for browsers that support fullscreen on the video element.
        const legacyVideo = video as HTMLVideoElement & {
          webkitEnterFullscreen?: () => void;
        };

        legacyVideo.webkitEnterFullscreen?.();
      }
    } catch (error) {
      console.error("Could not open fullscreen:", error);
    }
  };

  if (!url) {
    return (
      <div
        role={playbackError ? "alert" : "status"}
        className="flex items-center gap-2 rounded-lg bg-black/5 px-3 py-2 text-xs text-muted-foreground"
      >
        {isRefreshing && !playbackError ? (
          <>
            <Loader2 size={14} className="animate-spin" />
            Loading media…
          </>
        ) : (
          <>
            <CircleAlert size={14} />
            Media unavailable.
          </>
        )}
      </div>
    );
  }

  if (isVideo) {
    return (
      <>
        {/* Normal video preview in the chat */}
        <div className="group relative w-[min(360px,65vw)] max-w-full overflow-hidden rounded-xl bg-black">
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onVideoFullscreenStart?.();
              void openVideoFullscreen();
            }}
            aria-label="Open video fullscreen"
            className="absolute bottom-3 right-3 z-10 flex size-9 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80"
          >
            <Maximize size={18} />
          </button>
          <video
            ref={(node) => {
              mediaRef.current = node;
            }}
            key={url}
            src={url}
            controls={false}
            playsInline
            preload="metadata"
            onError={() => void handleMediaError()}
            onLoadedMetadata={(event) => {
              setDuration(event.currentTarget.duration || 0);
              setPlaybackError(false);
            }}
            onTimeUpdate={(event) =>
              setCurrentTime(event.currentTarget.currentTime)
            }
            onPlay={() => setIsPlaying(true)}
            onPause={() => setIsPlaying(false)}
            onEnded={() => setIsPlaying(false)}
            className="block max-h-80 w-full object-contain"
          />

          {/* Play button when paused */}
          {!isPlaying && (
            <button
              type="button"
              onClick={() => void togglePlayback()}
              aria-label="Play video"
              className="absolute inset-0 flex items-center justify-center"
            >
              <span className="flex size-14 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-sm transition hover:bg-black/65">
                <Play size={28} fill="currentColor" />
              </span>
            </button>
          )}

          {/* Pause button while playing; shown on hover */}
          {isPlaying && (
            <button
              type="button"
              onClick={() => void togglePlayback()}
              aria-label="Pause video"
              className="absolute inset-0 flex items-center justify-center opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100"
            >
              <span className="flex size-14 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-sm">
                <Pause size={28} fill="currentColor" />
              </span>
            </button>
          )}

          {playbackError && (
            <p role="alert" className="px-3 py-2 text-xs text-white">
              Video playback failed. Try downloading the attachment.
            </p>
          )}
        </div>

        {/* Larger video viewer with native controls */}
        {isVideoViewerOpen && (
          <div
            className="fixed inset-0 z-[100] flex items-center justify-center bg-black/90 p-4"
            onClick={() => setIsVideoViewerOpen(false)}
          >
            <div
              className="relative w-full max-w-5xl"
              onClick={(event) => event.stopPropagation()}
            >
              <button
                type="button"
                onClick={() => setIsVideoViewerOpen(false)}
                aria-label="Close video viewer"
                className="absolute -top-10 right-0 z-10 flex size-8 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
              >
                <span aria-hidden="true">×</span>
              </button>

              <video
                key={`viewer-${url}`}
                src={url}
                controls
                autoPlay
                playsInline
                preload="metadata"
                className="max-h-[85vh] w-full bg-black object-contain"
              />
            </div>
          </div>
        )}
      </>
    );
  }

  // ──────────────────────────────────────────────
  // Audio UI – matches the image you pasted
  // ──────────────────────────────────────────────
  const progress =
    duration > 0 ? Math.min((currentTime / duration) * 100, 100) : 0;

  return (
    <div
      className={`
        flex w-[min(260px,70vw)] max-w-full items-center gap-2.5
        rounded-full pt-2 px-2
        ${isMine ? "bg-chart-4 text-white" : "bg-conversation-item-bg text-foreground"}
      `}
    >
      <audio
        ref={(node) => {
          mediaRef.current = node;
        }}
        key={url}
        src={url}
        preload="metadata"
        onError={() => void handleMediaError()}
        onLoadedMetadata={(event) => {
          setDuration(event.currentTarget.duration || 0);
          setPlaybackError(false);
        }}
        onTimeUpdate={(event) =>
          setCurrentTime(event.currentTarget.currentTime)
        }
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onEnded={() => setIsPlaying(false)}
        className="hidden"
      />

      {/* Play / Pause button */}
      <button
        type="button"
        onClick={() => void togglePlayback()}
        aria-label={isPlaying ? "Pause audio" : "Play audio"}
        className={`
          flex size-9 cursor-pointer shrink-0 items-center justify-center rounded-full
          transition-opacity hover:opacity-90
          ${isMine ? "bg-white text-chart-4" : "bg-white text-chart-4"}
        `}
      >
        {isPlaying ? (
          <Pause size={16} className="fill-chart-4" />
        ) : (
          <Play size={16} className="ml-0.5 fill-chart-4" />
        )}
      </button>

      {/* Waveform + seek */}
      <div className="relative min-w-0 flex-1">
        <div className="relative flex h-6 items-center">
          <div
            className="pointer-events-none absolute inset-0 flex items-center gap-[2.5px]"
            aria-hidden="true"
          >
            {Array.from({ length: 32 }, (_, index) => {
              const height = 4 + ((index * 13 + 7) % 18);
              const played = index / 32 <= progress / 100;

              return (
                <span
                  key={index}
                  className={`flex-1 rounded-full transition-colors ${
                    played
                      ? isMine
                        ? "bg-white"
                        : "bg-chart-4"
                      : isMine
                        ? "bg-white/35"
                        : "bg-muted-foreground/35"
                  }`}
                  style={{ height }}
                />
              );
            })}
          </div>

          {/* Invisible range for seeking */}
          <input
            type="range"
            min={0}
            max={duration || 0}
            step={0.1}
            value={Math.min(currentTime, duration || 0)}
            onChange={(e) => {
              const media = mediaRef.current;
              if (!media) return;
              const value = Number(e.target.value);
              media.currentTime = value;
              setCurrentTime(value);
            }}
            aria-label="Seek audio"
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          />
        </div>
        <span
          className={`text-[11px] ${isMine ? " text-white" : " text-muted-foreground"}`}
        >
          {formatTime(currentTime)}/{formatTime(duration)}
        </span>
      </div>

      {/* Time + download (only on received) */}
      <div className="flex shrink-0 items-center gap-1.5">
        {!isMine && (
          <button
            type="button"
            onClick={handleDownload}
            aria-label="Download audio"
            className="flex size-7 items-center cursor-pointer justify-center rounded-full text-chart-4 transition hover:bg-black/5"
          >
            <Download size={18} />
          </button>
        )}
      </div>

      {playbackError && (
        <span role="alert" className="ml-1 text-xs text-destructive">
          Unavailable
        </span>
      )}
    </div>
  );
}
