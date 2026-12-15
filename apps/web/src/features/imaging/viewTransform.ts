/**
 * Maps between image pixels and stage pixels for the viewer (Phase 4b). The canvas is centred in the stage and moved by
 * the CSS transform `translate(-50%, -50%) translate(pan) rotate(θ) scale(±zoom, zoom)` about its own centre, so an
 * image point q lands at: stage centre + pan + R(θ) · S · (q − image centre). These functions are that transform and its
 * inverse, so the measurement layer can draw upright labels in screen space that stay on the anatomy.
 */

export type Pt = [number, number];

export interface ViewGeometry {
  zoom: number;
  panX: number;
  panY: number;
  rotation: 0 | 90 | 180 | 270;
  flip: boolean;
}

export interface Size {
  width: number;
  height: number;
}

function trig(rotation: ViewGeometry['rotation']) {
  // Exact values for quarter turns (no floating error at 90°).
  switch (rotation) {
    case 90:
      return { cos: 0, sin: 1 };
    case 180:
      return { cos: -1, sin: 0 };
    case 270:
      return { cos: 0, sin: -1 };
    default:
      return { cos: 1, sin: 0 };
  }
}

/** Image pixel → stage pixel (origin at the stage's top-left corner). */
export function imageToScreen(p: Pt, v: ViewGeometry, image: Size, stage: Size): Pt {
  const sx = v.flip ? -v.zoom : v.zoom;
  const x = (p[0] - image.width / 2) * sx;
  const y = (p[1] - image.height / 2) * v.zoom;
  const { cos, sin } = trig(v.rotation);
  return [stage.width / 2 + v.panX + x * cos - y * sin, stage.height / 2 + v.panY + x * sin + y * cos];
}

/** Stage pixel → image pixel (may lie outside the image). */
export function screenToImage(s: Pt, v: ViewGeometry, image: Size, stage: Size): Pt {
  const dx = s[0] - stage.width / 2 - v.panX;
  const dy = s[1] - stage.height / 2 - v.panY;
  const { cos, sin } = trig(v.rotation);
  // Inverse rotation, then inverse scale.
  const x = dx * cos + dy * sin;
  const y = -dx * sin + dy * cos;
  const sx = v.flip ? -v.zoom : v.zoom;
  return [x / sx + image.width / 2, y / v.zoom + image.height / 2];
}

export const insideImage = (p: Pt, image: Size) => p[0] >= 0 && p[1] >= 0 && p[0] <= image.width && p[1] <= image.height;

/** The CSS transform the canvas uses; kept here so the two can never drift apart. */
export const cssTransform = (v: ViewGeometry) => `translate(-50%, -50%) translate(${v.panX}px, ${v.panY}px) rotate(${v.rotation}deg) scale(${v.flip ? -v.zoom : v.zoom}, ${v.zoom})`;
