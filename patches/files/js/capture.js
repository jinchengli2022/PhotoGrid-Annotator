"use strict";

const PHOTO_SCREENSHOT_COOLDOWN_MS = 1000;
let nextPhotoScreenshotAt = 0;

async function requestPhotoCapture(step, position = {}) {
  const reply = await chrome.runtime.sendMessage({action: "photo-capture", step, ...position});
  if (!reply || reply.error) throw new Error(reply?.error || "Capture did not respond");
  return reply;
}

async function readPhotoTile() {
  const {image} = await requestPhotoCapture("image");
  const tile = new Image();
  tile.src = image;
  await tile.decode();
  return tile;
}

function cropPhotoGrid(tile, grid, viewport) {
  const canvasBounds = wp.el.canvas.getBoundingClientRect();
  const zoom = wp.state.zoom;
  const x = canvasBounds.left + wp.pan.x + grid.x * zoom;
  const y = canvasBounds.top + wp.pan.y + grid.y * zoom;
  const scaleX = tile.naturalWidth / viewport.innerWidth;
  const scaleY = tile.naturalHeight / viewport.innerHeight;
  const left = Math.max(0, Math.floor(x * scaleX));
  const top = Math.max(0, Math.floor(y * scaleY));
  const right = Math.min(tile.naturalWidth, Math.ceil((x + grid.w * zoom) * scaleX));
  const bottom = Math.min(tile.naturalHeight, Math.ceil((y + grid.h * zoom) * scaleY));
  if (right <= left || bottom <= top) return null;

  const crop = document.createElement("canvas");
  crop.width = right - left;
  crop.height = bottom - top;
  crop.getContext("2d").drawImage(tile, left, top, crop.width, crop.height, 0, 0, crop.width, crop.height);
  return crop;
}

async function capturePhotoDocument() {
  const original = await requestPhotoCapture("start");
  try {
    const {width, height, clientWidth, clientHeight, rtl} = original;
    if (clientWidth <= 0 || clientHeight <= 0) throw new Error("The page viewport is empty");
    const leftEdge = rtl ? clientWidth - width : 0;
    const shot = document.createElement("canvas");
    const context = shot.getContext("2d");
    let scale;

    for (let top = 0; top < height; top += clientHeight) {
      for (let column = 0; column < width; column += clientWidth) {
        const left = leftEdge + column;
        const viewport = await requestPhotoCapture("scroll", {left, top});
        const w = Math.min(clientWidth, width - column);
        const h = Math.min(clientHeight, height - top);
        const offsetX = left - viewport.left;
        const offsetY = top - viewport.top;
        if (offsetX < -1 || offsetY < -1 || offsetX + w > viewport.clientWidth + 1 || offsetY + h > viewport.clientHeight + 1) {
          throw new Error("The page layout changed while capturing");
        }

        const tile = await readPhotoTile();
        const scaleX = tile.naturalWidth / viewport.innerWidth;
        const scaleY = tile.naturalHeight / viewport.innerHeight;
        if (scale === undefined) {
          scale = Math.min(scaleX, scaleY, 16384 / width, 16384 / height, Math.sqrt(40000000 / (width * height)));
          shot.width = Math.max(1, Math.round(width * scale));
          shot.height = Math.max(1, Math.round(height * scale));
        }
        const x = Math.round(column * scale);
        const y = Math.round(top * scale);
        context.drawImage(tile, Math.max(0, offsetX) * scaleX, Math.max(0, offsetY) * scaleY, w * scaleX, h * scaleY,
          x, y, Math.round((column + w) * scale) - x, Math.round((top + h) * scale) - y);
      }
    }

    const drawing = wp.el.canvas;
    context.drawImage(drawing, (original.left - leftEdge) * scale, original.top * scale, wp.cw * scale, wp.ch * scale);
    return shot;
  } finally {
    await requestPhotoCapture("restore");
  }
}

wp.screenshot = async function () {
  if (!wp.isPage() || wp.capturing || wp.drawing || performance.now() < nextPhotoScreenshotAt) return;
  wp.capturing = true;
  wp.commitTextEditor();
  const grid = wp.objects.findLast((object) => object.type === "thirds");
  const selection = wp.sel;
  const root = document.querySelector(".wp-root");
  wp.sel = null;
  wp.renderCanvas();
  wp.sel = selection;
  root.classList.add("photo-capturing");
  if (!grid) root.classList.add("photo-capturing-full");

  try {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const shot = grid
      ? cropPhotoGrid(await readPhotoTile(), wp.geo(grid), await requestPhotoCapture("layout"))
      : await capturePhotoDocument();
    if (!shot) {
      wp.toast(wp.msg("photo_grid_offscreen", "Bring the selected grid back into view to save it."));
      return;
    }
    const png = await new Promise((resolve) => shot.toBlob(resolve, "image/png"));
    if (!png) throw new Error("Could not encode the screenshot");
    const url = URL.createObjectURL(png);
    wp.download(url, (grid ? "photo-grid-" : "photo-page-") + wp.stamp() + ".png");
    nextPhotoScreenshotAt = performance.now() + PHOTO_SCREENSHOT_COOLDOWN_MS;
    window.setTimeout(() => URL.revokeObjectURL(url), 15000);
    wp.toast(wp.msg("msg_captured", "Screenshot captured"));
  } catch (error) {
    console.warn("Photo screenshot:", error.message);
    wp.toast(wp.msg("msg_capture_error", "Could not capture this page"));
  } finally {
    root.classList.remove("photo-capturing", "photo-capturing-full");
    wp.renderCanvas();
    wp.el.canvas.focus({preventScroll: true});
    wp.capturing = false;
  }
};
