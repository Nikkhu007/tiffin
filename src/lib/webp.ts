const MAX_OUTPUT_BYTES = 2 * 1024 * 1024; // 2 MB Supabase bucket limit
const MAX_WIDTH = 1200;
const ALLOWED_INPUT = new Set(["image/jpeg", "image/png", "image/webp"]);

/**
 * Client-side image optimizer: validates file type/size, resizes down to <=1200px wide,
 * and encodes as WebP (<=2 MB) before uploading to Supabase Storage.
 */
export async function convertImageToWebp(file: File): Promise<Blob> {
  if (!ALLOWED_INPUT.has(file.type)) {
    throw new Error("Please select a JPEG, PNG, or WebP image.");
  }
  if (file.size > 10 * 1024 * 1024) {
    throw new Error("Source image must be under 10 MB.");
  }

  const bitmap = await createImageBitmap(file);
  const scale = bitmap.width > MAX_WIDTH ? MAX_WIDTH / bitmap.width : 1;
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is unavailable in this browser.");
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();

  const encode = (quality: number) =>
    new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", quality));

  let blob = await encode(0.82);
  if (blob && blob.size > MAX_OUTPUT_BYTES) {
    blob = await encode(0.65);
  }
  if (!blob) throw new Error("Could not encode image as WebP.");
  if (blob.size > MAX_OUTPUT_BYTES) {
    throw new Error("Compressed WebP is still over 2 MB. Try a smaller photo.");
  }
  return blob;
}
