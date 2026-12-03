const thumbnailCache = new Map<string, string>();
const pendingThumbnails = new Map<string, Promise<string | null>>();

function captureFirstFrame(sourceUrl: string): Promise<string | null> {
  return new Promise((resolve) => {
    const video = document.createElement("video");
    let finished = false;
    const timeout = window.setTimeout(() => finish(null), 12_000);

    const finish = (thumbnail: string | null) => {
      if (finished) return;
      finished = true;
      window.clearTimeout(timeout);
      video.removeEventListener("loadedmetadata", seekToFrame);
      video.removeEventListener("loadeddata", captureFrame);
      video.removeEventListener("seeked", captureFrame);
      video.removeEventListener("error", onError);
      video.removeAttribute("src");
      video.load();
      resolve(thumbnail);
    };

    const captureFrame = () => {
      if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
      const width = video.videoWidth;
      const height = video.videoHeight;
      if (!width || !height) return finish(null);

      const scale = Math.min(1, 320 / width, 240 / height);
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));

      try {
        const context = canvas.getContext("2d");
        if (!context) return finish(null);
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        finish(canvas.toDataURL("image/jpeg", 0.74));
      } catch {
        // Cross-origin media without canvas permission falls back to the video icon.
        finish(null);
      }
    };

    const onError = () => finish(null);
    const seekToFrame = () => {
      try {
        const target = Number.isFinite(video.duration)
          ? Math.min(0.12, Math.max(0, video.duration / 2))
          : 0;
        if (target > 0) {
          video.currentTime = target;
        } else {
          captureFrame();
        }
      } catch {
        captureFrame();
      }
    };

    video.crossOrigin = "anonymous";
    video.muted = true;
    video.playsInline = true;
    video.preload = "metadata";
    video.addEventListener("loadedmetadata", seekToFrame);
    video.addEventListener("loadeddata", captureFrame);
    video.addEventListener("seeked", captureFrame);
    video.addEventListener("error", onError);
    video.src = sourceUrl;
    video.load();
  });
}

export async function getVideoThumbnail(
  cacheKey: string,
  sourceUrl: string,
): Promise<string | null> {
  const cached = thumbnailCache.get(cacheKey);
  if (cached) return cached;

  const pending = pendingThumbnails.get(cacheKey);
  if (pending) return pending;

  const request = captureFirstFrame(sourceUrl).then((thumbnail) => {
    if (thumbnail) thumbnailCache.set(cacheKey, thumbnail);
    pendingThumbnails.delete(cacheKey);
    return thumbnail;
  }).catch(() => {
    pendingThumbnails.delete(cacheKey);
    return null;
  });

  pendingThumbnails.set(cacheKey, request);
  return request;
}
