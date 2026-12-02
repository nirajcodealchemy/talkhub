import { createClient } from "@/src/lib";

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
  if (!response.ok) throw new Error(`Download failed (${response.status}).`);
  return response.blob();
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
  const supabase = createClient();
  const { data, error } = await supabase.storage
    .from("chat-attachments")
    .createSignedUrl(attachmentPath, 3600);

  if (error || !data?.signedUrl) {
    throw error ?? new Error("Unable to refresh attachment URL.");
  }

  return data.signedUrl;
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

