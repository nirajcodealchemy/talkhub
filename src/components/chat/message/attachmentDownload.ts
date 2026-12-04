import { getSignedAttachmentUrl } from "@/src/utils/signedAttachmentUrls";

export class AttachmentUnavailableError extends Error {
  constructor(message = "Attachment unavailable.") {
    super(message);
    this.name = "AttachmentUnavailableError";
  }
}

type WritableFile = {
  write: (data: Blob) => Promise<void>;
  close: () => Promise<void>;
  abort: () => Promise<void>;
};

export type SaveFileHandle = {
  createWritable: () => Promise<WritableFile>;
};

type SaveFilePickerWindow = Window & {
  showSaveFilePicker?: (options: {
    suggestedName: string;
  }) => Promise<SaveFileHandle>;
};

function safeFilename(filename: string) {
  return filename.trim().replace(/[<>:"/\\|?*\x00-\x1F]/g, "_") || "attachment";
}

export async function fetchAttachmentBlob(url: string) {
  const response = await fetch(url);
  if (!response.ok) {
    if (response.status === 404) throw new AttachmentUnavailableError();
    throw new Error(`Download failed (${response.status}).`);
  }
  return response.blob();
}

export async function fetchAttachmentBlobWithProgress(
  url: string,
  onProgress: (loadedBytes: number, totalBytes: number) => void,
  fallbackTotalBytes = 0,
) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Download failed (${response.status}).`);

  const contentLength =
    Number(response.headers.get("content-length")) || fallbackTotalBytes;
  if (!response.body) {
    const blob = await response.blob();
    onProgress(blob.size, blob.size);
    return blob;
  }

  const reader = response.body.getReader();
  const chunks: ArrayBuffer[] = [];
  let loadedBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    const chunk = new Uint8Array(value.byteLength);
    chunk.set(value);
    chunks.push(chunk.buffer);
    loadedBytes += value.byteLength;
    onProgress(loadedBytes, contentLength);
  }

  onProgress(loadedBytes, contentLength || loadedBytes);
  return new Blob(chunks, {
    type: response.headers.get("content-type") || "application/octet-stream",
  });
}

export function downloadBlob(blob: Blob, filename: string) {
  const blobUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");

  link.href = blobUrl;
  link.download = safeFilename(filename);
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
}

export function requestSaveFileHandle(filename: string) {
  const pickerWindow = window as SaveFilePickerWindow;
  if (!pickerWindow.showSaveFilePicker) return null;

  return pickerWindow.showSaveFilePicker({
    suggestedName: safeFilename(filename),
  });
}

export async function saveBlobAs(
  blob: Blob,
  filename: string,
  fileHandlePromise: Promise<SaveFileHandle> | null,
) {
  if (!fileHandlePromise) {
    downloadBlob(blob, filename);
    return;
  }

  const fileHandle = await fileHandlePromise;
  const writable = await fileHandle.createWritable();

  try {
    await writable.write(blob);
    await writable.close();
  } catch (error) {
    await writable.abort().catch(() => undefined);
    throw error;
  }
}

export async function refreshAttachmentUrl(attachmentPath: string) {
  return getSignedAttachmentUrl(attachmentPath, true);
}

export async function downloadAttachment(url: string, filename: string) {
  const blob = await fetchAttachmentBlob(url);
  downloadBlob(blob, filename);
}

export async function downloadAttachmentAs(url: string, filename: string) {
  const fileHandlePromise = requestSaveFileHandle(filename);

  if (!fileHandlePromise) {
    await downloadAttachment(url, filename);
    return;
  }

  // Open the picker before any network await so the browser retains the click
  // gesture required by the File System Access API.
  const blob = await fetchAttachmentBlob(url);
  await saveBlobAs(blob, filename, fileHandlePromise);
}

