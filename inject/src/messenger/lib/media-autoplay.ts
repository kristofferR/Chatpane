export const MEDIA_ACTIVATION_GRACE_MS = 1_500;
/** How long a muted looping video stays paused offscreen/hidden before releasing its decoder buffers. */
export const VIDEO_EVICT_AFTER_MS = 60_000;
/** Pre-viewport margin at which an evicted video restores its `src` before scrolling back in. */
export const VIDEO_RESTORE_MARGIN = "300px 0px";

/** Only HTTPS network `src` URLs can be dropped and reassigned cleanly; blob:/data:/MediaSource stay untouched. */
export function isRestorableVideoSource(src: string | null | undefined): src is string {
  return typeof src === "string" && /^https?:\/\//i.test(src.trim());
}

export interface OffscreenVideoLike {
  muted: boolean;
  loop: boolean;
  srcObject: unknown;
}

export interface VideoRectLike {
  top: number;
  right: number;
  bottom: number;
  left: number;
  width: number;
  height: number;
}

/**
 * Only muted, looping `<video>` elements without a live MediaStream (`srcObject`)
 * are eligible for offscreen/hidden auto-pausing (GIFs and animated stickers).
 * Calls (`srcObject != null`), unmuted videos, and non-looping videos are left alone.
 */
export function isOffscreenPausableVideo(video: OffscreenVideoLike): boolean {
  return video.muted === true && video.loop === true && video.srcObject == null;
}

/** Whether a video's bounding box has positive area intersecting the viewport. */
export function isVideoRectVisible(
  rect: VideoRectLike,
  viewportWidth: number,
  viewportHeight: number,
): boolean {
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    rect.bottom > 0 &&
    rect.right > 0 &&
    rect.top < viewportHeight &&
    rect.left < viewportWidth
  );
}

/**
 * Whether a play request should be treated as automatic. The monotonic
 * timestamps come from performance.now(); invalid or backwards values fail
 * closed so page script cannot accidentally bypass the preference.
 */
export function shouldSuppressMediaPlay(
  enabled: boolean,
  lastActivationAt: number,
  now: number,
  graceMs = MEDIA_ACTIVATION_GRACE_MS,
) {
  if (!enabled) return false;
  if (
    !Number.isFinite(lastActivationAt) ||
    !Number.isFinite(now) ||
    !Number.isFinite(graceMs) ||
    graceMs < 0 ||
    lastActivationAt > now
  ) {
    return true;
  }
  return now - lastActivationAt > graceMs;
}
