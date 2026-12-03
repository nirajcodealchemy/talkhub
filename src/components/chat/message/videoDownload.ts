"use client";

import {
  downloadMediaForViewing,
  getDownloadedMediaUrl,
} from "./mediaDownload";

export const getDownloadedVideoUrl = getDownloadedMediaUrl;

export function downloadVideoForPlayback(
  key: string,
  url: string | null,
  filename: string,
  expectedSize: number,
  onProgress: (loaded: number, total: number) => void,
) {
  return downloadMediaForViewing(key, url, filename, expectedSize, onProgress);
}
