"use client";

import Image from "next/image";
import JSZip from "jszip";
import { useTranslations } from "next-intl";
import { formatFileSize } from "@/src/utils";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Download, Trash2, X } from "lucide-react";
import type { ChatMessage, MessageImageGalleryProps } from "@/src/types";
import {
  downloadAttachment,
  downloadBlob,
  fetchAttachmentBlob,
  refreshAttachmentUrl,
  requestSaveFileHandle,
  saveBlobAs,
} from "./attachmentDownload";

const STORAGE_KEY = "talkhub_downloaded_images";
const IMAGE_TYPE_EXTENSIONS: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/png": ".png",
  "image/gif": ".gif",
  "image/webp": ".webp",
  "image/heic": ".heic",
  "image/heif": ".heif",
  "image/avif": ".avif",
};

function getUniqueArchiveFilename(
  image: ChatMessage,
  index: number,
  usedNames: Set<string>,
) {
  const mimeType = image.attachment_type?.split(";")[0]?.toLowerCase();
  const pathExtension = image.attachment_path?.match(/\.[^./]+$/)?.[0] ?? "";
  const fallbackExtension = IMAGE_TYPE_EXTENSIONS[mimeType ?? ""] ?? pathExtension;
  const originalName = image.attachment_name?.trim();
  const filename = (
    originalName || `image-${index + 1}${fallbackExtension}`
  ).replace(/[<>:"/\\|?*\x00-\x1F]/g, "_");
  const dotIndex = filename.lastIndexOf(".");
  const basename = dotIndex > 0 ? filename.slice(0, dotIndex) : filename;
  const extension = dotIndex > 0 ? filename.slice(dotIndex) : "";

  let uniqueName = filename;
  let suffix = 2;
  while (usedNames.has(uniqueName.toLowerCase())) {
    uniqueName = `${basename} (${suffix})${extension}`;
    suffix += 1;
  }

  usedNames.add(uniqueName.toLowerCase());
  return uniqueName;
}

export default function MessageImageGallery({
  isMine,
  message,
  groupMessages,
  onDownloadAllReady,
  onRequestDeleteImage,
}: MessageImageGalleryProps) {
  const t = useTranslations("screen.chat.MessageItem");
  const t2 = useTranslations("screen.chat.messageImageGallery");

  const [downloadedImageIds, setDownloadedImageIds] = useState<Set<string>>(
    new Set(),
  );
  const [activeImageIndex, setActiveImageIndex] = useState<number | null>(null);
  const [isDownloadingAll, setIsDownloadingAll] = useState(false);
  const [downloadAllError, setDownloadAllError] = useState("");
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
  const remainingCount = images.length - visibleImages.length;
  const caption = images.find((image) => image.content?.trim())?.content ?? "";
  const currentViewerImageIndex =
    activeImageIndex === null || images.length === 0
      ? null
      : Math.min(activeImageIndex, images.length - 1);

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
    () => images.map((_, index) => index),
    [images],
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

  const handleDownload = useCallback(async (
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
  }, [downloadedImageIds, getImageUrl, images]);

  const createImageArchive = useCallback(async () => {
    const uniqueImages = [
      ...new Map(images.map((image) => [image.id, image])).values(),
    ];
    if (uniqueImages.length === 0) {
      throw new Error("This image group is empty.");
    }

      const zip = new JSZip();
      const usedNames = new Set<string>();

      for (const [index, image] of uniqueImages.entries()) {
        const filename = getUniqueArchiveFilename(image, index, usedNames);
        const originalUrl = getImageUrl(image);
        let blob: Blob;

        try {
          if (!originalUrl) throw new Error("Original image URL is unavailable.");
          blob = await fetchAttachmentBlob(originalUrl);
        } catch (error) {
          if (!image.attachment_path) {
            throw new Error(`${filename}: ${error instanceof Error ? error.message : "Download failed."}`);
          }

          const refreshedUrl = await refreshAttachmentUrl(image.attachment_path);
          setRefreshedUrls((current) => ({
            ...current,
            [image.id]: refreshedUrl,
          }));
          blob = await fetchAttachmentBlob(refreshedUrl);
        }

        zip.file(filename, blob, { compression: "STORE" });
      }

      const zipBlob = await zip.generateAsync({
        type: "blob",
        compression: "STORE",
      });
    return {
      blob: zipBlob,
      images: uniqueImages,
      filename: `talkhub-images-${message.media_group_id ?? message.id}.zip`,
    };
  }, [getImageUrl, images, message.id, message.media_group_id]);

  const handleDownloadAll = useCallback(async () => {
    if (isDownloadingAll) return;

    setIsDownloadingAll(true);
    setDownloadAllError("");
    try {
      const archive = await createImageArchive();
      downloadBlob(archive.blob, archive.filename);

      const updatedIds = new Set([
        ...downloadedImageIds,
        ...archive.images.map((image) => image.id),
      ]);
      setDownloadedImageIds(updatedIds);

      try {
        const savedIds = localStorage.getItem(STORAGE_KEY);
        const parsedIds: unknown = savedIds ? JSON.parse(savedIds) : [];
        const previousIds = Array.isArray(parsedIds)
          ? parsedIds.filter((id): id is string => typeof id === "string")
          : [];
        const persistedIds = new Set([...previousIds, ...updatedIds]);
        localStorage.setItem(STORAGE_KEY, JSON.stringify([...persistedIds]));
      } catch (error) {
        console.error("Downloaded image state could not be saved:", error);
      }
    } catch (error) {
      console.error("Image ZIP download failed:", error);
      setDownloadAllError(t2("downloadAllError"));
    } finally {
      setIsDownloadingAll(false);
    }
  }, [createImageArchive, downloadedImageIds, isDownloadingAll, t2]);

  const handleDownloadAllAs = useCallback(async () => {
    if (isDownloadingAll) return;

    const filename = `talkhub-images-${message.media_group_id ?? message.id}.zip`;
    // Open the browser picker synchronously from the menu click, before any
    // network requests, so browser user-activation requirements are met.
    const fileHandlePromise = requestSaveFileHandle(filename);
    setIsDownloadingAll(true);

    try {
      const fileHandle = fileHandlePromise
        ? await fileHandlePromise
        : null;
      const archive = await createImageArchive();
      await saveBlobAs(archive.blob, filename, fileHandle ? Promise.resolve(fileHandle) : null);
    } finally {
      setIsDownloadingAll(false);
    }
  }, [createImageArchive, isDownloadingAll, message.id, message.media_group_id]);

  useEffect(() => {
    onDownloadAllReady?.(handleDownloadAll, handleDownloadAllAs);
  }, [handleDownloadAll, handleDownloadAllAs, onDownloadAllReady]);

  const moveGallery = useCallback(
    (direction: -1 | 1) => {
      setActiveImageIndex((currentIndex) => {
        if (currentIndex === null || accessibleImageIndexes.length < 2) {
          return currentIndex;
        }

        const boundedIndex = Math.min(
          currentIndex,
          accessibleImageIndexes.length - 1,
        );
        const currentPosition = accessibleImageIndexes.indexOf(boundedIndex);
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
            className={`grid w-full max-w-[min(80vw,22rem)] gap-0.5 overflow-hidden rounded-xl bg-background ${
              images.length === 2
                ? "aspect-[4/3] grid-cols-2"
                : images.length === 3
                  ? "aspect-[4/3] grid-cols-2 grid-rows-2"
                  : "aspect-square grid-cols-2 grid-rows-2"
            }`}
          >
            {visibleImages.map((image, index) => {
              const isThreeImageLayout = images.length === 3;

              return (
                <div
                  key={image.id}
                  role="button"
                  tabIndex={0}
                  aria-label={t2("viewImageN", {
                    current: index + 1,
                    total: images.length,
                  })}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      setActiveImageIndex(index);
                    }
                  }}
                  onClick={() => {
                    setActiveImageIndex(index);
                  }}
                  className={`group/image relative min-h-0 min-w-0 cursor-zoom-in overflow-hidden bg-background ${
                    isThreeImageLayout && index === 0 ? "row-span-2" : ""
                  }`}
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
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        setActiveImageIndex(index + 1);
                      }}
                      aria-label={t2("viewAdditionalImages", {
                        count: remainingCount,
                      })}
                      className="absolute inset-0 z-20 flex cursor-pointer items-center justify-center bg-black/45 text-2xl font-semibold text-white"
                    >
                      +{remainingCount}
                    </button>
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

          {downloadAllError && (
            <p role="alert" className="px-3 pt-2 text-xs text-destructive">
              {downloadAllError}
            </p>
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

      {currentViewerImageIndex !== null && (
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
              {currentViewerImageIndex + 1} / {images.length}
            </span>

            <div className="flex items-center gap-2">
              {currentViewerImageIndex !== null && onRequestDeleteImage && (
                <button
                  type="button"
                  onClick={() =>
                    onRequestDeleteImage(images[currentViewerImageIndex].id)
                  }
                  className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-full bg-white/15 text-white transition hover:bg-destructive/80"
                  aria-label={t2("deleteCurrentImage")}
                  title={t2("deleteCurrentImage")}
                >
                  <Trash2 size={18} />
                </button>
              )}

              {images[currentViewerImageIndex] &&
                getImageUrl(images[currentViewerImageIndex]) &&
                !isMine &&
                !downloadedImageIds.has(images[currentViewerImageIndex].id) && (
                  <button
                    type="button"
                    onClick={() => {
                      const selectedImage = images[currentViewerImageIndex];
                      const selectedImageUrl = selectedImage
                        ? getImageUrl(selectedImage)
                        : null;
                      if (selectedImageUrl && selectedImage) {
                        void handleDownload(
                          selectedImageUrl,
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

            {images[currentViewerImageIndex] &&
            getImageUrl(images[currentViewerImageIndex]) ? (
              <img
                key={images[currentViewerImageIndex].id}
                src={getImageUrl(images[currentViewerImageIndex])!}
                onError={() =>
                  void refreshImageUrl(images[currentViewerImageIndex])
                }
                alt={
                  images[currentViewerImageIndex].attachment_name ||
                  `Image ${currentViewerImageIndex + 1}`
                }
                className={`max-h-full max-w-full select-none object-contain transition-all duration-300 ${
                  !isMine && !downloadedImageIds.has(images[currentViewerImageIndex].id)
                    ? "scale-105 blur-md"
                    : ""
                }`}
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
                return (
                  <button
                    type="button"
                    key={image.id}
                    aria-current={currentViewerImageIndex === index}
                    onClick={() => setActiveImageIndex(index)}
                    aria-label={t2("showImageN", { current: index + 1 })}
                    className={`h-12 w-12 shrink-0 overflow-hidden rounded-md border-2 transition sm:h-14 sm:w-14 ${
                      currentViewerImageIndex === index
                        ? "border-white opacity-100"
                        : "border-transparent opacity-55 hover:opacity-100"
                    } cursor-pointer`}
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
