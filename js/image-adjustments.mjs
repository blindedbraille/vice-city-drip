const defaults = { image_position_x: 50, image_position_y: 50, image_scale: 1, image_fit: "cover" };

export function normalizeImageAdjustment(record = {}) {
  const number = (value, fallback, min, max) => {
    const parsed = Number(value);
    return value !== undefined && value !== null && value !== "" && Number.isFinite(parsed)
      ? Math.min(max, Math.max(min, parsed)) : fallback;
  };
  return {
    image_position_x: number(record.image_position_x, 50, 0, 100),
    image_position_y: number(record.image_position_y, 50, 0, 100),
    image_scale: number(record.image_scale, 1, 1, 3),
    image_fit: record.image_fit === "contain" ? "contain" : "cover"
  };
}

export function imageAdjustmentStyle(record) {
  if (!record || !Object.keys(defaults).some((key) => record[key] != null)) return "";
  const value = normalizeImageAdjustment(record);
  return `--image-x:${value.image_position_x}%;--image-y:${value.image_position_y}%;--image-scale:${value.image_scale};--image-fit:${value.image_fit}`;
}

export function applyImageAdjustment(image, record) {
  const value = normalizeImageAdjustment(record);
  image.style.setProperty("--image-x", `${value.image_position_x}%`);
  image.style.setProperty("--image-y", `${value.image_position_y}%`);
  image.style.setProperty("--image-scale", value.image_scale);
  image.style.setProperty("--image-fit", value.image_fit);
}
