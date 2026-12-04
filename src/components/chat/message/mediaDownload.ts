"use client";

import { useSyncExternalStore } from "react";
import {
  AttachmentUnavailableError,
  downloadBlob,
  refreshAttachmentUrl,
} from "./attachmentDownload";
import { markAttachmentUnavailable } from "@/src/utils/attachmentAvailability";
import type { ChatMessage } from "@/src/types";

export type MediaDownloadState = {
  status: "not_downloaded" | "downloading" | "downloaded" | "failed";
  loaded: number;
  total: number;
  error: string | null;
  localUrl: string | null;
};

const CACHE_NAME = "talkhub-downloaded-media-v1";
const LEGACY_VIDEO_CACHE = "talkhub-downloaded-videos-v1";
const states = new Map<string, MediaDownloadState>();
const objectUrls = new Map<string, string>();
const inFlight = new Map<string, Promise<string>>();
const listeners = new Set<() => void>();
const snapshots = new Map<string, MediaDownloadState[]>();
const emptyState: MediaDownloadState = {
  status: "not_downloaded", loaded: 0, total: 0, error: null, localUrl: null,
};

if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", () => {
    objectUrls.forEach((url) => URL.revokeObjectURL(url));
    objectUrls.clear();
  });
}

function emit() {
  listeners.forEach((listener) => listener());
}

function update(key: string, state: MediaDownloadState) {
  states.set(key, state);
  emit();
}

export function subscribeMediaDownloads(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getMediaDownloadState(key: string) {
  return states.get(key) ?? emptyState;
}

function getSnapshotForKeys(keys: string[]) {
  const signature = keys.join("\u0000");
  const previous = snapshots.get(signature);
  const next = keys.map((key) => states.get(key) ?? emptyState);
  if (previous && next.every((state, index) => state === previous[index])) {
    return previous;
  }
  snapshots.set(signature, next);
  if (snapshots.size > 256) {
    const oldestSignature = snapshots.keys().next().value;
    if (oldestSignature) snapshots.delete(oldestSignature);
  }
  return next;
}

export function useAttachmentMediaStates(keys: string[]) {
  return useSyncExternalStore(
    subscribeMediaDownloads,
    () => getSnapshotForKeys(keys),
    () => getSnapshotForKeys(keys),
  );
}

export function getAttachmentMediaKey(message: ChatMessage) {
  return message.attachment_path || message.id;
}

function cacheRequest(key: string, legacy = false) {
  return new Request(new URL(
    `${legacy ? "/__talkhub_video_cache__/" : "/__talkhub_media_cache__/"}${encodeURIComponent(key)}`,
    location.origin,
  ));
}

async function getCachedResponse(key: string) {
  if (!("caches" in window)) return null;
  const cache = await caches.open(CACHE_NAME);
  const current = await cache.match(cacheRequest(key));
  if (current) return current;
  // Preserve downloaded videos from before the shared media cache was added.
  const legacy = await caches.open(LEGACY_VIDEO_CACHE).catch(() => null);
  return legacy?.match(cacheRequest(key, true)) ?? null;
}

export async function getDownloadedMediaUrl(key: string) {
  const existing = objectUrls.get(key);
  if (existing) return existing;
  const response = await getCachedResponse(key);
  if (!response) return null;
  const blob = await response.blob();
  if (!blob.size) return null;
  const localUrl = URL.createObjectURL(blob);
  objectUrls.set(key, localUrl);
  update(key, { status: "downloaded", loaded: blob.size, total: blob.size, error: null, localUrl });
  return localUrl;
}

export function hydrateDownloadedMedia(key: string) {
  void getDownloadedMediaUrl(key).catch((error) => {
    console.warn("Could not restore cached attachment:", error);
  });
}

export function downloadMediaForViewing(
  key: string,
  url: string | null,
  filename: string,
  expectedSize = 0,
  onProgress?: (loaded: number, total: number) => void,
) {
  const pending = inFlight.get(key);
  if (pending) return pending;

  const promise = (async () => {
    const existing = await getDownloadedMediaUrl(key);
    if (existing) return existing;
    update(key, { status: "downloading", loaded: 0, total: expectedSize, error: null, localUrl: null });
    try {
      let sourceUrl = url;
      let response: Response | null = null;
      if (sourceUrl) response = await fetch(sourceUrl);
      if ((!response || !response.ok) && key.includes("/")) {
        sourceUrl = await refreshAttachmentUrl(key);
        response = await fetch(sourceUrl);
      }
      if (!response?.ok) {
        markAttachmentUnavailable(key);
        throw new AttachmentUnavailableError(
          `Attachment unavailable${response ? ` (${response.status})` : "."}`,
        );
      }

      const total = Number(response.headers.get("content-length")) || expectedSize;
      let loaded = 0;
      let blob: Blob;
      if (response.body && "caches" in window) {
        const cache = await caches.open(CACHE_NAME);
        const cacheWrite = cache.put(cacheRequest(key), response.clone());
        const reader = response.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          loaded += value.byteLength;
          onProgress?.(loaded, total);
          update(key, { status: "downloading", loaded, total, error: null, localUrl: null });
        }
        await cacheWrite;
        const cachedResponse = await cache.match(cacheRequest(key));
        if (!cachedResponse) throw new Error("The downloaded attachment could not be cached.");
        blob = await cachedResponse.blob();
      } else {
        const chunks: Uint8Array[] = [];
        if (response.body) {
          const reader = response.body.getReader();
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value);
            loaded += value.byteLength;
            onProgress?.(loaded, total);
            update(key, { status: "downloading", loaded, total, error: null, localUrl: null });
          }
        } else {
          const chunk = new Uint8Array(await response.arrayBuffer());
          chunks.push(chunk);
          loaded = chunk.byteLength;
          onProgress?.(loaded, total || loaded);
          update(key, { status: "downloading", loaded, total: total || loaded, error: null, localUrl: null });
        }
        const blobParts = chunks.map((chunk) => {
          const buffer = new ArrayBuffer(chunk.byteLength);
          new Uint8Array(buffer).set(chunk);
          return buffer;
        });
        blob = new Blob(blobParts, { type: response.headers.get("content-type") || "application/octet-stream" });
      }
      if (!blob.size) throw new Error("The downloaded file is empty.");
      const localUrl = URL.createObjectURL(blob);
      objectUrls.set(key, localUrl);
      try {
        downloadBlob(blob, filename || "attachment");
      } catch (error) {
        console.warn("The attachment was cached but the browser save did not start:", error);
      }
      update(key, { status: "downloaded", loaded: blob.size, total: blob.size, error: null, localUrl });
      return localUrl;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Download failed. Try again.";
      if (error instanceof AttachmentUnavailableError || /attachment unavailable/i.test(message)) {
        markAttachmentUnavailable(key);
      }
      update(key, { status: "failed", loaded: getMediaDownloadState(key).loaded, total: getMediaDownloadState(key).total, error: message, localUrl: null });
      throw error;
    } finally {
      inFlight.delete(key);
    }
  })();
  inFlight.set(key, promise);
  return promise;
}
