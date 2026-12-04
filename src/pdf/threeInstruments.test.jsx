// End-to-end check of "Generate certificates" for a batch of 3 instruments:
// the same steps the bulk page takes per row (match masters through the real
// API, build the certificate, draw its PDF) and the merge into one PDF.
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

// The app loads fonts by URL ("/fonts/…"); in Node, point at the files.
vi.mock("./registerFonts", async () => {
  const { Font } = await import("@react-pdf/renderer");
  let registered = false;
  return {
    registerCertificateFonts() {
      if (registered) return;
      registered = true;
      const base = `${path.resolve("public/fonts")}/`;
      Font.register({
        family: "TimesNewRoman",
        fonts: [
          { src: `${base}LiberationSerif-Regular.ttf`, fontWeight: 400 },
          { src: `${base}LiberationSerif-Bold.ttf`, fontWeight: 700 },
          { src: `${base}LiberationSerif-Italic.ttf`, fontWeight: 400, fontStyle: "italic" },
          { src: `${base}LiberationSerif-BoldItalic.ttf`, fontWeight: 700, fontStyle: "italic" },
        ],
      });
    },
  };
});

import axios from "axios";
import React from "react";
import { pdf } from "@react-pdf/renderer";
import { PDFDocument } from "pdf-lib";
import { createApi } from "../../server/api.js";
import { createLocalSupabase } from "../../server/localSupabase.js";
import { buildBulkCertificates } from "../utils/buildBulkCertificates";
import { makeEmptyRow } from "../utils/emptyBulkRow";
import { incrementStringNumber } from "../utils/incrementStringNumber";
import SingleCertificateDocument from "./BulkCertificatesDocument";

const require = createRequire(import.meta.url);
const tables = {
  companies: [{ id: "C102", name: "Brilliant Calibration LLP", address: "Dombivali" }],
  uuc_registry: [],
  uuc_final: Object.values(require("../../server/__fixtures__/uuc_final.json")).flat(),
  master_fullnfinal: require("../../server/__fixtures__/master_fullnfinal.json"),
  uuc_cmc_ranges: [],
};
const api = createApi({ getSupabase: () => createLocalSupabase(() => tables) });

// Answer /api/* from the real API over the fixture tables, as the app does offline.
axios.defaults.adapter = async (config) => {
  const url = new URL(axios.getUri(config), "http://localhost");
  const res = await api.fetch(new Request(url.href));
  const data = await res.json().catch(() => null);
  if (res.status >= 400) {
    const error = new Error(data?.error || `HTTP ${res.status}`);
    error.response = { status: res.status, data };
    throw error;
  }
  return { data, status: res.status, statusText: "", headers: {}, config, request: {} };
};

const company = { id: "C102", name: "Brilliant Calibration LLP", address: "Dombivali" };
const batch = { startCertNo: "BI/2026/0100", srfNo: "SRF-1" };
const row = (key, instrumentId, descriptionOfUUC, unit, rangeMin, rangeMax) => ({
  ...makeEmptyRow(key),
  instrumentId,
  uuc_id: instrumentId,
  descriptionOfUUC,
  unit,
  rangeMin,
  rangeMax,
  leastCount: "0.01",
});

async function toBytes(stream) {
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
}

// Mirrors BulkCalibrationPage: one certificate per row, numbered in order, merged.
async function generate(rows) {
  const merged = await PDFDocument.create();
  const parts = [];
  for (const [sequence, entry] of rows.entries()) {
    const shifted = { ...batch, startCertNo: incrementStringNumber(batch.startCertNo, sequence) };
    const { certificates } = await buildBulkCertificates(company, [entry], shifted);
    const cert = certificates[0];
    const doc = await PDFDocument.load(await toBytes(await pdf(<SingleCertificateDocument cert={cert} />).toBuffer()));
    const pages = await merged.copyPages(doc, doc.getPageIndices());
    pages.forEach((page) => merged.addPage(page));
    parts.push({ certificateNo: cert.certificateNo, uucId: cert.uuc_id, pages: doc.getPageCount() });
  }
  return { parts, totalPages: merged.getPageCount() };
}

describe("Generate certificates with 3 instruments", () => {
  it("makes one certificate per instrument and puts all of them in the merged PDF", async () => {
    const { parts, totalPages } = await generate([
      // 0–1000 mm is past the caliper's authorized 0–600 mm: the range cap applies.
      row(0, "U-D03", "Digital Vernier Caliper", "mm", "0", "1000"),
      row(1, "U-P01", "Digital Pressure Gauge (Hydraulic Pressure)", "bar", "0", "35"),
      row(2, "U-A02", "Tachometer- Non Contact Type", "RPM", "100", "1000"),
    ]);
    expect(parts.map((p) => p.uucId)).toEqual(["U-D03", "U-P01", "U-A02"]);
    expect(parts.map((p) => p.certificateNo)).toEqual(["BI/2026/0100", "BI/2026/0101", "BI/2026/0102"]);
    expect(parts.every((p) => p.pages >= 1)).toBe(true);
    expect(totalPages).toBe(parts.reduce((sum, p) => sum + p.pages, 0));
  }, 60000);

  it("works for 3 instruments of the same type", async () => {
    const { parts, totalPages } = await generate([
      row(0, "U-D03", "Digital Vernier Caliper", "mm", "0", "150"),
      row(1, "U-D03", "Digital Vernier Caliper", "mm", "0", "300"),
      row(2, "U-D03", "Digital Vernier Caliper", "mm", "0", "1000"),
    ]);
    expect(parts).toHaveLength(3);
    expect(new Set(parts.map((p) => p.certificateNo)).size).toBe(3);
    expect(totalPages).toBe(parts.reduce((sum, p) => sum + p.pages, 0));
  }, 60000);
});
