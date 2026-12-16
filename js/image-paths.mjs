export function imagePreviewSource(value) {
  const source = String(value ?? "").trim();
  if (!source || /^(https?:|data:image\/|blob:|\/\/)/i.test(source)) return source;

  const suffixIndex = source.search(/[?#]/);
  const pathname = suffixIndex < 0 ? source : source.slice(0, suffixIndex);
  const suffix = suffixIndex < 0 ? "" : source.slice(suffixIndex);
  const encodedPath = pathname.split("/").map((segment) => {
    try {
      return encodeURIComponent(decodeURIComponent(segment));
    } catch {
      return encodeURIComponent(segment);
    }
  }).join("/");
  return `${encodedPath}${suffix}`;
}
