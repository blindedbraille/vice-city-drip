import { imagePreviewSource } from "./image-paths.mjs";
import { applyImageAdjustment, normalizeImageAdjustment } from "./image-adjustments.mjs";

export function bindImageEditor(form, record, aspect, onApply) {
  const button = form.querySelector("[data-adjust-image]");
  const input = form.querySelector("#image");
  const preview = form.querySelector("#image-preview");
  const dialog = document.querySelector("#image-adjust-dialog");
  const frame = dialog.querySelector(".image-adjust__frame");
  const image = dialog.querySelector(".image-adjust__image");
  const status = dialog.querySelector("[data-image-status]");
  const controls = {
    image_position_x: dialog.querySelector("#image-position-x"),
    image_position_y: dialog.querySelector("#image-position-y"),
    image_scale: dialog.querySelector("#image-scale"),
    image_fit: dialog.querySelector("#image-fit")
  };
  let saved = normalizeImageAdjustment(record);
  let draft = { ...saved };
  let changed = false;
  let drag = null;
  let applyDraft = null;

  const render = () => {
    Object.entries(controls).forEach(([key, control]) => { control.value = draft[key]; });
    applyImageAdjustment(image, draft);
  };
  applyImageAdjustment(preview, saved);
  const open = (source, adjustment, onSave) => {
    draft = normalizeImageAdjustment(adjustment);
    applyDraft = onSave;
    frame.style.aspectRatio = aspect;
    image.onload = () => { status.textContent = ""; };
    image.onerror = () => { status.textContent = "Unable to load this image. Check the image URL."; };
    status.textContent = "Loading image...";
    image.src = imagePreviewSource(source);
    render();
    dialog.showModal();
  };
  const set = (adjustment) => {
    saved = normalizeImageAdjustment(adjustment);
    changed = true;
    applyImageAdjustment(preview, saved);
  };
  button.addEventListener("click", () => {
    if (!input.value.trim()) {
      input.focus();
      input.setCustomValidity("Enter an image URL before adjusting it.");
      input.reportValidity();
      return;
    }
    open(input.value, saved, (adjustment) => {
      set(adjustment);
      onApply();
    });
  });
  input.addEventListener("input", () => input.setCustomValidity(""));
  Object.entries(controls).forEach(([key, control]) => {
    control.oninput = () => {
      draft[key] = key === "image_fit" ? control.value : Number(control.value);
      render();
    };
  });
  frame.onpointerdown = (event) => {
    if (event.button !== 0) return;
    drag = { x: event.clientX, y: event.clientY, positionX: draft.image_position_x, positionY: draft.image_position_y };
    frame.setPointerCapture(event.pointerId);
  };
  frame.onpointermove = (event) => {
    if (!drag) return;
    const bounds = frame.getBoundingClientRect();
    draft.image_position_x = Math.round(Math.max(0, Math.min(100, drag.positionX - (event.clientX - drag.x) / bounds.width * 100)));
    draft.image_position_y = Math.round(Math.max(0, Math.min(100, drag.positionY - (event.clientY - drag.y) / bounds.height * 100)));
    render();
  };
  frame.onpointerup = () => { drag = null; };
  frame.onpointercancel = () => { drag = null; };
  dialog.querySelector("[data-image-reset]").onclick = () => {
    draft = normalizeImageAdjustment();
    render();
  };
  dialog.querySelector("[data-image-cancel]").onclick = () => dialog.close();
  dialog.querySelector("[data-image-apply]").onclick = () => {
    if (!image.complete || !image.naturalWidth) {
      status.textContent = "Load a valid image before applying adjustments.";
      return;
    }
    const adjustment = normalizeImageAdjustment(draft);
    dialog.close();
    applyDraft(adjustment);
  };
  dialog.querySelectorAll("[data-image-viewport]").forEach((control) => {
    control.onclick = () => {
      dialog.querySelectorAll("[data-image-viewport]").forEach((item) =>
        item.setAttribute("aria-pressed", String(item === control)));
      frame.dataset.viewport = control.dataset.imageViewport;
    };
  });
  return { value: () => saved, changes: () => changed ? saved : {}, set, open };
}
