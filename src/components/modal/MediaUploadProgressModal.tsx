"use client";

import { Loader2, RotateCw, X } from "lucide-react";

type UploadState = {
  file: File;
  uploaded: number;
  total: number;
  error: string | null;
  kind?: "video" | "audio";
} | null;

function formatSize(bytes: number) {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function MediaUploadProgressModal({
  upload,
  onRetry,
  onClose,
}: {
  upload: UploadState;
  onRetry: () => void;
  onClose: () => void;
}) {
  if (!upload) return null;

  const isVideo = upload.kind
    ? upload.kind === "video"
    : upload.file.type.startsWith("video/") || /\.(mp4|m4v|mov|webm|ogv)$/i.test(upload.file.name);
  const percent = upload.total ? Math.min(100, Math.round((upload.uploaded / upload.total) * 100)) : 0;
  const isFailed = Boolean(upload.error);

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 px-4" role="presentation">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="media-upload-title"
        className="w-full max-w-md rounded-2xl border border-border bg-background p-6 shadow-xl"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="media-upload-title" className="text-lg font-semibold text-foreground">
              {isFailed ? "Upload failed" : `Uploading ${isVideo ? "video" : "audio"}...`}
            </h2>
            <p className="mt-1 truncate text-sm text-muted-foreground">{upload.file.name}</p>
          </div>
          {isFailed && (
            <button onClick={onClose} aria-label="Close upload dialog" className="rounded-md p-1 text-muted-foreground hover:bg-muted">
              <X className="h-5 w-5" />
            </button>
          )}
        </div>

        {isFailed ? (
          <p role="alert" className="mt-5 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{upload.error}</p>
        ) : (
          <>
            <div className="mt-6 flex items-center justify-between text-sm text-muted-foreground">
              <span>{formatSize(upload.uploaded)} / {formatSize(upload.total)}</span>
              <span>{percent}%</span>
            </div>
            <div
              className="mt-2 h-2.5 overflow-hidden rounded-full bg-muted"
              role="progressbar"
              aria-label={`Uploading ${isVideo ? "video" : "audio"}`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
            >
              <div className="h-full rounded-full bg-primary transition-[width] duration-150" style={{ width: `${percent}%` }} />
            </div>
            <div className="mt-5 flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              Your file is being uploaded.
            </div>
          </>
        )}

        {isFailed && (
          <div className="mt-5 flex justify-end gap-2">
            <button onClick={onClose} className="rounded-lg border border-border px-4 py-2 text-sm font-medium hover:bg-muted">Close</button>
            <button onClick={onRetry} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90">
              <RotateCw className="h-4 w-4" /> Retry
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
