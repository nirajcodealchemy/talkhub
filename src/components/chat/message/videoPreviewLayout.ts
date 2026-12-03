import type { CSSProperties } from "react";

const MAX_VIDEO_PREVIEW_WIDTH = 360;
const MAX_VIDEO_PREVIEW_HEIGHT = 320;

export function getVideoPreviewStyle(aspectRatio?: number): CSSProperties {
  const ratio =
    aspectRatio && Number.isFinite(aspectRatio) && aspectRatio > 0
      ? aspectRatio
      : 16 / 9;
  const maxWidth = Math.min(
    MAX_VIDEO_PREVIEW_WIDTH,
    MAX_VIDEO_PREVIEW_HEIGHT * ratio,
  );

  return {
    width: `min(${maxWidth}px, 65vw)`,
    aspectRatio: String(ratio),
    maxHeight: MAX_VIDEO_PREVIEW_HEIGHT,
  };
}
