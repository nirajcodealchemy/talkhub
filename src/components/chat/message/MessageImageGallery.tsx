"use client";

import Image from "next/image";
import { useTranslations } from "next-intl";
import { formatFileSize } from "@/src/utils";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Download, X } from "lucide-react";
import type { ChatMessage, MessageImageGalleryProps } from "@/src/types";
import { downloadAttachment, refreshAttachmentUrl } from "./attachmentDownload";

const STORAGE_KEY = "talkhub_downloaded_images";

export default function MessageImageGallery({
  isMine,
  message,
  groupMessages,
}: MessageImageGalleryProps) {
  const t = useTranslations("screen.chat.MessageItem");
  const t2 = useTranslations("screen.chat.messageImageGallery");

  const [downloadedImageIds, setDownloadedImageIds] = useState<Set<string>>(
    new Set(),
  );
  const [activeImageIndex, setActiveImageIndex] = useState<number | null>(null);
  const [refreshedUrls, setRefreshedUrls] = useState<Record<string, string>>({});
  const refreshAttempts = useRef(new Set<string>());

  const images = useMemo(
    () =>
      message.message_type === "image" &&
      groupMessages &&
      groupMessages.length > 1
        ? groupMessages
        : [message],
    [message, groupMessages],
  );

  const isImageGroup = images.length > 1;
  const visibleImages = images.slice(0, 4);
  const remainingCount = images.length - 4;
  const caption = images.find((image) => image.content?.trim())?.content ?? "";

  const getImageUrl = useCallback(
    (image: ChatMessage) => refreshedUrls[image.id] || image.attachment_url,
    [refreshedUrls],
  );

  const refreshImageUrl = useCallback(async (image: ChatMessage) => {
    if (!image.attachment_path || refreshAttempts.current.has(image.id)) return;

    refreshAttempts.current.add(image.id);
    try {
      const url = await refreshAttachmentUrl(image.attachment_path);
      setRefreshedUrls((current) => ({ ...current, [image.id]: url }));
    } catch (error) {
      console.error("Image preview URL refresh failed:", error);
    }
  }, []);

  useEffect(() => {
    images.forEach((image) => {
      if (!getImageUrl(image) && image.attachment_path) {
        void refreshImageUrl(image);
      }
    });
  }, [images, getImageUrl, refreshImageUrl]);

  const accessibleImageIndexes = useMemo(
    () =>
      images.reduce<number[]>((indexes, image, index) => {
        if (isMine || downloadedImageIds.has(image.id)) {
          indexes.push(index);
        }
        return indexes;
      }, []),
    [images, isMine, downloadedImageIds],
  );

  useEffect(() => {
    try {
      const savedIds = localStorage.getItem(STORAGE_KEY);
      if (savedIds) {
        const parsedIds: unknown = JSON.parse(savedIds);
        if (Array.isArray(parsedIds)) {
          // eslint-disable-next-line react-hooks/set-state-in-effect
          setDownloadedImageIds(
            new Set(
              parsedIds.filter((id): id is string => typeof id === "string"),
            ),
          );
        }
      }
    } catch (error) {
      console.error("Failed to restore downloaded images:", error);
    }
  }, []);

  const handleDownload = async (
    imageUrl: string,
    fileName?: string | null,
    imageId?: string,
  ) => {
    if (!imageId) {
      console.error("Image ID is missing.");
      return;
    }

    try {
      const selectedImage = images.find((image) => image.id === imageId);
      let url = (selectedImage && getImageUrl(selectedImage)) || imageUrl;
      try {
        await downloadAttachment(url, fileName?.trim() || "image");
      } catch (error) {
        if (!selectedImage?.attachment_path) throw error;
        url = await refreshAttachmentUrl(selectedImage.attachment_path);
        setRefreshedUrls((current) => ({
          ...current,
          [selectedImage.id]: url,
        }));
        await downloadAttachment(url, fileName?.trim() || "image");
      }

      const savedIds = localStorage.getItem(STORAGE_KEY);
      const previousIds: string[] = savedIds ? JSON.parse(savedIds) : [];

      const updatedIds = new Set<string>([
        ...previousIds,
        ...downloadedImageIds,
        imageId,
      ]);

      localStorage.setItem(STORAGE_KEY, JSON.stringify([...updatedIds]));
      setDownloadedImageIds(updatedIds);
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        return;
      }

      console.error("Image download failed:", error);
      window.alert(
        error instanceof Error
          ? error.message
          : "Unable to save image. Please try again.",
      );
    }
  };

  const moveGallery = useCallback(
    (direction: -1 | 1) => {
      setActiveImageIndex((currentIndex) => {
        if (currentIndex === null || accessibleImageIndexes.length < 2) {
          return currentIndex;
        }

        const currentPosition = accessibleImageIndexes.indexOf(currentIndex);
        const safePosition = currentPosition === -1 ? 0 : currentPosition;
        const nextPosition =
          (safePosition + direction + accessibleImageIndexes.length) %
          accessibleImageIndexes.length;

        return accessibleImageIndexes[nextPosition];
      });
    },
    [accessibleImageIndexes],
  );

  useEffect(() => {
    if (activeImageIndex === null) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setActiveImageIndex(null);
      } else if (event.key === "ArrowRight") {
        moveGallery(1);
      } else if (event.key === "ArrowLeft") {
        moveGallery(-1);
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [activeImageIndex, moveGallery]);

  if (message.message_type !== "image") return null;

  if (
    !isImageGroup &&
    !message.attachment_url &&
    !message.attachment_path
  ) {
    return null;
  }

  const renderDownloadButton = (image: ChatMessage, compact = false) => {
    const url = getImageUrl(image);
    if (isMine || downloadedImageIds.has(image.id) || !url) {
      return null;
    }

    return (
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          void handleDownload(
            url,
            image.attachment_name,
            image.id,
          );
        }}
        aria-label={t2("downloadImage")}
        title={t2("downloadImage")}
        className={`absolute left-1/2 top-1/2 z-30 flex -translate-x-1/2 -translate-y-1/2 cursor-pointer items-center gap-2 whitespace-nowrap rounded-full bg-black/35 text-white shadow-lg backdrop-blur-sm transition hover:bg-black/50 ${
          compact ? "px-3 py-2" : "px-4 py-2.5"
        }`}
      >
        <span
          className={
            compact ? "text-xs font-semibold" : "text-sm font-semibold"
          }
        >
          {formatFileSize(image.attachment_size) || t("image")}
        </span>
        <Download size={compact ? 17 : 19} />
      </button>
    );
  };

  return (
    <>
      {isImageGroup ? (
        <>
          <div
            className={`grid max-w-85 gap-1 overflow-hidden rounded-xl ${
              images.length === 2
                ? "aspect-[4/3] grid-cols-2"
                : images.length === 3
                  ? "aspect-[4/3] grid-cols-2 grid-rows-2"
                  : "aspect-square grid-cols-2 grid-rows-2"
            }`}
          >
            {visibleImages.map((image, index) => {
              const isThreeImageLayout = images.length === 3;
              const isAccessible = isMine || downloadedImageIds.has(image.id);

              return (
                <div
                  key={image.id}
                  role="button"
                  tabIndex={isAccessible ? 0 : -1}
                  aria-label={t2("viewImageN", {
                    current: index + 1,
                    total: images.length,
                  })}
                  onKeyDown={(event) => {
                    if (
                      isAccessible &&
                      (event.key === "Enter" || event.key === " ")
                    ) {
                      event.preventDefault();
                      setActiveImageIndex(index);
                    }
                  }}
                  onClick={() => {
                    if (isAccessible) setActiveImageIndex(index);
                  }}
                  className={`group/image relative min-h-0 min-w-0 overflow-hidden bg-background ${
                    isAccessible ? "cursor-zoom-in" : "cursor-not-allowed"
                  } ${isThreeImageLayout && index === 0 ? "row-span-2" : ""}`}
                >
                  {getImageUrl(image) ? (
                    <>
                      <img
                        src={getImageUrl(image)!}
                        onError={() => void refreshImageUrl(image)}
                        alt={image.attachment_name || t("sharedAttachment")}
                        loading="lazy"
                        className={`h-full w-full object-cover transition-all duration-300 ${
                          !isMine && !downloadedImageIds.has(image.id)
                            ? "scale-105 blur-md"
                            : ""
                        }`}
                      />
                      {renderDownloadButton(image, true)}
                    </>
                  ) : (
                    <div className="flex h-full w-full items-center justify-center">
                      <span className="text-xs text-muted-foreground">
                        {t2("loadingImage")}
                      </span>
                    </div>
                  )}

                  {index === 3 && remainingCount > 0 && (
                    <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-black/55">
                      <span className="text-2xl font-semibold text-white">
                        +{remainingCount}
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {caption && (
            <div className="px-3 pt-2">
              <p className="whitespace-pre-wrap break-words text-[14.5px] leading-[1.4]">
                {caption}
              </p>
            </div>
          )}
        </>
      ) : (
        <>
          <div
            className={`relative mb-2 overflow-hidden rounded-xl bg-background ${
              isMine || downloadedImageIds.has(message.id)
                ? "cursor-zoom-in"
                : "cursor-not-allowed"
            }`}
            onClick={() => {
              if (isMine || downloadedImageIds.has(message.id)) {
                setActiveImageIndex(0);
              }
            }}
          >
            <Image
              src={getImageUrl(message)!}
              onError={() => void refreshImageUrl(message)}
              alt={message.attachment_name || t("sharedAttachment")}
              loading="lazy"
              height={320}
              width={320}
              className={`max-h-80 w-full rounded-lg object-contain transition-all duration-300 ${
                !isMine && !downloadedImageIds.has(message.id)
                  ? "scale-105 blur-md"
                  : ""
              }`}
            />
            {renderDownloadButton(message)}
          </div>

          {message.content && (
            <div className="px-3 pt-2">
              <p className="whitespace-pre-wrap break-words text-[14.5px] leading-[1.4]">
                {message.content}
              </p>
            </div>
          )}
        </>
      )}

      {activeImageIndex !== null && (
        <div
          className="fixed inset-0 z-120 flex flex-col bg-black/95 p-3 text-white sm:p-5"
          role="dialog"
          aria-modal="true"
          aria-label={t2("imageGallery")}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setActiveImageIndex(null);
            }
          }}
        >
          <div className="flex shrink-0 items-center justify-between gap-3">
            <span className="text-sm font-medium">
              {activeImageIndex + 1} / {images.length}
            </span>

            <div className="flex items-center gap-2">
              {images[activeImageIndex]?.attachment_url &&
                !isMine &&
                !downloadedImageIds.has(images[activeImageIndex].id) && (
                  <button
                    type="button"
                    onClick={() => {
                      const selectedImage = images[activeImageIndex];
                      if (selectedImage?.attachment_url) {
                        void handleDownload(
                          selectedImage.attachment_url,
                          selectedImage.attachment_name,
                          selectedImage.id,
                        );
                      }
                    }}
                    className="flex h-10 cursor-pointer items-center gap-2 rounded-full bg-white/15 px-4 text-sm font-medium transition hover:bg-white/25"
                    aria-label={t2("downloadCurrentImage")}
                  >
                    <Download size={18} />
                  </button>
                )}

              <button
                type="button"
                onClick={() => setActiveImageIndex(null)}
                className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-full bg-white/15 transition hover:bg-white/25"
                aria-label={t2("closeGallery")}
              >
                <X size={21} />
              </button>
            </div>
          </div>

          <div className="relative flex min-h-0 flex-1 items-center justify-center gap-2 py-4">
            {images.length > 1 && (
              <button
                type="button"
                onClick={() => moveGallery(-1)}
                aria-label={t2("previousImage")}
                disabled={accessibleImageIndexes.length < 2}
                className="absolute left-0 z-10 flex h-10 w-10 cursor-pointer items-center justify-center rounded-full bg-white/15 transition hover:bg-white/25 disabled:cursor-not-allowed disabled:opacity-40 sm:left-2 sm:h-12 sm:w-12"
              >
                <ChevronLeft size={26} />
              </button>
            )}

            {images[activeImageIndex] &&
            getImageUrl(images[activeImageIndex]) ? (
              <img
                key={images[activeImageIndex].id}
                src={getImageUrl(images[activeImageIndex])!}
                onError={() =>
                  void refreshImageUrl(images[activeImageIndex])
                }
                alt={
                  images[activeImageIndex].attachment_name ||
                  `Image ${activeImageIndex + 1}`
                }
                className="max-h-full max-w-full select-none object-contain"
              />
            ) : (
              <p className="text-sm text-white/70">Image is unavailable.</p>
            )}

            {images.length > 1 && (
              <button
                type="button"
                aria-label={t2("nextImage")}
                onClick={() => moveGallery(1)}
                disabled={accessibleImageIndexes.length < 2}
                className="absolute right-0 z-10 flex h-10 w-10 cursor-pointer items-center justify-center rounded-full bg-white/15 transition hover:bg-white/25 disabled:cursor-not-allowed disabled:opacity-40 sm:right-2 sm:h-12 sm:w-12"
              >
                <ChevronRight size={26} />
              </button>
            )}
          </div>

          {images.length > 1 && (
            <div className="flex shrink-0 justify-center gap-2 overflow-x-auto pb-1">
              {images.map((image, index) => {
                const isAccessible = isMine || downloadedImageIds.has(image.id);

                return (
                  <button
                    type="button"
                    key={image.id}
                    disabled={!isAccessible}
                    aria-current={activeImageIndex === index}
                    onClick={() => setActiveImageIndex(index)}
                    aria-label={t2("showImageN", { current: index + 1 })}
                    className={`h-12 w-12 shrink-0 overflow-hidden rounded-md border-2 transition sm:h-14 sm:w-14 ${
                      activeImageIndex === index
                        ? "border-white opacity-100"
                        : "border-transparent opacity-55 hover:opacity-100"
                    } ${
                      !isAccessible ? "cursor-not-allowed" : "cursor-pointer"
                    }`}
                  >
                    {getImageUrl(image) && (
                      <Image
                        src={getImageUrl(image)!}
                        onError={() => void refreshImageUrl(image)}
                        alt=""
                        width={48}
                        height={48}
                        className={`h-full w-full object-cover transition-all duration-300 ${
                          !isMine && !downloadedImageIds.has(image.id)
                            ? "scale-105 blur-md"
                            : ""
                        }`}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </>
  );
}
