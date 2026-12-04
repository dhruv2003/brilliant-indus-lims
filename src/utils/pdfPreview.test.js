import { describe, expect, it } from "vitest";
import { canPreviewPdfInline } from "./pdfPreview";

const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const IPAD_AS_MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
const DESKTOP_CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";

describe("canPreviewPdfInline", () => {
  it("previews inline on desktop browsers", () => {
    expect(canPreviewPdfInline({ userAgent: DESKTOP_CHROME, pdfViewerEnabled: true })).toBe(true);
    expect(canPreviewPdfInline({ userAgent: IPAD_AS_MAC, maxTouchPoints: 0 })).toBe(true);
  });

  it("lists certificates on iPhone and iPad, which show only page one of an embedded PDF", () => {
    expect(canPreviewPdfInline({ userAgent: IPHONE, maxTouchPoints: 5, pdfViewerEnabled: true })).toBe(false);
    expect(canPreviewPdfInline({ userAgent: IPAD_AS_MAC, maxTouchPoints: 5, pdfViewerEnabled: true })).toBe(false);
  });

  it("lists certificates on Android", () => {
    expect(canPreviewPdfInline({ userAgent: ANDROID, maxTouchPoints: 5 })).toBe(false);
  });

  it("lists certificates when the browser says it has no PDF viewer", () => {
    expect(canPreviewPdfInline({ userAgent: DESKTOP_CHROME, pdfViewerEnabled: false })).toBe(false);
  });
});
