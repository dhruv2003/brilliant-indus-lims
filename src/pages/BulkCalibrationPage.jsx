import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import saveAs from "file-saver";
import {
  Container,
  Box,
  Paper,
  Typography,
  Button,
  Table,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
  TableContainer,
  Stack,
  Alert,
  Grid,
  TextField,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogContentText,
  DialogActions,
  Menu,
  MenuItem,
  ListItemIcon,
  ListItemText,
  Divider,
  Chip,
  LinearProgress,
  Tooltip,
  Collapse,
  useMediaQuery,
} from "@mui/material";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import MobileBulkList from "../components/bulk/MobileBulkList";
import AddIcon from "@mui/icons-material/Add";
import KeyboardArrowDownIcon from "@mui/icons-material/KeyboardArrowDown";
import FolderOpenOutlinedIcon from "@mui/icons-material/FolderOpenOutlined";
import SaveOutlinedIcon from "@mui/icons-material/SaveOutlined";
import NoteAddOutlinedIcon from "@mui/icons-material/NoteAddOutlined";
import BusinessOutlinedIcon from "@mui/icons-material/BusinessOutlined";
import SpeedOutlinedIcon from "@mui/icons-material/SpeedOutlined";
import PrecisionManufacturingOutlinedIcon from "@mui/icons-material/PrecisionManufacturingOutlined";
import ScienceOutlinedIcon from "@mui/icons-material/ScienceOutlined";
import CloudDoneOutlinedIcon from "@mui/icons-material/CloudDoneOutlined";
import PictureAsPdfOutlinedIcon from "@mui/icons-material/PictureAsPdfOutlined";
import CompanyLookupBar from "../components/bulk/CompanyLookupBar";
import BulkRow from "../components/bulk/BulkRow";
import { stickyCellSx } from "../components/bulk/stickyColumns";
import NewCompanyDialog from "../components/bulk/NewCompanyDialog";
import NewInstrumentDialog from "../components/bulk/NewInstrumentDialog";
import NewMasterDialog from "../components/bulk/NewMasterDialog";
import { isRowEmpty } from "../utils/emptyBulkRow";
import { serializeJob, deserializeJob, isJobFile, filledRowCount } from "../utils/jobSerialization";
import { useNotify } from "../context/NotifyContext";
import { useAuth } from "../auth/AuthProvider";
import { useBulkEntries } from "../hooks/useBulkEntries";
import { buildBulkCertificates } from "../utils/buildBulkCertificates";
import { collectBulkRangeWarnings } from "../utils/bulkRangeWarnings";
import { Switch, FormControlLabel } from "@mui/material";
import { rowStatus, collectOverdueMasterWarnings } from "../utils/rowStatus";
import { incrementStringNumber } from "../utils/incrementStringNumber";
import { QA_INJECT_CATEGORIES } from "../utils/qaInjectCategories";
import dayjs from "dayjs";
import { DatePicker } from "@mui/x-date-pickers/DatePicker";
import AnimatedCount from "../components/common/AnimatedCount";
import CollapseAlert from "../components/common/CollapseAlert";

const SAVE_SHORTCUT =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || "")
    ? "⌘S"
    : "Ctrl+S";
import { loadPdfRuntime } from "../pdf/pdfRuntime";
import { preloadPdfWorker, renderCertificatePdf, yieldToBrowser } from "../pdf/renderCertificatePdf";
import { BIG_JOB_ROWS, bulkRowsRendered, runWithBusyOverlay } from "../utils/busyOverlay";
import { batchFileBase, certificateFileName } from "../utils/pdfFileNames";
import { browserPdfPreviewEnv, canPreviewPdfInline } from "../utils/pdfPreview";

const COLUMN_HEADERS = [
  "Sr. No",
  "Description of UUC",
  "Make",
  "Location",
  "Range Min",
  "Range Max",
  "LC",
  "Accuracy",
  "Points",
  "Id No.",
  "Cal Date",
  "Due Date",
  "Result Template",
  "Matched Master",
  "Actions",
];

function hasRowKey(row) {
  return row != null && row.key != null && row.key !== "";
}

function canPreviewRow(row) {
  if (!row) return false;
  const id = String(row.uuc_id || row.instrumentId || "").trim().toUpperCase();
  return Boolean(id && id !== "U" && id !== "U-");
}

function certificateSequence(allRows, index) {
  let sequence = 0;
  for (let i = 0; i < index; i += 1) {
    if (canPreviewRow(allRows[i])) sequence += 1;
  }
  return sequence;
}

function previewHash(row, company, batch, sequence) {
  const {
    instrumentLoading,
    masterLoading,
    instrumentError,
    masterError,
    copyError,
    ...rest
  } = row;
  return JSON.stringify({
    sequence,
    company: {
      id: company?.id || "",
      name: company?.name || "",
      address: company?.address || "",
    },
    batch,
    row: {
      ...rest,
      calDate: row.calDate?.valueOf?.() ?? "",
      dueDate: row.dueDate?.valueOf?.() ?? "",
    },
  });
}

export default function BulkCalibrationPage() {
  const {
    company,
    setCompany,
    rows,
    setRows,
    patchRow,
    addElectroCustomPoint,
    removeElectroCustomPoint,
    handleInstrumentBlur,
    handleRangeBlur,
    handleReadingInputsBlur,
    handleCopyRow,
    handleCopyAbove,
    handleDeleteRow,
    handleLocationChange,
    injectQaCategory,
    batchDetails,
    setBatchDetails,
    lastSavedAt,
    restoredSession,
    startNewJob,
    dismissRestoredNotice,
  } = useBulkEntries();
  const notify = useNotify();
  // Phones and small tablets get cards + a full-screen form instead of the wide grid.
  const isPhone = useMediaQuery((theme) => theme.breakpoints.down("md"));
  const [batchOpen, setBatchOpen] = useState(false);
  const { can } = useAuth();
  const canAddCompanyUuc = can("add_company_uuc");
  const canAddMaster = can("add_master");
  const canGenerate = can("generate_certificates");
  const [addMenuAnchor, setAddMenuAnchor] = useState(null);
  const [jobMenuAnchor, setJobMenuAnchor] = useState(null);
  const [confirmNewJob, setConfirmNewJob] = useState(false);
  const [progress, setProgress] = useState(null);

  const [newCompanyOpen, setNewCompanyOpen] = useState(false);
  const [newInstrumentOpen, setNewInstrumentOpen] = useState(false);
  const [newMasterOpen, setNewMasterOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [warningRows, setWarningRows] = useState([]);
  // Big jobs: draw the page first with an "Opening your job…" overlay, then
  // the rows (drawing 100+ rows can keep the page busy for a while).
  const [showRows, setShowRows] = useState(() => rows.length <= BIG_JOB_ROWS);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  useEffect(() => {
    if (showRows) return;
    const total = rowsRef.current.length;
    const count = rowsRef.current.filter((row) => !isRowEmpty(row)).length;
    const rendered = bulkRowsRendered(total);
    runWithBusyOverlay(
      {
        title: "Opening your job…",
        detail: `${count} instrument${count === 1 ? "" : "s"}. Big jobs take a little while to load.`,
      },
      () => setShowRows(true),
      { until: () => rendered() || !mountedRef.current },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const warningRowSet = useMemo(() => new Set(warningRows), [warningRows]);
  const [rangeReview, setRangeReview] = useState(null);
  const [showInjectModal, setShowInjectModal] = useState(false);
  const [submitAlert, setSubmitAlert] = useState(null);
  const [pdfUrl, setPdfUrl] = useState(null);
  const [hasPreview, setHasPreview] = useState(false);
  const [generatedParts, setGeneratedParts] = useState([]);
  const [zipping, setZipping] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const previewUrlRef = useRef(null);
  // Phones and tablets can't show a multi-page PDF inline (iPhone/iPad draw only
  // page one, Android none), so there the certificates are listed instead.
  const [inlinePdf] = useState(() => canPreviewPdfInline(browserPdfPreviewEnv()));
  const partUrls = useMemo(
    () => (inlinePdf ? [] : generatedParts.map((part) => URL.createObjectURL(part.blob))),
    [inlinePdf, generatedParts],
  );
  useEffect(() => () => partUrls.forEach((url) => URL.revokeObjectURL(url)), [partUrls]);
  const fileInputRef = useRef(null);
  const pdfCache = useRef(new Map());
  const renderJobs = useRef(new Map());
  const activeRowRef = useRef(null);
  const rowsRef = useRef(rows);
  const companyRef = useRef(company);
  const batchRef = useRef(batchDetails);
  rowsRef.current = rows;
  companyRef.current = company;
  batchRef.current = batchDetails;

  const patchBatchDetails = (field) => (e) => {
    setBatchDetails((prev) => ({ ...prev, [field]: e.target.value }));
  };

  const dateLabel = (value) => {
    if (value && typeof value.format === "function") return value.format("YYYY-MM-DD");
    if (value) return String(value);
    return new Date().toISOString().split("T")[0];
  };

  const handleSaveJobFile = () => {
    setJobMenuAnchor(null);
    if (rows.length === 0 || rows.every(isRowEmpty)) {
      notify("Nothing to save yet — add at least one instrument row.", "warning");
      return;
    }

    const jobData = serializeJob({ company, batchDetails, rows });

    const safeClientName = company.name
      ? company.name.replace(/[^a-zA-Z0-9]/g, "_")
      : "UnknownClient";
    const calDateRaw = dateLabel(rows[0]?.calDate);
    const safeDate = calDateRaw.replace(/[^a-zA-Z0-9]/g, "-");
    const iteration = Date.now().toString().slice(-4);
    const fileName = `${safeClientName}_${safeDate}_${iteration}.json`;

    const blob = new Blob([JSON.stringify(jobData, null, 2)], { type: "application/json" });
    saveAs(blob, fileName);
    notify(`Saved job file ${fileName}`, "success");
  };

  const saveJobRef = useRef(handleSaveJobFile);
  saveJobRef.current = handleSaveJobFile;
  useEffect(() => {
    const onKeyDown = (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "s") return;
      e.preventDefault();
      if (e.repeat) return;
      saveJobRef.current();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const handleLoadJobFile = (event) => {
    const file = event.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const importedData = JSON.parse(e.target.result);
        if (!isJobFile(importedData)) {
          event.target.value = null;
          notify(
            `"${file.name}" isn't a job file saved by this app. Nothing was changed.`,
            "error",
          );
          return;
        }
        const loaded = deserializeJob(importedData);
        event.target.value = null;
        const apply = () => {
          setCompany(loaded.company);
          setBatchDetails(loaded.batchDetails);
          if (loaded.rows) setRows(loaded.rows);
        };
        const count = filledRowCount(loaded.rows || []);
        const done = () => notify("Job file loaded. Check the dates before generating.", "success");
        if ((loaded.rows || []).length > BIG_JOB_ROWS) {
          const rendered = bulkRowsRendered(loaded.rows.length);
          runWithBusyOverlay(
            { title: "Loading job file…", detail: `${count} instruments. Big jobs take a little while to load.` },
            apply,
            { until: () => rendered() || !mountedRef.current },
          ).then(done);
        } else {
          apply();
          done();
        }
      } catch (error) {
        console.error("Failed to parse Job File:", error);
        event.target.value = null;
        notify(`"${file.name}" couldn't be read as a job file. Nothing was changed.`, "error");
      }
    };
    reader.readAsText(file);
  };

  const handleBulkInject = async (category) => {
    const result = await injectQaCategory(category);
    if (!result?.ok) {
      notify(`Test data for ${category} coming soon.`, "info");
      return;
    }
    setShowInjectModal(false);
  };

  const renderRowInBackground = async (rowIndex) => {
    const allRows = rowsRef.current;
    const row = allRows?.[rowIndex];
    const companyNow = companyRef.current;
    const batchNow = batchRef.current;
    if (!hasRowKey(row) || !canPreviewRow(row) || !companyNow?.id || !companyNow?.name) return false;

    const sequence = certificateSequence(allRows, rowIndex);
    const hash = previewHash(row, companyNow, batchNow, sequence);
    if (pdfCache.current.get(row.key)?.hash === hash) return true;

    const inFlight = renderJobs.current.get(row.key);
    if (inFlight) {
      try {
        await inFlight;
      } catch {
        // The in-flight render already logged its own failure.
      }
      if (pdfCache.current.get(row.key)?.hash === hash) return true;
    }

    const job = (async () => {
      const shiftedBatch = {
        ...batchNow,
        startCertNo:
          incrementStringNumber(batchNow.startCertNo, sequence) || batchNow.startCertNo,
      };
      const { certificates } = await buildBulkCertificates(companyNow, [row], shiftedBatch);
      const cert = certificates[0];
      if (!cert) return;
      const blob = await renderCertificatePdf(cert);
      pdfCache.current.set(row.key, {
        hash,
        blob,
        certificateNo: cert.certificateNo,
        uucId: row.uuc_id || row.instrumentId || "",
      });
    })();
    renderJobs.current.set(row.key, job);
    try {
      await job;
      return pdfCache.current.get(row.key)?.hash === hash;
    } catch (error) {
      console.error(`Failed to background render row ${rowIndex}:`, error);
      return false;
    } finally {
      if (renderJobs.current.get(row.key) === job) renderJobs.current.delete(row.key);
    }
  };

  const rowFocusRef = useRef(null);
  rowFocusRef.current = (currentRowIndex) => {
    const previousRowIndex = activeRowRef.current;
    const previousRow = rowsRef.current?.[previousRowIndex];
    if (
      previousRowIndex != null &&
      previousRowIndex !== currentRowIndex &&
      (previousRow?.uuc_id || previousRow?.instrumentId)
    ) {
      renderRowInBackground(previousRowIndex).catch(() => {});
    }
    activeRowRef.current = currentRowIndex;
  };
  // Stable identity so memoised BulkRows don't re-render on every page render.
  const handleRowFocus = useCallback((index) => rowFocusRef.current(index), []);

  useEffect(() => {
    loadPdfRuntime().catch(() => {});
    preloadPdfWorker();
  }, []);

  // Pre-render certificates in the background so Generate is quick. One row at
  // a time, yielding to the browser between rows (the drawing itself happens
  // in a Web Worker), and a newer pass cancels an older one.
  const backgroundPass = useRef(0);
  const generatingRef = useRef(false);
  useEffect(() => {
    if (!company?.id || !company?.name) return undefined;
    const pass = ++backgroundPass.current;
    const timer = setTimeout(async () => {
      const count = rowsRef.current.length;
      for (let index = 0; index < count; index += 1) {
        if (backgroundPass.current !== pass || generatingRef.current) return;
        const row = rowsRef.current[index];
        if (!hasRowKey(row) || !canPreviewRow(row)) continue;
        await yieldToBrowser();
        await renderRowInBackground(index).catch(() => {});
      }
    }, 800);
    return () => clearTimeout(timer);
  }, [company?.id, company?.name, rows]);

  const generateCertificates = async () => {
    setSubmitting(true);
    setSubmitAlert(null);
    try {
      if (!company?.id || !company?.name) {
        throw new Error("Fetch a company before submitting.");
      }
      const currentRows = rowsRef.current;
      const { PDFDocument } = await loadPdfRuntime();
      const merged = await PDFDocument.create();
      const skipped = [];
      const indexes = [];
      for (let i = 0; i < currentRows.length; i += 1) {
        if (hasRowKey(currentRows[i]) && canPreviewRow(currentRows[i])) indexes.push(i);
      }
      generatingRef.current = true;
      backgroundPass.current += 1; // stop any background pass; Generate takes over
      setProgress({ done: 0, total: indexes.length });
      for (let n = 0; n < indexes.length; n += 1) {
        await yieldToBrowser();
        await renderRowInBackground(indexes[n]).catch(() => {});
        setProgress({ done: n + 1, total: indexes.length });
      }
      let produced = 0;
      const parts = [];
      for (const i of indexes) {
        const row = currentRows?.[i];
        const cached = hasRowKey(row) ? pdfCache.current.get(row.key) : null;
        if (!cached?.blob) {
          skipped.push(`Row ${i + 1}: no matching master or incomplete data`);
          continue;
        }
        await yieldToBrowser();
        const partBytes = await cached.blob.arrayBuffer();
        const partDoc = await PDFDocument.load(partBytes);
        const pages = await merged.copyPages(partDoc, partDoc.getPageIndices());
        pages.forEach((page) => merged.addPage(page));
        produced += 1;
        parts.push({ blob: cached.blob, certificateNo: cached.certificateNo, uucId: cached.uucId });
      }
      if (!produced) {
        throw new Error(skipped[0] || "No rows were complete enough to generate certificates.");
      }
      const mergedBytes = await merged.save();
      const pdfBytes = mergedBytes.buffer.slice(
        mergedBytes.byteOffset,
        mergedBytes.byteOffset + mergedBytes.byteLength,
      );
      const pdfBlob = new Blob([pdfBytes], { type: "application/pdf" });
      const url = URL.createObjectURL(pdfBlob);
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = url;
      setIsClosing(false);
      setPdfUrl(url);
      setGeneratedParts(parts);
      setHasPreview(true);
      if (skipped.length) {
        setSubmitAlert({
          severity: "warning",
          message: `Generated ${produced} certificate(s). Skipped: ${skipped.join("; ")}`,
        });
      } else {
        setSubmitAlert(null);
      }
    } catch (err) {
      setSubmitAlert({
        severity: "error",
        message: err.message || "Could not generate certificates",
      });
    } finally {
      generatingRef.current = false;
      setSubmitting(false);
      setProgress(null);
    }
  };

  const handleSubmit = () => {
    if (!canGenerate) {
      notify("Your role can't generate certificates. Ask an admin.", "warning");
      return;
    }
    const rangeReviewResult = collectBulkRangeWarnings(rows);
    const overdueReview = collectOverdueMasterWarnings(rows);
    const review = {
      warnings: [...rangeReviewResult.warnings, ...overdueReview.warnings],
      problemIndices: [
        ...new Set([...rangeReviewResult.problemIndices, ...overdueReview.problemIndices]),
      ].sort((a, b) => a - b),
    };
    if (review.warnings.length) {
      setRangeReview(review);
      return;
    }
    setWarningRows([]);
    generateCertificates();
  };

  const cancelRangeReview = () => {
    setWarningRows(rangeReview?.problemIndices || []);
    setRangeReview(null);
  };

  const proceedRangeReview = () => {
    setRangeReview(null);
    setWarningRows([]);
    generateCertificates();
  };

  const downloadBase = () =>
    batchFileBase({
      companyName: company?.name,
      companyId: company?.id,
      date: batchDetails?.dateOfIssue,
    });

  const handleDownloadZip = async () => {
    if (!generatedParts.length || zipping) return;
    setZipping(true);
    try {
      const { default: JSZip } = await import("jszip");
      const zip = new JSZip();
      const used = new Set();
      generatedParts.forEach((part) => {
        zip.file(certificateFileName(part, used), part.blob);
      });
      const zipBlob = await zip.generateAsync({ type: "blob" });
      const zipName = `${downloadBase()}.zip`;
      saveAs(zipBlob, zipName);
      notify(`Saved ${generatedParts.length} certificate PDF(s) in ${zipName}`, "success");
    } catch (error) {
      console.error("Failed to build ZIP:", error);
      notify("Couldn't create the ZIP file. Try again.", "error");
    } finally {
      setZipping(false);
    }
  };

  const handleBackToEdit = () => {
    const url = previewUrlRef.current;
    setGeneratedParts([]);
    setIsClosing(true);
    setTimeout(() => {
      setHasPreview(false);
      setTimeout(() => {
        if (previewUrlRef.current === url) {
          if (url) URL.revokeObjectURL(url);
          previewUrlRef.current = null;
          setPdfUrl(null);
        }
        setIsClosing(false);
      }, 400);
    }, 10);
  };

  const showPreview = hasPreview && !isClosing;

  const filledRows = rows.filter((row) => !isRowEmpty(row));
  const restoredNotice = (() => {
    if (!restoredSession) return "";
    const count = filledRowCount(restoredSession.rows);
    const saved = restoredSession.savedAt ? dayjs(restoredSession.savedAt) : null;
    let when = "";
    if (saved?.isValid()) {
      when = saved.isSame(dayjs(), "day")
        ? ` today at ${saved.format("HH:mm")}`
        : saved.isSame(dayjs().subtract(1, "day"), "day")
          ? ` yesterday at ${saved.format("HH:mm")}`
          : ` on ${saved.format("DD/MM/YYYY HH:mm")}`;
    }
    const who = restoredSession.company?.name ? ` for ${restoredSession.company.name}` : "";
    return `Picked up where you left off: ${count} instrument ${count === 1 ? "row" : "rows"}${who}, last saved${when}. Check the starting Cert/ULR numbers and dates before generating.`;
  })();
  const matchedCount = filledRows.filter(
    (row) => Array.isArray(row.masters) && row.masters.length > 0,
  ).length;
  // Per-row status, cached by row object so unchanged rows aren't recomputed.
  const statusCacheRef = useRef(new WeakMap());
  const statuses = useMemo(() => {
    const cache = statusCacheRef.current;
    return rows.map((row) => {
      if (!row || typeof row !== "object") return { level: "empty", messages: [], text: "" };
      let entry = cache.get(row);
      if (!entry) {
        const status = rowStatus(row);
        entry = { ...status, text: status.messages.join(" · ") };
        cache.set(row, entry);
      }
      return entry;
    });
  }, [rows]);
  const readyCount = useMemo(
    () => statuses.filter((status) => status.level === "ready").length,
    [statuses],
  );
  const attentionCount = useMemo(
    () => statuses.filter((status) => status.level === "error" || status.level === "warning").length,
    [statuses],
  );
  const [onlyProblems, setOnlyProblems] = useState(false);
  // Rows shown while the filter is on stay visible once shown, so fixing a row
  // while typing in it doesn't make it vanish from under the cursor.
  const shownProblemKeysRef = useRef(new Set());
  const toggleOnlyProblems = () => {
    shownProblemKeysRef.current = new Set();
    setOnlyProblems((value) => !value);
  };
  const isRowVisible = (row, index) => {
    if (!onlyProblems) return true;
    const level = statuses[index]?.level;
    if (level === "error" || level === "warning") {
      shownProblemKeysRef.current.add(row.key);
      return true;
    }
    return shownProblemKeysRef.current.has(row.key);
  };
  const jumpToNextProblem = () => {
    const total = rows.length;
    if (!total) return;
    const start = activeRowRef.current ?? -1;
    for (let step = 1; step <= total; step += 1) {
      const target = (((start + step) % total) + total) % total;
      const level = statuses[target]?.level;
      if (level !== "error" && level !== "warning") continue;
      const element = document.querySelector(`[data-bulk-row="${target}"]`);
      if (!element) continue;
      element.scrollIntoView({ block: "center", behavior: "smooth" });
      const input =
        element.querySelector(
          'input[data-bulk-grid="1"]:not(:disabled), select[data-bulk-grid="1"]:not(:disabled)',
        ) || element.querySelector("input:not(:disabled):not([type='hidden'])");
      input?.focus({ preventScroll: true });
      return;
    }
  };
  const readyToGenerate = Boolean(company?.id && company?.name) && filledRows.length > 0;
  const savedLabel = lastSavedAt
    ? `Autosaved ${new Date(lastSavedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
    : null;

  const mobileRowProps = useMemo(
    () => ({
      patchRow,
      addElectroCustomPoint,
      removeElectroCustomPoint,
      onInstrumentBlur: handleInstrumentBlur,
      onRangeBlur: handleRangeBlur,
      onReadingInputsBlur: handleReadingInputsBlur,
      onCopyRow: handleCopyRow,
      onCopyAbove: handleCopyAbove,
      onDeleteRow: handleDeleteRow,
      onLocationChange: handleLocationChange,
      onRowFocus: handleRowFocus,
    }),
    [patchRow, addElectroCustomPoint, removeElectroCustomPoint, handleInstrumentBlur, handleRangeBlur,
      handleReadingInputsBlur, handleCopyRow, handleCopyAbove, handleDeleteRow, handleLocationChange, handleRowFocus],
  );

  return (
    <Container
      maxWidth={false}
      sx={{
        py: 2.5,
        px: { xs: 2, md: 4 },
        ...(showPreview
          ? { height: "calc(100vh - 52px)", display: "flex", flexDirection: "column" }
          : {}),
      }}
    >
      <Box
        sx={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 1.5,
          mb: 2,
          flexShrink: 0,
        }}
      >
        <Box>
          <Typography variant="h5" sx={{ fontWeight: "bold" }}>
            {showPreview ? "Certificate Preview" : "Bulk Calibration Entries"}
          </Typography>
          {!showPreview && (
            <Typography variant="body2" color="text.secondary">
              Pick the customer, fill one row per instrument, then generate all certificates as one PDF.
            </Typography>
          )}
        </Box>
        {!showPreview && (
          <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: "center", flexWrap: "wrap" }}>
            {savedLabel && (
              <Tooltip describeChild title={`Your work is saved in this browser automatically. Use “Job file → Save” (${SAVE_SHORTCUT}) to keep a copy or move it to another computer.`}>
                <Chip
                  key={savedLabel}
                  className="bil-fade"
                  size="small"
                  variant="outlined"
                  icon={<CloudDoneOutlinedIcon fontSize="small" />}
                  label={savedLabel}
                  tabIndex={0}
                  sx={{ color: "text.secondary" }}
                />
              </Tooltip>
            )}
            <input
              type="file"
              accept=".json,application/json"
              aria-label="Load job file"
              ref={fileInputRef}
              style={{ display: "none" }}
              onChange={handleLoadJobFile}
            />
            <Tooltip describeChild title={`Load, save (${SAVE_SHORTCUT}) or start a new job`}>
              <Button
                variant="outlined"
                size="small"
                endIcon={<KeyboardArrowDownIcon />}
                aria-haspopup="menu"
                aria-expanded={Boolean(jobMenuAnchor)}
                onClick={(e) => setJobMenuAnchor(e.currentTarget)}
              >
                Job file
              </Button>
            </Tooltip>
            <Menu
              anchorEl={jobMenuAnchor}
              open={Boolean(jobMenuAnchor)}
              onClose={() => setJobMenuAnchor(null)}
            >
              <MenuItem
                onClick={() => {
                  setJobMenuAnchor(null);
                  fileInputRef.current?.click();
                }}
              >
                <ListItemIcon><FolderOpenOutlinedIcon fontSize="small" /></ListItemIcon>
                <ListItemText primary="Load job file…" />
              </MenuItem>
              <MenuItem onClick={handleSaveJobFile}>
                <ListItemIcon><SaveOutlinedIcon fontSize="small" /></ListItemIcon>
                <ListItemText primary="Save job file" />
                <Typography component="kbd" variant="caption" sx={{ ml: 2, color: "text.secondary" }}>
                  {SAVE_SHORTCUT}
                </Typography>
              </MenuItem>
              <Divider />
              <MenuItem
                onClick={() => {
                  setJobMenuAnchor(null);
                  setConfirmNewJob(true);
                }}
              >
                <ListItemIcon><NoteAddOutlinedIcon fontSize="small" /></ListItemIcon>
                <ListItemText primary="Start new job" secondary="Clears the current rows" />
              </MenuItem>
            </Menu>
            <Button
              variant="contained"
              size="small"
              startIcon={<AddIcon />}
              endIcon={<KeyboardArrowDownIcon />}
              onClick={(e) => setAddMenuAnchor(e.currentTarget)}
            >
              Add record
            </Button>
            <Menu
              anchorEl={addMenuAnchor}
              open={Boolean(addMenuAnchor)}
              onClose={() => setAddMenuAnchor(null)}
            >
              <MenuItem
                disabled={!canAddCompanyUuc}
                onClick={() => {
                  setAddMenuAnchor(null);
                  setNewCompanyOpen(true);
                }}
              >
                <ListItemIcon><BusinessOutlinedIcon fontSize="small" /></ListItemIcon>
                <ListItemText primary="New company" />
              </MenuItem>
              <MenuItem
                disabled={!canAddCompanyUuc}
                onClick={() => {
                  setAddMenuAnchor(null);
                  setNewInstrumentOpen(true);
                }}
              >
                <ListItemIcon><SpeedOutlinedIcon fontSize="small" /></ListItemIcon>
                <ListItemText primary="New UUC instrument" />
              </MenuItem>
              <MenuItem
                disabled={!canAddMaster}
                onClick={() => {
                  setAddMenuAnchor(null);
                  setNewMasterOpen(true);
                }}
              >
                <ListItemIcon><PrecisionManufacturingOutlinedIcon fontSize="small" /></ListItemIcon>
                <ListItemText primary="New master equipment" />
              </MenuItem>
            </Menu>
            {import.meta.env.DEV && (
              <Tooltip describeChild title="Developer only — hidden in production builds">
                <Button
                  type="button"
                  variant="outlined"
                  color="error"
                  size="small"
                  startIcon={<ScienceOutlinedIcon />}
                  onClick={() => setShowInjectModal(true)}
                >
                  QA inject
                </Button>
              </Tooltip>
            )}
          </Stack>
        )}
      </Box>

      <Box sx={{ display: hasPreview && !isClosing ? "none" : "block", width: "100%" }}>
          <CollapseAlert
              open={Boolean(restoredSession)}
              severity="info"
              sx={{ mb: 2, flexWrap: { xs: "wrap", sm: "nowrap" }, "& .MuiAlert-action": { ml: { xs: 0, sm: "auto" } } }}
              action={
                <Stack direction="row" spacing={1}>
                  <Button color="inherit" size="small" onClick={dismissRestoredNotice}>
                    Keep
                  </Button>
                  <Button color="inherit" size="small" onClick={() => setConfirmNewJob(true)}>
                    Start new job
                  </Button>
                </Stack>
              }
            >
              {restoredNotice}
          </CollapseAlert>
          <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
            {isPhone && company?.id && (
              <Stack
                direction="row"
                component="button"
                type="button"
                onClick={() => setBatchOpen((o) => !o)}
                aria-expanded={batchOpen}
                sx={{ alignItems: "center", width: "100%", p: 0, border: 0, bgcolor: "transparent", font: "inherit", textAlign: "left", cursor: "pointer", color: "inherit" }}
              >
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography variant="subtitle2" noWrap>
                    {company.id}{company.name ? ` · ${company.name}` : ""}
                  </Typography>
                  <Typography variant="caption" color="text.secondary" noWrap component="div">
                    {[batchDetails.startCertNo && `Cert ${batchDetails.startCertNo}`, batchDetails.srfNo && `SRF ${batchDetails.srfNo}`]
                      .filter(Boolean)
                      .join(" · ") || "Tap to fill in the batch details"}
                  </Typography>
                </Box>
                <ExpandMoreIcon sx={{ transform: batchOpen ? "rotate(180deg)" : "none", transition: "transform .2s" }} />
              </Stack>
            )}
            <Collapse in={!isPhone || !company?.id || batchOpen}>
            {isPhone && company?.id && <Divider sx={{ my: 1.5 }} />}
            <Typography variant="overline" color="text.secondary" sx={{ display: "block", lineHeight: 1.5, mb: 1 }}>
              1 · Customer
            </Typography>
            <CompanyLookupBar company={company} onCompanyChange={setCompany} />
            <Divider sx={{ my: 2 }} />
            <Typography variant="overline" color="text.secondary" sx={{ display: "block", lineHeight: 1.5, mb: 1 }}>
              2 · Batch details
            </Typography>
            <Grid container spacing={1.5} sx={{ mb: 2 }}>
              <Grid size={{ xs: 12, sm: 6, md: 4 }}>
                <TextField
                  label="Starting Cert No."
                  placeholder="26/3864"
                  value={batchDetails.startCertNo}
                  onChange={patchBatchDetails("startCertNo")}
                  fullWidth
                  size="small"
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 6, md: 4 }}>
                <TextField
                  label="Starting ULR No."
                  placeholder="CC391126000003864F"
                  value={batchDetails.startUlrNo}
                  onChange={patchBatchDetails("startUlrNo")}
                  fullWidth
                  size="small"
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 6, md: 4 }}>
                <DatePicker
                label="Date of Issue"
                format="DD/MM/YYYY"
                value={batchDetails.dateOfIssue ? dayjs(batchDetails.dateOfIssue) : null}
                onChange={(d) => setBatchDetails((prev) => ({ ...prev, dateOfIssue: d && d.isValid() ? d.format("YYYY-MM-DD") : "" }))}
                slotProps={{ textField: { size: "small", fullWidth: true } }}
              />
              </Grid>
            </Grid>
            <Stack
              direction={{ xs: "column", sm: "row" }}
              spacing={2}
              useFlexGap
              sx={{ alignItems: { xs: "stretch", sm: "flex-end" }, flexWrap: { sm: "wrap", md: "nowrap" }, mt: 2 }}
            >
              <Box sx={{ flex: 1, minWidth: 160 }}><DatePicker
                label="Letter Dated"
                format="DD/MM/YYYY"
                value={batchDetails.letterDate ? dayjs(batchDetails.letterDate) : null}
                onChange={(d) => setBatchDetails((prev) => ({ ...prev, letterDate: d && d.isValid() ? d.format("YYYY-MM-DD") : "" }))}
                slotProps={{ textField: { size: "small", fullWidth: true } }}
              /></Box>
              <Box sx={{ flex: 1, minWidth: 160 }}>
                <TextField
                  label="SRF No."
                  placeholder="e.g., 26/08-213"
                  value={batchDetails.srfNo}
                  onChange={patchBatchDetails("srfNo")}
                  size="small"
                  fullWidth
                />
              </Box>
              <Box sx={{ flex: 1, minWidth: 160 }}><DatePicker
                label="SRF Dated"
                format="DD/MM/YYYY"
                value={batchDetails.srfDate ? dayjs(batchDetails.srfDate) : null}
                onChange={(d) => setBatchDetails((prev) => ({ ...prev, srfDate: d && d.isValid() ? d.format("YYYY-MM-DD") : "" }))}
                slotProps={{ textField: { size: "small", fullWidth: true } }}
              /></Box>
            </Stack>
            </Collapse>
          </Paper>

          <Paper variant="outlined" sx={{ p: 1 }}>
            <Stack
              direction="row"
              spacing={1}
              useFlexGap
              sx={{ alignItems: "center", flexWrap: "wrap", px: 1, pt: 0.5, pb: 1 }}
            >
              <Typography variant="overline" color="text.secondary" sx={{ lineHeight: 1.5, mr: 1 }}>
                3 · Instruments
              </Typography>
              <Chip
                size="small"
                label={<><AnimatedCount value={filledRows.length} /> {filledRows.length === 1 ? "entry" : "entries"}</>}
              />
              <Chip
                size="small"
                color={matchedCount && matchedCount === filledRows.length ? "success" : "default"}
                variant="outlined"
                label={<><AnimatedCount value={matchedCount} /> with master</>}
              />
              <Chip
                size="small"
                color="success"
                variant={readyCount > 0 ? "filled" : "outlined"}
                label={<><AnimatedCount value={readyCount} /> ready</>}
              />
              {(attentionCount > 0 || onlyProblems) && (
                <Chip
                  key={`attn-${attentionCount}`}
                  className="bil-pop"
                  size="small"
                  color="warning"
                  variant={onlyProblems ? "filled" : "outlined"}
                  onClick={toggleOnlyProblems}
                  aria-pressed={onlyProblems}
                  label={<><AnimatedCount value={attentionCount} /> need attention</>}
                />
              )}
              {!isPhone && (<>
              <FormControlLabel
                sx={{ ml: 0.5, mr: 0 }}
                control={
                  <Switch size="small" checked={onlyProblems} onChange={toggleOnlyProblems} />
                }
                label={<Typography variant="caption">Only rows needing attention</Typography>}
              />
              <Button
                size="small"
                variant="outlined"
                color="warning"
                startIcon={<KeyboardArrowDownIcon />}
                disabled={attentionCount === 0}
                onClick={jumpToNextProblem}
              >
                Next problem
              </Button>
              </>)}
              <Box sx={{ flex: 1 }} />
              <Typography variant="caption" color="text.secondary" sx={{ display: { xs: "none", md: "block" } }}>
                Tip: <kbd>Shift</kbd>+arrow keys move between cells · <kbd>Shift</kbd>+<kbd>Enter</kbd> generates · “Copy row n?” fills a row from the one above
              </Typography>
            </Stack>
            <datalist id="location-suggestions">
              {[...new Set(rows.map((row) => row?.location).filter(Boolean))].map((loc) => (
                <option key={loc} value={loc} />
              ))}
            </datalist>
            {isPhone ? (
              <MobileBulkList
                rows={showRows ? rows : []}
                statuses={statuses}
                isRowVisible={isRowVisible}
                rowProps={mobileRowProps}
              />
            ) : (
            <TableContainer sx={{ maxHeight: "calc(100vh - 220px)", minHeight: 320 }}>
              <Table
                stickyHeader
                size="small"
                sx={{ "& .MuiTableCell-root": { borderColor: "divider" } }}
              >
                <TableHead>
                  <TableRow
                    sx={{
                      "& th": {
                        fontWeight: "bold",
                        bgcolor: "#eef0f7",
                        whiteSpace: "nowrap",
                        zIndex: 3,
                      },
                      // pinned header cells sit above both the sticky header and pinned body cells
                      "& th:nth-of-type(-n+2)": { zIndex: 4 },
                    }}
                  >
                    {COLUMN_HEADERS.map((h, i) => (
                      <TableCell
                        key={h}
                        sx={
                          i === 0
                            ? { ...stickyCellSx("sr", "#eef0f7"), zIndex: 4 }
                            : i === 1
                              ? { ...stickyCellSx("desc", "#eef0f7"), zIndex: 4 }
                              : undefined
                        }
                      >
                        {h}
                      </TableCell>
                    ))}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {onlyProblems && attentionCount === 0 && !rows.some(isRowVisible) && (
                    <TableRow>
                      <TableCell colSpan={COLUMN_HEADERS.length} sx={{ textAlign: "center", py: 3 }}>
                        <Typography variant="body2" color="text.secondary">
                          No rows need attention
                        </Typography>
                      </TableCell>
                    </TableRow>
                  )}
                  {(showRows ? rows : []).map((row, index) => {
                    if (!isRowVisible(row, index)) return null;
                    const suggestedCopyRow =
                      index > 0 && isRowEmpty(row) && !isRowEmpty(rows[index - 1])
                        ? index
                        : null;
                    return (
                      <BulkRow
                        key={row.key}
                        index={index}
                        row={row}
                        patchRow={patchRow}
                        addElectroCustomPoint={addElectroCustomPoint}
                        removeElectroCustomPoint={removeElectroCustomPoint}
                        onInstrumentBlur={handleInstrumentBlur}
                        onRangeBlur={handleRangeBlur}
                        onReadingInputsBlur={handleReadingInputsBlur}
                        onCopyRow={handleCopyRow}
                        onCopyAbove={handleCopyAbove}
                        onDeleteRow={handleDeleteRow}
                        onLocationChange={handleLocationChange}
                        onRowFocus={handleRowFocus}
                        suggestedCopyRow={suggestedCopyRow}
                        hasWarning={warningRowSet.has(index)}
                        statusLevel={statuses[index]?.level || ""}
                        statusText={statuses[index]?.text || ""}
                      />
                    );
                  })}
                </TableBody>
              </Table>
            </TableContainer>
            )}

            <Box
              sx={{
                display: "flex",
                justifyContent: "flex-end",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 1.5,
                mt: 2,
                px: 1,
                ...(isPhone && {
                  position: "sticky",
                  bottom: 0,
                  zIndex: 2,
                  py: 1.5,
                  mx: -1,
                  mb: -1,
                  bgcolor: "background.paper",
                  borderTop: 1,
                  borderColor: "divider",
                  "& #bulk-submit-btn": { width: "100%" },
                  "& > span, & > .MuiBox-root": { width: "100%" },
                }),
              }}
            >
              {!readyToGenerate && !submitting && (
                <Typography variant="caption" color="text.secondary">
                  {!company?.id ? "Select a customer to enable generation" : "Add at least one instrument row"}
                </Typography>
              )}
              {submitting && progress && (
                <Box className="bil-fade" sx={{ width: 220 }}>
                  <Typography variant="caption" color="text.secondary">
                    Rendering {progress.done} / {progress.total} certificates…
                  </Typography>
                  <LinearProgress
                    variant="determinate"
                    value={progress.total ? (progress.done / progress.total) * 100 : 0}
                  />
                </Box>
              )}
              <Tooltip
                describeChild
                title={
                  !canGenerate
                    ? "Your role can't generate certificates. Ask an admin."
                    : readyToGenerate && !submitting
                      ? "Shortcut: Shift+Enter in any row"
                      : ""
                }
              >
                <span>
                  <Button
                    id="bulk-submit-btn"
                    variant="contained"
                    size="large"
                    startIcon={<PictureAsPdfOutlinedIcon />}
                    onClick={handleSubmit}
                    disabled={submitting || !readyToGenerate || !canGenerate}
                  >
                    {submitting ? "Generating…" : "Generate certificates"}
                  </Button>
                </span>
              </Tooltip>
            </Box>
            <CollapseAlert
              open={Boolean(submitAlert)}
              severity={submitAlert?.severity || "info"}
              sx={{ mt: 1.5, mx: 1 }}
              onClose={() => setSubmitAlert(null)}
            >
              {submitAlert?.message}
              {submitAlert?.severity === "error" &&
                " Fix the rows marked as needing attention (or the customer), then press Generate certificates again."}
            </CollapseAlert>
          </Paper>

          <NewCompanyDialog
            open={newCompanyOpen}
            onClose={() => setNewCompanyOpen(false)}
            onCreated={(c) => setCompany(c)}
          />
          <NewInstrumentDialog
            open={newInstrumentOpen}
            onClose={() => setNewInstrumentOpen(false)}
          />
          <NewMasterDialog
            open={newMasterOpen}
            onClose={() => setNewMasterOpen(false)}
          />
          <Dialog open={confirmNewJob} onClose={() => setConfirmNewJob(false)} maxWidth="xs" fullWidth>
            <DialogTitle>Start a new job?</DialogTitle>
            <DialogContent>
              <DialogContentText>
                This clears the customer, batch details and all {filledRows.length} instrument
                row(s). Save a job file first if you want to keep them.
              </DialogContentText>
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setConfirmNewJob(false)}>Cancel</Button>
              <Button
                color="error"
                variant="contained"
                onClick={() => {
                  setConfirmNewJob(false);
                  pdfCache.current.clear();
                  setWarningRows([]);
                  setSubmitAlert(null);
                  startNewJob();
                  notify("Started a new job.", "success");
                }}
              >
                Clear and start new
              </Button>
            </DialogActions>
          </Dialog>
          <Dialog open={showInjectModal} onClose={() => setShowInjectModal(false)} maxWidth="sm" fullWidth>
            <DialogTitle>QA Bulk Test Injection</DialogTitle>
            <DialogContent>
              <DialogContentText sx={{ mb: 2 }}>
                Select a category to inject 3 test cases (Full Scope, Out of Bounds, Partial Scope) for each instrument.
              </DialogContentText>
              <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 1.5 }}>
                {QA_INJECT_CATEGORIES.map((category) => (
                  <Button
                    key={category}
                    type="button"
                    variant="outlined"
                    onClick={() => handleBulkInject(category)}
                  >
                    {category}
                  </Button>
                ))}
              </Box>
            </DialogContent>
            <DialogActions>
              <Button type="button" onClick={() => setShowInjectModal(false)}>
                Cancel
              </Button>
            </DialogActions>
          </Dialog>
          <Dialog open={Boolean(rangeReview)} onClose={cancelRangeReview}>
            <DialogTitle>Review before generating</DialogTitle>
            <DialogContent>
              <DialogContentText>
                Please review the following. Values outside the lab&apos;s accreditation are capped in the calibration table, and the ranges you entered stay on the certificate. Rows using a master whose own calibration is overdue are listed too.
              </DialogContentText>
              <Box component="ul" sx={{ mt: 1.5, mb: 0, pl: 2.5 }}>
                {(rangeReview?.warnings || []).map((warning) => (
                  <Typography component="li" variant="body2" key={warning} sx={{ mb: 0.5 }}>
                    {warning}
                  </Typography>
                ))}
              </Box>
              <DialogContentText sx={{ mt: 2 }}>
                Do you want to proceed anyway?
              </DialogContentText>
            </DialogContent>
            <DialogActions>
              <Button onClick={cancelRangeReview}>Cancel</Button>
              <Button variant="contained" autoFocus onClick={proceedRangeReview}>
                Proceed
              </Button>
            </DialogActions>
          </Dialog>
      </Box>

      {hasPreview && (
        <Box
          sx={{
            display: isClosing ? "none" : "flex",
            flexDirection: "column",
            width: "100%",
            flex: 1,
            minHeight: 0,
            gap: 2,
            overflow: "hidden",
          }}
        >
          {submitAlert && (
            <Alert severity={submitAlert.severity} sx={{ flexShrink: 0 }}>
              {submitAlert.message}
            </Alert>
          )}
          <Stack direction="row" spacing={1.5} useFlexGap sx={{ flexShrink: 0, flexWrap: "wrap" }}>
            <Button variant="outlined" onClick={handleBackToEdit}>
              Back to Edit
            </Button>
            <Button
              component="a"
              href={pdfUrl}
              download={`${downloadBase()}.pdf`}
              variant="contained"
            >
              Download PDF
            </Button>
            <Button
              variant="outlined"
              onClick={handleDownloadZip}
              disabled={zipping || !generatedParts.length}
            >
              {zipping ? "Zipping…" : "Separate PDFs (ZIP)"}
            </Button>
          </Stack>
          {generatedParts.length > 0 && (
            <Typography variant="body2" color="text.secondary" sx={{ flexShrink: 0 }}>
              {generatedParts.length === 1
                ? "1 certificate in this PDF."
                : `${generatedParts.length} certificates in this PDF, one per instrument.`}
            </Typography>
          )}
          {inlinePdf ? (
            <iframe
              className="bil-enter"
              src={`${pdfUrl}#toolbar=0&navpanes=0`}
              type="application/pdf"
              title="Certificate Preview"
              style={{
                width: "100%",
                flex: 1,
                minHeight: 0,
                border: "1px solid rgba(0, 0, 0, 0.12)",
                borderRadius: 4,
              }}
            />
          ) : (
            <Stack spacing={1} sx={{ flex: 1, minHeight: 0, overflowY: "auto" }}>
              {generatedParts.map((part, index) => (
                <Paper
                  key={`${part.certificateNo}-${index}`}
                  variant="outlined"
                  sx={{ p: 1.5, display: "flex", alignItems: "center", gap: 1.5 }}
                >
                  <PictureAsPdfOutlinedIcon color="action" />
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography variant="subtitle2" noWrap>
                      {part.certificateNo || `Certificate ${index + 1}`}
                    </Typography>
                    <Typography variant="caption" color="text.secondary" noWrap component="div">
                      {part.uucId || "Instrument"} · instrument {index + 1} of {generatedParts.length}
                    </Typography>
                  </Box>
                  <Button
                    component="a"
                    href={partUrls[index]}
                    target="_blank"
                    rel="noopener"
                    size="small"
                    variant="outlined"
                  >
                    Open
                  </Button>
                </Paper>
              ))}
            </Stack>
          )}
        </Box>
      )}
    </Container>
  );
}
