/* Faces for native notifications: a small PNG data URL drawn from the page's
 * own cached images, so the native side never re-fetches them. */

const AVATAR_SIZE = 64;
// Facebook serves fbcdn avatars with CORS, so an anonymous request can be
// drawn to a canvas without tainting it. Bounded: a slow image must not hold
// up the notification. Resolves null when the image cannot be used.
const loadAvatarImage = (url: string | undefined) =>
  new Promise<HTMLImageElement | null>((resolve) => {
    if (!url) return resolve(null);
    const img = new Image();
    img.crossOrigin = "anonymous";
    let settled = false;
    const done = (value: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      resolve(value);
    };
    const timer = setTimeout(() => done(null), 2500);
    img.onload = () => done(img);
    img.onerror = () => done(null);
    img.src = url;
  });

// Draw the given faces into one small PNG data URL, so the native side can
// attach it without re-fetching: the page already holds Facebook's session
// and the cached image. One face fills the icon. Two are drawn as offset
// overlapping circles — the way Messenger itself draws a photo-less group —
// so the pair reads as a group rather than as one badly cropped person.
// Best-effort: resolves "" if nothing could be read (e.g. the canvas is
// tainted) and the notification then shows text only.
export const facesToDataUrl = (urls: (string | undefined)[]) => {
  const requested = urls.slice(0, 2);
  return Promise.all(requested.map(loadAvatarImage)).then((images) => {
    const faces = images.filter((image): image is HTMLImageElement => image !== null);
    if (!faces.length) return "";
    // A lone survivor from a photo-less group's member pair is not the
    // thread's avatar. Fail closed to a text-only notification instead of
    // presenting that arbitrary member as the whole group.
    if (requested.length > 1 && faces.length !== requested.length) return "";
    let canvas: HTMLCanvasElement | null = null;
    try {
      canvas = document.createElement("canvas");
      canvas.width = AVATAR_SIZE;
      canvas.height = AVATAR_SIZE;
      const context = canvas.getContext("2d")!;
      const paired = faces.length > 1;
      const diameter = paired ? AVATAR_SIZE * 0.68 : AVATAR_SIZE;
      const offset = AVATAR_SIZE - diameter;
      faces.forEach((face, index) => {
        const left = index * offset;
        const top = index * offset;
        const centerX = left + diameter / 2;
        const centerY = top + diameter / 2;
        if (paired) {
          // Clear a slightly larger disc first, so the face on top sits in a
          // transparent gap instead of merging into the one behind it.
          context.save();
          context.globalCompositeOperation = "destination-out";
          context.beginPath();
          context.arc(centerX, centerY, diameter / 2 + 2, 0, 2 * Math.PI);
          context.fill();
          context.restore();
          context.save();
          context.beginPath();
          context.arc(centerX, centerY, diameter / 2, 0, 2 * Math.PI);
          context.clip();
        }
        // Cover-crop rather than squashing a non-square photo.
        const scale = Math.max(diameter / face.width, diameter / face.height);
        const sourceSize = diameter / scale;
        context.drawImage(
          face,
          (face.width - sourceSize) / 2,
          (face.height - sourceSize) / 2,
          sourceSize,
          sourceSize,
          left,
          top,
          diameter,
          diameter,
        );
        if (paired) context.restore();
      });
      return canvas.toDataURL("image/png");
    } catch (_) {
      return "";
    } finally {
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
    }
  });
};

export const avatarToDataUrl = (url: string | undefined) => facesToDataUrl([url]);
