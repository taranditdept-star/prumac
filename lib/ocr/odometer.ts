// Odometer reading suggestion from a photo, entirely in the browser.
//
// tesseract.js is only imported when the driver taps "Read from photo", so it
// never touches the normal bundle or data plan. The first scan downloads the
// OCR engine + English model (~3 MB) from the public CDN; the browser caches it.
// The result is ONLY a suggestion: the driver always confirms the number.

export interface OdometerGuess {
  /** Best candidate, or null when no plausible number was found. */
  best: number | null;
  /** Other plausible numbers, best first (max 3). */
  others: number[];
}

/** Grayscale + contrast stretch + upscale, which helps Tesseract on dash LCDs. */
async function preprocess(file: Blob): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(2, 1600 / Math.max(bmp.width, bmp.height)) || 1;
    const w = Math.round(bmp.width * scale);
    const h = Math.round(bmp.height * scale);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.drawImage(bmp, 0, 0, w, h);
    const img = ctx.getImageData(0, 0, w, h);
    const d = img.data;
    let min = 255;
    let max = 0;
    for (let i = 0; i < d.length; i += 4) {
      const g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      d[i] = g;
      if (g < min) min = g;
      if (g > max) max = g;
    }
    const span = Math.max(1, max - min);
    for (let i = 0; i < d.length; i += 4) {
      const v = ((d[i] - min) / span) * 255;
      d[i] = d[i + 1] = d[i + 2] = v;
    }
    ctx.putImageData(img, 0, 0);
    return await new Promise<Blob>((res) => canvas.toBlob((b) => res(b ?? file), "image/png"));
  } catch {
    return file;
  }
}

/** Pull digit runs out of OCR text and rank them against the last reading. */
export function pickReading(text: string, lastKm: number | null): OdometerGuess {
  const runs = (text.replace(/[oO]/g, "0").match(/\d[\d\s.,]{2,9}\d/g) ?? [])
    .map((r) => r.replace(/[\s,]/g, ""))
    .map((r) => {
      // Odometers show at most one decimal; "123456.7" or "1234567" (last digit = tenths on some dashes)
      const n = Number(r.replace(/\.(?=.*\.)/g, ""));
      return Number.isFinite(n) ? n : NaN;
    })
    .filter((n) => Number.isFinite(n) && n >= 100 && n < 2_000_000);

  const uniq = [...new Set(runs)];
  if (uniq.length === 0) return { best: null, others: [] };

  const score = (n: number) => {
    if (lastKm == null || !Number.isFinite(lastKm) || lastKm <= 0) return -String(Math.trunc(n)).length; // prefer longest
    const diff = n - lastKm;
    if (diff >= -1 && diff <= 2000) return 1_000_000 - diff; // plausible: closest above last
    return -Math.abs(diff);
  };
  // Also try reading the last digit as tenths (many dashes show 6 digits + a tenths wheel).
  const expanded = uniq.flatMap((n) => (Number.isInteger(n) && n >= 1000 ? [n, n / 10] : [n]));
  const ranked = [...new Set(expanded)].sort((a, b) => score(b) - score(a));
  const plausible = lastKm != null && lastKm > 0 ? ranked.filter((n) => n >= lastKm - 1 && n <= lastKm + 2000) : ranked;
  const list = plausible.length ? plausible : [];
  return { best: list[0] ?? null, others: list.slice(1, 4) };
}

export async function readOdometer(
  file: Blob,
  lastKm: number | null,
  onProgress?: (pct: number) => void,
): Promise<OdometerGuess> {
  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker("eng", 1, {
    logger: (m: { status: string; progress: number }) => {
      if (m.status === "recognizing text" && onProgress) onProgress(Math.round(m.progress * 100));
    },
  });
  try {
    await worker.setParameters({
      tessedit_char_whitelist: "0123456789.",
      // '11' = sparse text: find digit groups anywhere on the dash photo.
      tessedit_pageseg_mode: "11" as never,
    });
    const { data } = await worker.recognize(await preprocess(file));
    return pickReading(data.text ?? "", lastKm);
  } finally {
    await worker.terminate();
  }
}
