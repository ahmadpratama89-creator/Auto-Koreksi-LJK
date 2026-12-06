import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  BrainCircuit,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Loader2,
  Play,
  RefreshCw,
  Square,
  Zap,
} from "lucide-react";
import { AnswerKeyEditor } from "./components/AnswerKeyEditor";
import { ClassRecapView } from "./components/ClassRecapView";
import { GradingReport } from "./components/GradingReport";
import { GuideSection } from "./components/GuideSection";
import {
  SheetInspector,
  getQueueItemGroupKey,
} from "./components/SheetInspector";
import {
  normalizeClassName,
  recomputeGradeResult,
  type BatchQueueItem,
  type GradeResult,
  type GradingMode,
  type ReadAnswer,
  type ScoreScale,
  type SheetTemplate,
  type StudentIdentity,
} from "./types/grading";

type ActiveTab = "input" | "report" | "history" | "guide";

const STORAGE_KEY_ANSWERS = "korektor_ljk_answer_key_v1";
const SAMPLE_TEMPLATE_IMAGE_URL = "/assets/aistudio/img20261206_18253046_272256e4.jpg";
const ALLOWED_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/heic",
  "application/pdf",
]);

const MAX_SERVERLESS_BASE64_CHARS = 2_900_000;

async function safeParseJson<T>(res: Response): Promise<T> {
  const raw = await res.text();
  if (!raw) {
    return {} as T;
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new Error(
      `Respons server tidak valid (HTTP ${res.status}). Pastikan endpoint /api dan GEMINI_API_KEY di Vercel sudah aktif.`
    );
  }
}

async function prepareFilePayload(
  file: File,
  previewUrl: string
): Promise<{ base64: string; mimeType: string }> {
  if (file.type === "application/pdf") {
    if (file.size > 3_200_000) {
      throw new Error(
        "Ukuran PDF terlalu besar untuk unggahan serverless (maks ~3,2 MB). Kompres PDF atau unggah sebagai gambar JPG/PNG."
      );
    }
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error("Gagal membaca file PDF."));
      reader.readAsDataURL(file);
    });
    return {
      base64: dataUrl.split(",")[1] ?? "",
      mimeType: file.type,
    };
  }

  // Downscale large scans (> 1800px) and keep base64 safely below Vercel's 4.5MB request limit
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("Gagal memuat gambar."));
      image.src = previewUrl;
    });

    const encodeAt = (maxEdge: number, quality: number): string | null => {
      const largest = Math.max(img.naturalWidth, img.naturalHeight);
      const scale = largest > maxEdge ? maxEdge / largest : 1;
      const w = Math.max(1, Math.round(img.naturalWidth * scale));
      const h = Math.max(1, Math.round(img.naturalHeight * scale));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      return canvas.toDataURL("image/jpeg", quality).split(",")[1] ?? "";
    };

    const largest = Math.max(img.naturalWidth, img.naturalHeight);
    if (largest > 1800 || file.size > 1_200_000) {
      let base64 = encodeAt(1800, 0.88);
      if (base64 && base64.length > MAX_SERVERLESS_BASE64_CHARS) {
        base64 = encodeAt(1400, 0.78);
      }
      if (base64 && base64.length > MAX_SERVERLESS_BASE64_CHARS) {
        base64 = encodeAt(1100, 0.7);
      }
      if (base64) {
        return {
          base64,
          mimeType: "image/jpeg",
        };
      }
    }
  } catch {
    // Fall back to original file bytes if canvas optimization fails
  }

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Gagal membaca file gambar."));
    reader.readAsDataURL(file);
  });
  const fallbackBase64 = dataUrl.split(",")[1] ?? "";
  if (fallbackBase64.length > MAX_SERVERLESS_BASE64_CHARS + 500_000) {
    throw new Error(
      "Ukuran gambar terlalu besar untuk unggahan serverless (maks ~3,2 MB). Perkecil resolusi gambar lalu unggah ulang."
    );
  }
  return {
    base64: fallbackBase64,
    mimeType: file.type || "image/jpeg",
  };
}

function loadSavedAnswerKey(): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_ANSWERS);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed) && parsed.length === 50) {
        return parsed.map((v) => (typeof v === "string" ? v : ""));
      }
    }
  } catch {
    // Ignore storage read errors
  }
  return Array.from({ length: 50 }, () => "");
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>("input");
  const [answerKey, setAnswerKey] = useState<string[]>(loadSavedAnswerKey);
  const [queue, setQueue] = useState<BatchQueueItem[]>([]);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [scoreScale, setScoreScale] = useState<ScoreScale>("scale100");
  const [templateType, setTemplateType] = useState<SheetTemplate>("smp_3col");
  const [gradingMode, setGradingMode] = useState<GradingMode>("fast");
  const [scanClass, setScanClass] = useState<string>("");
  const [teacherNotes, setTeacherNotes] = useState("");
  const [isBatchRunning, setIsBatchRunning] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{
    current: number;
    total: number;
    currentFile: string;
  } | null>(null);
  const [recheckingNo, setRecheckingNo] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [supabaseSetupSql, setSupabaseSetupSql] = useState<string | null>(null);
  const [copiedSql, setCopiedSql] = useState(false);
  const [history, setHistory] = useState<GradeResult[]>([]);
  const [activeResultId, setActiveResultId] = useState<string | null>(null);
  const [focusQuestionNo, setFocusQuestionNo] = useState<number | null>(null);

  const stopRequestedRef = useRef(false);
  const queueRef = useRef<BatchQueueItem[]>([]);
  const keyLoadedFromServerRef = useRef(false);
  queueRef.current = queue;

  const hydrateFromDatabase = async () => {
    try {
      const [resultsRes, keyRes] = await Promise.all([
        fetch("/api/results"),
        fetch("/api/answer-key"),
      ]);

      let schemaMissingSql: string | null = null;

      if (resultsRes.ok) {
        const data = (await resultsRes.json()) as {
          configured?: boolean;
          schemaReady?: boolean;
          setupSql?: string;
          items?: GradeResult[];
        };
        if (data.configured && data.schemaReady === false && data.setupSql) {
          schemaMissingSql = data.setupSql;
        }
        if (data.configured && data.schemaReady !== false && Array.isArray(data.items) && data.items.length > 0) {
          setHistory(data.items);
          setActiveResultId((prev) => prev ?? data.items![0].id);
        }
      }

      if (keyRes.ok) {
        const data = (await keyRes.json()) as {
          configured?: boolean;
          schemaReady?: boolean;
          setupSql?: string;
          keys?: string[] | null;
        };
        if (data.configured && data.schemaReady === false && data.setupSql) {
          schemaMissingSql = schemaMissingSql ?? data.setupSql;
        }
        if (
          data.configured &&
          data.schemaReady !== false &&
          Array.isArray(data.keys) &&
          data.keys.length === 50 &&
          data.keys.some((k) => k !== "")
        ) {
          keyLoadedFromServerRef.current = true;
          setAnswerKey(data.keys);
        }
      }

      setSupabaseSetupSql(schemaMissingSql);
    } catch {
      // Keep local session working seamlessly if offline
    }
  };

  useEffect(() => {
    void hydrateFromDatabase();
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_ANSWERS, JSON.stringify(answerKey));
    } catch {
      // Ignore storage write errors
    }

    if (keyLoadedFromServerRef.current) {
      keyLoadedFromServerRef.current = false;
      return;
    }

    if (supabaseSetupSql) {
      return;
    }

    const timer = setTimeout(() => {
      void fetch("/api/answer-key", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ keys: answerKey }),
      })
        .then(async (res) => {
          if (!res.ok) return;
          const data = (await res.json()) as {
            schemaReady?: boolean;
            setupSql?: string;
          };
          if (data.schemaReady === false && data.setupSql) {
            setSupabaseSetupSql(data.setupSql);
          }
        })
        .catch(() => {});
    }, 800);

    return () => clearTimeout(timer);
  }, [answerKey, supabaseSetupSql]);

  useEffect(() => {
    return () => {
      for (const item of queueRef.current) {
        URL.revokeObjectURL(item.previewUrl);
      }
    };
  }, []);

  const resultsById = useMemo(() => {
    const map = new Map<string, GradeResult>();
    for (const item of history) {
      map.set(item.id, item);
    }
    return map;
  }, [history]);

  const activeResult =
    history.find((item) => item.id === activeResultId) ?? history[0] ?? null;

  const activeResultIndex = activeResult
    ? history.findIndex((item) => item.id === activeResult.id)
    : -1;

  const filledKeyCount = answerKey.filter((k) =>
    ["A", "B", "C", "D"].includes(k)
  ).length;

  const pendingCount = queue.filter((q) => q.status === "queued").length;
  const errorCount = queue.filter((q) => q.status === "error").length;

  const knownClasses = useMemo(() => {
    const set = new Set<string>();
    for (const item of history) {
      const cls = normalizeClassName(item.identitas.kelas);
      if (cls) {
        set.add(cls);
      }
    }
    for (const q of queue) {
      const cls = normalizeClassName(q.targetClass);
      if (cls) {
        set.add(cls);
      }
    }
    return Array.from(set).sort((a, b) =>
      a.localeCompare(b, "id", { numeric: true, sensitivity: "base" })
    );
  }, [history, queue]);

  const handleAddFiles = (
    incoming: FileList | File[],
    overrideClass?: string,
    inferFromFolder = false
  ) => {
    setErrorMsg(null);
    const filesArray = Array.from(incoming).sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })
    );

    const fallbackClass =
      overrideClass !== undefined
        ? normalizeClassName(overrideClass) || overrideClass.trim()
        : normalizeClassName(scanClass) || scanClass.trim();

    const validItems: BatchQueueItem[] = [];
    const rejectedNames: string[] = [];

    for (const file of filesArray) {
      if (!ALLOWED_MIME_TYPES.has(file.type) || file.size > 20 * 1024 * 1024) {
        rejectedNames.push(file.name);
        continue;
      }

      let itemClass: string | undefined =
        overrideClass !== undefined ? fallbackClass : fallbackClass || undefined;

      if (inferFromFolder) {
        const relPath =
          (file as File & { webkitRelativePath?: string }).webkitRelativePath ?? "";
        const parts = relPath.split("/").filter(Boolean);
        if (parts.length >= 2) {
          const folderName = parts[parts.length - 2];
          const normalizedFolder =
            normalizeClassName(folderName) || folderName.trim();
          if (normalizedFolder) {
            itemClass = normalizedFolder;
          }
        }
      }

      validItems.push({
        id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        file,
        fileName: file.name,
        fileSize: file.size,
        previewUrl: URL.createObjectURL(file),
        targetClass: itemClass,
        status: "queued",
      });
    }

    if (rejectedNames.length > 0) {
      setErrorMsg(
        `${rejectedNames.length} file dilewati karena format tidak didukung atau ukuran > 20 MB (${rejectedNames.slice(0, 3).join(", ")}).`
      );
    }

    if (validItems.length > 0) {
      setQueue((prev) => [...prev, ...validItems]);
      if (!selectedItemId) {
        setSelectedItemId(validItems[0].id);
      }
    }
  };

  const handleApplyScanClassToQueued = () => {
    const nextClass = normalizeClassName(scanClass) || scanClass.trim() || undefined;
    setQueue((prev) =>
      prev.map((q) =>
        q.status === "queued" ? { ...q, targetClass: nextClass } : q
      )
    );
  };

  const handleRenameQueueGroup = (fromGroupKey: string, nextClassRaw: string) => {
    const nextClass = normalizeClassName(nextClassRaw) || nextClassRaw.trim();
    const updatedResultIds = new Set<string>();

    setQueue((prev) =>
      prev.map((q) => {
        const linked = q.resultId ? resultsById.get(q.resultId) : undefined;
        if (getQueueItemGroupKey(q, linked) !== fromGroupKey) return q;
        if (q.resultId) updatedResultIds.add(q.resultId);
        return {
          ...q,
          targetClass: nextClass,
        };
      })
    );

    if (updatedResultIds.size > 0) {
      setHistory((prev) =>
        prev.map((item) => {
          if (!updatedResultIds.has(item.id)) return item;
          const updated = recomputeGradeResult(item, item.rows, {
            ...item.identitas,
            kelas: nextClass || "[Perlu Cek]",
          });
          syncResultToServer(updated);
          return updated;
        })
      );
    }
  };

  const handleLoadSampleSheet = async () => {
    setErrorMsg(null);
    try {
      const res = await fetch(SAMPLE_TEMPLATE_IMAGE_URL);
      if (!res.ok) throw new Error("Contoh lembar template tidak ditemukan.");
      const blob = await res.blob();
      const file = new File([blob], "lembar-jawaban-smp-template.jpg", {
        type: blob.type || "image/jpeg",
      });
      handleAddFiles([file]);
      setTemplateType("smp_3col");
    } catch {
      setErrorMsg("Gagal memuat contoh lembar template SMP.");
    }
  };

  const handleSelectQueueItem = (id: string) => {
    setSelectedItemId(id);
    const item = queue.find((q) => q.id === id);
    if (item?.resultId) {
      setActiveResultId(item.resultId);
    }
  };

  const handleRemoveQueueItem = (id: string) => {
    setQueue((prev) => {
      const target = prev.find((q) => q.id === id);
      if (target) {
        URL.revokeObjectURL(target.previewUrl);
      }
      const next = prev.filter((q) => q.id !== id);
      if (selectedItemId === id) {
        setSelectedItemId(next[0]?.id ?? null);
      }
      return next;
    });
  };

  const handleClearQueue = () => {
    for (const item of queue) {
      URL.revokeObjectURL(item.previewUrl);
    }
    setQueue([]);
    setSelectedItemId(null);
  };

  const processSingleQueueItem = async (
    item: BatchQueueItem
  ): Promise<GradeResult> => {
    let base64 = item.optimizedBase64;
    let mimeType = item.optimizedMimeType;

    if (!base64 || !mimeType) {
      const prepared = await prepareFilePayload(item.file, item.previewUrl);
      base64 = prepared.base64;
      mimeType = prepared.mimeType;
      setQueue((prev) =>
        prev.map((q) =>
          q.id === item.id
            ? { ...q, optimizedBase64: base64, optimizedMimeType: mimeType }
            : q
        )
      );
    }

    const effectiveClass = (item.targetClass ?? scanClass).trim();

    const res = await fetch("/api/grade", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fileName: item.fileName,
        fileBase64: base64,
        mimeType,
        answerKey,
        scoreScale,
        mode: gradingMode,
        templateType,
        targetClass: effectiveClass,
        teacherNotes,
      }),
    });

    const data = await safeParseJson<
      Partial<GradeResult> & {
        error?: string;
        schemaReady?: boolean;
        setupSql?: string;
      }
    >(res);
    if (!res.ok) {
      throw new Error(data.error || "Gagal memeriksa lembar jawaban.");
    }

    if (data.schemaReady === false && data.setupSql) {
      setSupabaseSetupSql(data.setupSql);
    }

    return {
      id: data.id || `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      persisted: Boolean(data.persisted),
      queueItemId: item.id,
      fileName: item.fileName,
      gradedAt: new Date().toLocaleTimeString("id-ID", {
        hour: "2-digit",
        minute: "2-digit",
      }),
      durationMs: data.durationMs,
      templateType: data.templateType ?? templateType,
      identitas: data.identitas ?? {
        nama: "[Perlu Cek]",
        nomor: "[Perlu Cek]",
        kelas: "[Perlu Cek]",
        mataPelajaran: "[Perlu Cek]",
      },
      catatanUmum: data.catatanUmum ?? "",
      modelUsed: data.modelUsed ?? "gemini-3.1-flash-lite",
      scoreScale: data.scoreScale ?? scoreScale,
      summary: data.summary ?? {
        benar: 0,
        salah: 0,
        kosong: 0,
        ambigu: 0,
        totalSkor: 0,
        maxSkor: scoreScale === "scale100" ? 100 : 50,
        nilaiSkala100: 0,
      },
      ambiguousNumbers: data.ambiguousNumbers ?? [],
      rows: data.rows ?? [],
      csv: data.csv ?? "",
    };
  };

  const handleRunBatch = async (onlyErrors = false, onlyGroupKey?: string) => {
    setErrorMsg(null);

    if (queue.length === 0) {
      setErrorMsg("Unggah minimal 1 foto atau PDF lembar jawaban terlebih dahulu.");
      setActiveTab("input");
      return;
    }

    if (filledKeyCount < 50) {
      setErrorMsg(
        `Kunci jawaban baru terisi ${filledKeyCount}/50 nomor. Lengkapi seluruh 50 nomor terlebih dahulu.`
      );
      setActiveTab("input");
      return;
    }

    const targets = queue.filter((q) => {
      if (onlyGroupKey) {
        const linked = q.resultId ? resultsById.get(q.resultId) : undefined;
        if (getQueueItemGroupKey(q, linked) !== onlyGroupKey) return false;
      }
      return onlyErrors
        ? q.status === "error"
        : q.status === "queued" || q.status === "error";
    });

    if (targets.length === 0) {
      setErrorMsg(
        onlyGroupKey
          ? "Semua lembar pada kelas ini sudah selesai diperiksa."
          : "Semua lembar dalam antrean sudah selesai diperiksa."
      );
      return;
    }

    stopRequestedRef.current = false;
    setIsBatchRunning(true);

    let lastCreatedResultId: string | null = null;
    let firstErrorMessage: string | null = null;

    for (let i = 0; i < targets.length; i++) {
      if (stopRequestedRef.current) {
        break;
      }

      const target = targets[i];
      setSelectedItemId(target.id);
      setBatchProgress({
        current: i + 1,
        total: targets.length,
        currentFile: target.fileName,
      });

      setQueue((prev) =>
        prev.map((q) =>
          q.id === target.id
            ? { ...q, status: "processing", errorMsg: undefined }
            : q
        )
      );

      try {
        const result = await processSingleQueueItem(target);
        lastCreatedResultId = result.id;

        setHistory((prev) => [...prev, result]);
        setQueue((prev) =>
          prev.map((q) =>
            q.id === target.id
              ? { ...q, status: "done", resultId: result.id }
              : q
          )
        );
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : "Terjadi kendala saat memeriksa lembar ini.";
        if (!firstErrorMessage) firstErrorMessage = msg;
        setQueue((prev) =>
          prev.map((q) =>
            q.id === target.id ? { ...q, status: "error", errorMsg: msg } : q
          )
        );
      }
    }

    setIsBatchRunning(false);
    setBatchProgress(null);

    if (firstErrorMessage) {
      setErrorMsg(firstErrorMessage);
    }

    if (lastCreatedResultId) {
      setActiveResultId(lastCreatedResultId);
      if (targets.length === 1 && !firstErrorMessage) {
        setActiveTab("report");
      }
    }
  };

  const handleStopBatch = () => {
    stopRequestedRef.current = true;
  };

  const handleSelectResult = (result: GradeResult, questionNo?: number) => {
    setActiveResultId(result.id);
    if (result.queueItemId) {
      setSelectedItemId(result.queueItemId);
    }
    setFocusQuestionNo(questionNo ?? null);
    setActiveTab("report");
  };

  const syncResultToServer = (updated: GradeResult) => {
    if (!updated.persisted) return;
    void fetch(`/api/results/${encodeURIComponent(updated.id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        identitas: updated.identitas,
        summary: updated.summary,
        ambiguousNumbers: updated.ambiguousNumbers,
        rows: updated.rows,
        csv: updated.csv,
      }),
    }).catch(() => {});
  };

  const handleRenameClassGroup = (itemsInGroup: GradeResult[], nextClassRaw: string) => {
    const nextClass = normalizeClassName(nextClassRaw) || nextClassRaw.trim();
    if (!nextClass) return;

    const targetIds = new Set(itemsInGroup.map((it) => it.id));
    setHistory((prev) =>
      prev.map((item) => {
        if (!targetIds.has(item.id)) return item;
        const updated = recomputeGradeResult(item, item.rows, {
          ...item.identitas,
          kelas: nextClass,
        });
        syncResultToServer(updated);
        return updated;
      })
    );

    setQueue((prev) =>
      prev.map((q) =>
        q.resultId && targetIds.has(q.resultId)
          ? { ...q, targetClass: nextClass }
          : q
      )
    );
  };

  const handleUpdateRow = (no: number, nextRead: ReadAnswer, note?: string) => {
    if (!activeResult) return;
    const nextRows = activeResult.rows.map((r) =>
      r.no === no
        ? {
            ...r,
            jawabanTerbaca: nextRead,
            catatan: note ?? r.catatan,
            manualVerified: true,
          }
        : r
    );
    const updated = recomputeGradeResult(activeResult, nextRows);
    setHistory((prev) =>
      prev.map((item) => (item.id === updated.id ? updated : item))
    );
    syncResultToServer(updated);
  };

  const handleUpdateIdentity = (nextIdentity: StudentIdentity) => {
    if (!activeResult) return;
    const updated = recomputeGradeResult(
      activeResult,
      activeResult.rows,
      nextIdentity
    );
    setHistory((prev) =>
      prev.map((item) => (item.id === updated.id ? updated : item))
    );
    syncResultToServer(updated);
  };

  const handleRecheckQuestion = async (no: number) => {
    if (!activeResult) return;
    const linkedItem =
      queue.find((q) => q.id === activeResult.queueItemId) ??
      queue.find((q) => q.id === selectedItemId);

    if (!linkedItem) {
      setErrorMsg("Gambar asli lembar ini sudah dihapus dari antrean.");
      return;
    }

    setRecheckingNo(no);
    setErrorMsg(null);
    try {
      let base64 = linkedItem.optimizedBase64;
      let mimeType = linkedItem.optimizedMimeType;
      if (!base64 || !mimeType) {
        const prepared = await prepareFilePayload(
          linkedItem.file,
          linkedItem.previewUrl
        );
        base64 = prepared.base64;
        mimeType = prepared.mimeType;
      }

      const res = await fetch("/api/recheck-question", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileBase64: base64,
          mimeType,
          questionNo: no,
        }),
      });
      const data = await safeParseJson<{
        jawabanTerbaca?: ReadAnswer;
        catatan?: string;
        error?: string;
      }>(res);
      if (!res.ok || !data.jawabanTerbaca) {
        throw new Error(data.error || "Gagal mengecek ulang nomor soal.");
      }

      const nextRows = activeResult.rows.map((r) =>
        r.no === no
          ? {
              ...r,
              jawabanTerbaca: data.jawabanTerbaca as ReadAnswer,
              catatan: `Cek ulang cepat: ${data.catatan ?? "-"}`,
              manualVerified: false,
            }
          : r
      );
      const updated = recomputeGradeResult(activeResult, nextRows);
      setHistory((prev) =>
        prev.map((item) => (item.id === updated.id ? updated : item))
      );
      syncResultToServer(updated);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Gagal memeriksa ulang soal."
      );
    } finally {
      setRecheckingNo(null);
    }
  };

  const handleExportRecapCsv = (
    items: GradeResult[] = history,
    label = `${history.length}-siswa`
  ) => {
    if (items.length === 0) return;
    const header =
      "Nama,Nomor,Mata_Pelajaran,Kelas,File,Benar,Salah,Kosong,Ambigu,Total_Skor,Skala_100,Nomor_Ambigu";
    const lines = items.map((item) => {
      const esc = (v: string | number) => {
        const s = String(v);
        return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      return [
        esc(item.identitas.nama),
        esc(item.identitas.nomor),
        esc(item.identitas.mataPelajaran),
        esc(item.identitas.kelas),
        esc(item.fileName),
        item.summary.benar,
        item.summary.salah,
        item.summary.kosong,
        item.summary.ambigu,
        item.summary.totalSkor,
        item.summary.nilaiSkala100,
        esc(item.ambiguousNumbers.join("; ") || "-"),
      ].join(",");
    });
    const bom = "\uFEFF";
    const blob = new Blob([bom + [header, ...lines].join("\n")], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `rekap-nilai-${label}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleExportCombinedDetailsCsv = (
    items: GradeResult[] = history,
    label = `${history.length}-siswa`
  ) => {
    if (items.length === 0) return;
    const header =
      "Nama,Nomor,Kelas,File,No,Jawaban_Terbaca,Kunci,Status,Skor,Catatan";
    const esc = (v: string | number) => {
      const s = String(v);
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines: string[] = [];
    for (const item of items) {
      for (const r of item.rows) {
        lines.push(
          [
            esc(item.identitas.nama),
            esc(item.identitas.nomor),
            esc(item.identitas.kelas),
            esc(item.fileName),
            r.no,
            esc(r.jawabanTerbaca),
            esc(r.kunci),
            esc(r.status),
            r.skor,
            esc(r.catatan || "-"),
          ].join(",")
        );
      }
    }
    const bom = "\uFEFF";
    const blob = new Blob([bom + [header, ...lines].join("\n")], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `detail-jawaban-${label}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const hasLinkedFileForActiveResult = Boolean(
    activeResult &&
      (queue.some((q) => q.id === activeResult.queueItemId) ||
        queue.some((q) => q.id === selectedItemId))
  );

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Three-Zone Top Bar Contract */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30 no-print">
        <div className="max-w-[1380px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => setActiveTab("input")}
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 font-display"
          >
            Korektor LJK
          </button>

          <nav
            aria-label="Navigasi utama"
            className="hidden md:flex items-center gap-6 text-sm font-medium"
          >
            {(
              [
                {
                  id: "input",
                  label:
                    queue.length > 0
                      ? `Antrean (${queue.length})`
                      : "Input & Kunci",
                },
                { id: "report", label: "Hasil Koreksi" },
                {
                  id: "history",
                  label:
                    history.length > 0
                      ? `Rekap Kelas (${history.length})`
                      : "Rekap Kelas",
                },
                { id: "guide", label: "Panduan" },
              ] as const
            ).map((nav) => {
              const active = activeTab === nav.id;
              return (
                <button
                  key={nav.id}
                  type="button"
                  onClick={() => setActiveTab(nav.id)}
                  className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                    active
                      ? "text-blue-700 border-blue-700"
                      : "text-slate-600 border-transparent hover:text-slate-900"
                  }`}
                >
                  {nav.label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center shrink-0">
            {isBatchRunning ? (
              <button
                type="button"
                onClick={handleStopBatch}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-red-700 hover:bg-red-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Square className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                Hentikan Antrean
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  if (activeTab !== "input") {
                    setActiveTab("input");
                  } else {
                    void handleRunBatch(false);
                  }
                }}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
                {activeTab !== "input"
                  ? "Tambah / Proses Batch"
                  : pendingCount > 1
                    ? `Proses Antrean (${pendingCount})`
                    : "Periksa Lembar"}
              </button>
            )}
          </div>
        </div>

        {/* Mobile Tab Strip */}
        <div className="md:hidden border-t border-slate-100 px-4 py-2 flex items-center gap-4 overflow-x-auto text-xs font-medium">
          {(
            [
              { id: "input", label: `Antrean (${queue.length})` },
              { id: "report", label: "Hasil Koreksi" },
              { id: "history", label: `Rekap (${history.length})` },
              { id: "guide", label: "Panduan" },
            ] as const
          ).map((nav) => (
            <button
              key={nav.id}
              type="button"
              onClick={() => setActiveTab(nav.id)}
              className={`whitespace-nowrap shrink-0 pb-1 border-b-2 ${
                activeTab === nav.id
                  ? "text-blue-700 border-blue-700"
                  : "text-slate-600 border-transparent"
              }`}
            >
              {nav.label}
            </button>
          ))}
        </div>
      </header>

      <main className="flex-1 max-w-[1380px] w-full mx-auto px-6 py-8">
        {isBatchRunning && batchProgress && (
          <div className="mb-6 bg-white border border-blue-200 rounded-xl px-5 py-4 flex flex-wrap items-center justify-between gap-4 no-print">
            <div className="flex items-center gap-3 min-w-0">
              <Loader2 className="w-4 h-4 text-blue-700 animate-spin shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <div className="text-sm font-medium text-slate-900 truncate">
                  Memproses 1 per 1 ({batchProgress.current} dari {batchProgress.total}):{" "}
                  <span className="font-mono text-blue-700">
                    {batchProgress.currentFile}
                  </span>
                </div>
                <div className="w-64 sm:w-80 h-1.5 bg-slate-100 rounded-full overflow-hidden mt-2">
                  <div
                    className="h-full bg-blue-700 transition-all duration-200"
                    style={{
                      width: `${Math.round(
                        (batchProgress.current / batchProgress.total) * 100
                      )}%`,
                    }}
                  />
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={handleStopBatch}
              className="px-3 py-1.5 text-xs font-medium text-red-700 bg-red-50 hover:bg-red-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              Hentikan Setelah Lembar Ini
            </button>
          </div>
        )}

        {supabaseSetupSql && (
          <div className="mb-6 bg-amber-50 border border-amber-200 rounded-xl px-5 py-4 flex flex-wrap items-center justify-between gap-4 text-sm text-amber-950 no-print">
            <div className="min-w-0 flex-1">
              <div className="font-semibold text-amber-950">
                Tabel Supabase Belum Dibuat
              </div>
              <p className="text-xs text-amber-800 mt-1 leading-relaxed">
                Koneksi Supabase sudah aktif, namun tabel <code className="font-mono">public.answer_keys</code> dan <code className="font-mono">public.grading_results</code> belum ada. Salin skrip SQL berikut lalu jalankan sekali di <strong>Supabase SQL Editor</strong> agar data tersimpan permanen.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(supabaseSetupSql).then(() => {
                    setCopiedSql(true);
                    setTimeout(() => setCopiedSql(false), 2000);
                  });
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-950 bg-white border border-amber-300 hover:bg-amber-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                {copiedSql ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
                    SQL Tersalin
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    Salin Skrip SQL
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => void hydrateFromDatabase()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-amber-800 hover:bg-amber-900 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                Cek Ulang Tabel
              </button>
              <button
                type="button"
                onClick={() => setSupabaseSetupSql(null)}
                className="px-2 py-1.5 text-xs font-medium text-amber-800 hover:underline whitespace-nowrap shrink-0"
              >
                Tutup
              </button>
            </div>
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            className="mb-6 bg-red-50 border border-red-200 rounded-xl px-5 py-3.5 flex items-start justify-between gap-4 text-sm text-red-900 no-print"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-red-700 mt-0.5 shrink-0" aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              className="text-xs font-medium text-red-700 hover:underline whitespace-nowrap shrink-0"
            >
              Tutup
            </button>
          </div>
        )}

        {activeTab === "input" && (
          <div className="space-y-8">
            <div className="max-w-3xl">
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 text-balance">
                Pemeriksa Lembar Jawaban 50 Soal (Batch Epson)
              </h1>
              <p className="text-sm sm:text-base text-slate-600 mt-2 leading-relaxed">
                Unggah banyak gambar hasil scan Epson sekaligus (1 gambar per siswa), lengkapi kunci 50 soal sekali saja, dan biarkan sistem memeriksa berurutan 1 per 1 ke dalam rekap nilai kelas.
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
              {/* Left Zone: Multi-File Upload, Zoom Inspector & Queue List */}
              <div className="lg:col-span-5 lg:sticky lg:top-24">
                <SheetInspector
                  queue={queue}
                  selectedItemId={selectedItemId}
                  resultsById={resultsById}
                  onAddFiles={handleAddFiles}
                  onSelectQueueItem={handleSelectQueueItem}
                  onRemoveQueueItem={handleRemoveQueueItem}
                  onClearQueue={handleClearQueue}
                  onRunClassBatch={(groupKey) => void handleRunBatch(false, groupKey)}
                  onRenameQueueGroup={handleRenameQueueGroup}
                  onLoadSampleSheet={() => void handleLoadSampleSheet()}
                  isBatchRunning={isBatchRunning}
                />
              </div>

              {/* Right Zone: Answer Key & Grading Configuration */}
              <div className="lg:col-span-7 space-y-6">
                <AnswerKeyEditor
                  answerKey={answerKey}
                  onChange={setAnswerKey}
                />

                <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
                  <div className="pb-3 border-b border-slate-100">
                    <h2 className="text-base font-semibold text-slate-900">
                      Kelas Scan, Template &amp; Mode Kecepatan
                    </h2>
                  </div>

                  <div>
                    <label
                      htmlFor="scan-class-input"
                      className="block text-xs font-medium text-slate-700 mb-2"
                    >
                      Pemisahan Kelas Saat Pemindaian
                    </label>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setScanClass("")}
                        className={`px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                          scanClass.trim() === ""
                            ? "bg-blue-700 text-white border-blue-700"
                            : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                        }`}
                      >
                        Auto dari Lembar
                      </button>
                      <input
                        id="scan-class-input"
                        type="text"
                        value={scanClass}
                        onChange={(e) => setScanClass(e.target.value)}
                        placeholder="Atau ketik kelas, mis. 8A"
                        className="flex-1 min-w-[160px] rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                      {pendingCount > 0 && (
                        <button
                          type="button"
                          onClick={handleApplyScanClassToQueued}
                          className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
                        >
                          Terapkan ke {pendingCount} Antrean
                        </button>
                      )}
                    </div>
                    {knownClasses.length > 0 && (
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] text-slate-500 mr-1">
                          Kelas tercatat:
                        </span>
                        {knownClasses.map((cls) => (
                          <button
                            key={cls}
                            type="button"
                            onClick={() => setScanClass(cls)}
                            className={`px-2 py-0.5 text-[11px] font-mono rounded border transition-colors whitespace-nowrap ${
                              scanClass.trim() === cls
                                ? "bg-blue-700 text-white border-blue-700"
                                : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                            }`}
                          >
                            {cls}
                          </button>
                        ))}
                      </div>
                    )}
                    <p className="text-[11px] text-slate-500 mt-1.5">
                      {scanClass.trim()
                        ? `Semua file yang ditambahkan atau dipindai berikutnya akan masuk ke kelas "${scanClass.trim()}" dan dipisahkan otomatis di Rekap Kelas.`
                        : "Nama kelas dibaca otomatis dari tulisan tangan pada lembar siswa. Isi nama kelas di kanan jika memindai per rombel."}
                    </p>
                  </div>

                  <div>
                    <span className="block text-xs font-medium text-slate-700 mb-2">
                      Template Tata Letak Lembar Jawaban
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 p-1 bg-slate-100 rounded-lg">
                      <button
                        type="button"
                        onClick={() => setTemplateType("smp_3col")}
                        className={`py-2 px-3 text-xs font-medium rounded-md transition-colors text-left sm:text-center whitespace-nowrap ${
                          templateType === "smp_3col"
                            ? "bg-white text-slate-900 shadow-xs"
                            : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        Template SMP 3-Kolom (1–17 | 18–34 | 35–50)
                      </button>
                      <button
                        type="button"
                        onClick={() => setTemplateType("auto")}
                        className={`py-2 px-3 text-xs font-medium rounded-md transition-colors text-left sm:text-center whitespace-nowrap ${
                          templateType === "auto"
                            ? "bg-white text-slate-900 shadow-xs"
                            : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        Auto-Deteksi (Tata Letak Bebas)
                      </button>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-1.5">
                      {templateType === "smp_3col"
                        ? "Menyesuaikan template baku ASAS SMP: Nama/Nomor/Mapel/Kelas dan 3 kolom nomor 1–17, 18–34, 35–50 agar pembacaan jauh lebih cepat."
                        : "Membaca tata letak fleksibel (2 kolom, 5 blok, atau format lainnya)."}
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                    <div>
                      <span className="block text-xs font-medium text-slate-700 mb-2">
                        Skala Skor Total
                      </span>
                      <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-lg">
                        <button
                          type="button"
                          onClick={() => setScoreScale("scale100")}
                          className={`py-2 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                            scoreScale === "scale100"
                              ? "bg-white text-slate-900 shadow-xs"
                              : "text-slate-600 hover:text-slate-900"
                          }`}
                        >
                          Nilai 0–100
                        </button>
                        <button
                          type="button"
                          onClick={() => setScoreScale("points50")}
                          className={`py-2 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                            scoreScale === "points50"
                              ? "bg-white text-slate-900 shadow-xs"
                              : "text-slate-600 hover:text-slate-900"
                          }`}
                        >
                          Poin 0–50
                        </button>
                      </div>
                    </div>

                    <div>
                      <span className="block text-xs font-medium text-slate-700 mb-2">
                        Mode Kecepatan Analisis
                      </span>
                      <div className="grid grid-cols-3 gap-1.5 p-1 bg-slate-100 rounded-lg">
                        <button
                          type="button"
                          onClick={() => setGradingMode("fast")}
                          className={`py-2 px-2 text-xs font-medium rounded-md transition-colors inline-flex items-center justify-center gap-1 whitespace-nowrap ${
                            gradingMode === "fast"
                              ? "bg-white text-slate-900 shadow-xs"
                              : "text-slate-600 hover:text-slate-900"
                          }`}
                        >
                          <Zap className="w-3 h-3" aria-hidden="true" />
                          Cepat
                        </button>
                        <button
                          type="button"
                          onClick={() => setGradingMode("standard")}
                          className={`py-2 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                            gradingMode === "standard"
                              ? "bg-white text-slate-900 shadow-xs"
                              : "text-slate-600 hover:text-slate-900"
                          }`}
                        >
                          Standar
                        </button>
                        <button
                          type="button"
                          onClick={() => setGradingMode("deep")}
                          className={`py-2 px-2 text-xs font-medium rounded-md transition-colors inline-flex items-center justify-center gap-1 whitespace-nowrap ${
                            gradingMode === "deep"
                              ? "bg-white text-slate-900 shadow-xs"
                              : "text-slate-600 hover:text-slate-900"
                          }`}
                        >
                          <BrainCircuit className="w-3 h-3" aria-hidden="true" />
                          Mendalam
                        </button>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-1.5">
                        {gradingMode === "fast"
                          ? "Respon latensi rendah (Gemini 3.1 Flash Lite) — tercepat untuk batch banyak siswa."
                          : gradingMode === "deep"
                            ? "Penalaran mendalam (Gemini 4 Carbon · High Thinking; memerlukan API key berbayar)."
                            : "Seimbang & cepat (Gemini 4 Hydrogen · Thinking Low) untuk coretan yang lebih tipis."}
                      </p>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="teacher-notes"
                      className="block text-xs font-medium text-slate-700 mb-1.5"
                    >
                      Catatan Tambahan untuk Pemeriksaan (Opsional)
                    </label>
                    <input
                      id="teacher-notes"
                      type="text"
                      value={teacherNotes}
                      onChange={(e) => setTeacherNotes(e.target.value)}
                      placeholder="Contoh: Siswa menggunakan centang tipis atau tanda silang kecil"
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>

                  <div className="pt-3 flex flex-wrap items-center justify-between gap-4 border-t border-slate-100">
                    <div className="text-xs text-slate-600">
                      Antrean:{" "}
                      <span className="font-mono font-medium text-slate-900">
                        {pendingCount} menunggu
                      </span>
                      {errorCount > 0 && (
                        <>
                          <span className="mx-1.5" aria-hidden="true">·</span>
                          <span className="font-mono text-red-700">
                            {errorCount} gagal
                          </span>
                        </>
                      )}
                      <span className="mx-2" aria-hidden="true">·</span>
                      Kunci:{" "}
                      <span className="font-mono font-medium text-slate-900">
                        {filledKeyCount}/50
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {errorCount > 0 && !isBatchRunning && (
                        <button
                          type="button"
                          onClick={() => void handleRunBatch(true)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-medium text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
                        >
                          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                          Ulangi yang Gagal ({errorCount})
                        </button>
                      )}

                      {isBatchRunning ? (
                        <button
                          type="button"
                          onClick={handleStopBatch}
                          className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-red-700 hover:bg-red-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
                        >
                          <Square className="w-4 h-4 fill-current" aria-hidden="true" />
                          Hentikan Antrean
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleRunBatch(false)}
                          className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
                        >
                          <Play className="w-4 h-4" aria-hidden="true" />
                          {pendingCount + errorCount > 1
                            ? `Proses Antrean 1 per 1 (${pendingCount + errorCount} Lembar)`
                            : "Periksa Lembar Jawaban (1–50)"}
                        </button>
                      )}
                    </div>
                  </div>
                </section>
              </div>
            </div>
          </div>
        )}

        {activeTab === "report" && (
          <div>
            {!activeResult ? (
              <div className="bg-white border border-slate-200 rounded-xl p-12 text-center max-w-xl mx-auto">
                <h2 className="text-lg font-semibold text-slate-900">
                  Belum Ada Hasil Koreksi
                </h2>
                <p className="text-sm text-slate-600 mt-1.5 mb-6">
                  Unggah lembar jawaban siswa dan lengkapi kunci 50 soal terlebih dahulu untuk melihat laporan detail dan ekspor CSV.
                </p>
                <button
                  type="button"
                  onClick={() => setActiveTab("input")}
                  className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  Ke Halaman Antrean & Kunci
                </button>
              </div>
            ) : (
              <div className="space-y-6">
                {history.length > 1 && (
                  <div className="bg-white border border-slate-200 rounded-xl px-5 py-3 flex flex-wrap items-center justify-between gap-4 no-print">
                    <div className="text-xs text-slate-600">
                      Menampilkan siswa{" "}
                      <span className="font-mono font-semibold text-slate-900">
                        {activeResultIndex + 1} / {history.length}
                      </span>
                      <span className="mx-2" aria-hidden="true">·</span>
                      <span className="font-medium text-slate-900">
                        {activeResult.identitas.nama}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={activeResultIndex <= 0}
                        onClick={() =>
                          handleSelectResult(history[activeResultIndex - 1])
                        }
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors disabled:opacity-40 whitespace-nowrap"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                        Sebelumnya
                      </button>
                      <button
                        type="button"
                        disabled={activeResultIndex >= history.length - 1}
                        onClick={() =>
                          handleSelectResult(history[activeResultIndex + 1])
                        }
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors disabled:opacity-40 whitespace-nowrap"
                      >
                        Berikutnya
                        <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
                  <div className="lg:col-span-5 lg:sticky lg:top-24 no-print">
                    <SheetInspector
                      queue={queue}
                      selectedItemId={
                        activeResult.queueItemId ?? selectedItemId
                      }
                      resultsById={resultsById}
                      onAddFiles={handleAddFiles}
                      onSelectQueueItem={handleSelectQueueItem}
                      onRemoveQueueItem={handleRemoveQueueItem}
                      onClearQueue={handleClearQueue}
                      isBatchRunning={isBatchRunning}
                      readOnlyQueue
                    />
                  </div>
                  <div className="lg:col-span-7 print-full">
                    <GradingReport
                      result={activeResult}
                      hasAttachedFile={hasLinkedFileForActiveResult}
                      focusQuestionNo={focusQuestionNo}
                      onUpdateRow={handleUpdateRow}
                      onUpdateIdentity={handleUpdateIdentity}
                      onRecheckQuestion={handleRecheckQuestion}
                      recheckingNo={recheckingNo}
                    />
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {activeTab === "history" && (
          <ClassRecapView
            history={history}
            onSelectResult={handleSelectResult}
            onDeleteResult={(item) => {
              setHistory((prev) => prev.filter((h) => h.id !== item.id));
              if (item.persisted) {
                void fetch(`/api/results/${encodeURIComponent(item.id)}`, {
                  method: "DELETE",
                }).catch(() => {});
              }
            }}
            onRenameClassGroup={handleRenameClassGroup}
            onExportRecapCsv={handleExportRecapCsv}
            onExportCombinedDetailsCsv={handleExportCombinedDetailsCsv}
            onGoToInput={() => setActiveTab("input")}
          />
        )}

        {activeTab === "guide" && <GuideSection />}
      </main>
    </div>
  );
}
