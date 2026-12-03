import JSZip from "jszip";
import type { ChatMessage } from "@/src/types";
import {
  fetchAttachmentBlobWithProgress,
  refreshAttachmentUrl,
} from "./attachmentDownload";

export type MediaArchiveProgress = {
  phase: "downloading" | "zipping";
  completedFiles: number;
  totalFiles: number;
  currentFile: string;
  loadedBytes: number;
  totalBytes: number;
  percent: number;
};

const EXTENSIONS_BY_MIME: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/gif": ".gif",
  "image/webp": ".webp",
  "image/avif": ".avif",
  "image/heic": ".heic",
  "image/heif": ".heif",
  "video/mp4": ".mp4",
  "video/webm": ".webm",
  "video/quicktime": ".mov",
  "video/x-matroska": ".mkv",
};

function getFilename(
  message: ChatMessage,
  index: number,
  usedNames: Set<string>,
) {
  const mimeType = message.attachment_type?.split(";")[0]?.trim().toLowerCase();
  const pathExtension = message.attachment_path?.match(/\.[^./]+$/)?.[0] ?? "";
  const extension = EXTENSIONS_BY_MIME[mimeType ?? ""] ?? pathExtension;
  const kind = mimeType?.startsWith("video/") || message.message_type === "video"
    ? "video"
    : "image";
  const originalName = message.attachment_name?.trim();
  let filename = (originalName || `${kind}-${index + 1}${extension}`).replace(
    /[<>:"/\\|?*\x00-\x1F]/g,
    "_",
  );
  if (extension && !/\.[^./]+$/.test(filename)) filename += extension;
  const dotIndex = filename.lastIndexOf(".");
  const basename = dotIndex > 0 ? filename.slice(0, dotIndex) : filename;
  const suffix = dotIndex > 0 ? filename.slice(dotIndex) : "";

  let uniqueName = filename;
  let version = 2;
  while (usedNames.has(uniqueName.toLowerCase())) {
    uniqueName = `${basename} (${version})${suffix}`;
    version += 1;
  }
  usedNames.add(uniqueName.toLowerCase());
  return uniqueName;
}

export async function createMediaGroupArchive(
  groupMessages: ChatMessage[],
  onProgress: (progress: MediaArchiveProgress) => void,
) {
  const messages = [...new Map(groupMessages.map((item) => [item.id, item])).values()];
  if (!messages.length) throw new Error("This media group is empty.");

  const totalFiles = messages.length;
  const expectedTotalBytes = messages.reduce(
    (total, item) => total + (item.attachment_size ?? 0),
    0,
  );
  const hasCompleteSizeMetadata = messages.every(
    (item) => (item.attachment_size ?? 0) > 0,
  );
  const zip = new JSZip();
  const usedNames = new Set<string>();
  let loadedFiles = 0;
  let completedBytes = 0;

  for (const [index, message] of messages.entries()) {
    const filename = getFilename(message, index, usedNames);
    let sourceUrl: string | null = message.attachment_url || null;
    if (!sourceUrl && message.attachment_path) {
      sourceUrl = await refreshAttachmentUrl(message.attachment_path);
    }
    if (!sourceUrl) throw new Error(`${filename}: attachment URL is unavailable.`);

    const progressForFile = (loadedBytes: number, totalBytes: number) => {
      const expectedSize = message.attachment_size ?? 0;
      const progressTotal = totalBytes || expectedSize;
      const filePercent = progressTotal > 0
        ? Math.min(1, loadedBytes / progressTotal)
        : 0;
      const overallPercent = hasCompleteSizeMetadata
        ? ((completedBytes + loadedBytes) / expectedTotalBytes) * 90
        : ((index + filePercent) / totalFiles) * 90;
      onProgress({
        phase: "downloading",
        completedFiles: index,
        totalFiles,
        currentFile: filename,
        loadedBytes,
        totalBytes: progressTotal,
        percent: Math.min(90, overallPercent),
      });
    };

    let blob: Blob;
    try {
      blob = await fetchAttachmentBlobWithProgress(
        sourceUrl,
        progressForFile,
        message.attachment_size ?? 0,
      );
    } catch (firstError) {
      if (!message.attachment_path) {
        throw new Error(
          `${filename}: ${firstError instanceof Error ? firstError.message : "Download failed."}`,
        );
      }
      try {
        const refreshedUrl = await refreshAttachmentUrl(message.attachment_path);
        blob = await fetchAttachmentBlobWithProgress(
          refreshedUrl,
          progressForFile,
          message.attachment_size ?? 0,
        );
      } catch (retryError) {
        throw new Error(
          `${filename}: ${retryError instanceof Error ? retryError.message : "Download failed."}`,
        );
      }
    }

    zip.file(filename, blob, { compression: "STORE" });
    loadedFiles += 1;
    completedBytes += blob.size;
    onProgress({
      phase: "downloading",
      completedFiles: loadedFiles,
      totalFiles,
      currentFile: filename,
      loadedBytes: blob.size,
      totalBytes: blob.size,
      percent: hasCompleteSizeMetadata
        ? Math.min(90, (completedBytes / expectedTotalBytes) * 90)
        : (loadedFiles / totalFiles) * 90,
    });
  }

  onProgress({
    phase: "zipping",
    completedFiles: loadedFiles,
    totalFiles,
    currentFile: "",
    loadedBytes: 0,
    totalBytes: 0,
    percent: 90,
  });

  return zip.generateAsync(
    { type: "blob", compression: "STORE" },
    ({ percent }) =>
      onProgress({
        phase: "zipping",
        completedFiles: loadedFiles,
        totalFiles,
        currentFile: "",
        loadedBytes: 0,
        totalBytes: 0,
        percent: 90 + (percent / 10),
      }),
  );
}
