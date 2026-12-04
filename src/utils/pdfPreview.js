import { isMobileDevice } from "./installMode";

/**
 * Whether the browser can show a multi-page PDF inline (in an <iframe>).
 *
 * Phones and tablets can't: iPhone/iPad (Safari, and the installed app) draw
 * only the first page of an embedded PDF, and Android Chrome draws none. On
 * those the generated certificates are listed one per instrument instead, so a
 * batch of 3 never looks like a batch of 1.
 */
export function canPreviewPdfInline({
  userAgent = "",
  maxTouchPoints = 0,
  pdfViewerEnabled,
} = {}) {
  if (pdfViewerEnabled === false) return false;
  return !isMobileDevice({ userAgent, maxTouchPoints });
}

export function browserPdfPreviewEnv() {
  if (typeof navigator === "undefined") return {};
  return {
    userAgent: navigator.userAgent || "",
    maxTouchPoints: navigator.maxTouchPoints || 0,
    pdfViewerEnabled: navigator.pdfViewerEnabled,
  };
}
