import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  BrainCircuit,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Loader2,
  LogOut,
  Play,
  RefreshCw,
  Square,
  Zap,
} from "lucide-react";
import { AnswerKeyEditor } from "./components/AnswerKeyEditor";
import { AuthGate } from "./components/AuthGate";
import { ClassRecapView } from "./components/ClassRecapView";
import { GraderManagementPanel } from "./components/GraderManagementPanel";
import { GradingReport } from "./components/GradingReport";
import { GuideSection } from "./components/GuideSection";
import {
  SheetInspector,
  getQueueItemGroupKey,
} from "./components/SheetInspector";
import {
  DEFAULT_SD_SAS_COUNTS,
  buildSdSasFormats,
  getChoicesForOptionCount,
  getDefaultTemplateForLevel,
  getFormatShortLabel,
  normalizeClassName,
  recomputeGradeResult,
  type AppUser,
  type BatchQueueItem,
  type GradeResult,
  type GradingMode,
  type OptionCount,
  type QuestionFormat,
  type QuestionStatus,
  type ReadAnswer,
  type SchoolLevel,
  type ScoreScale,
  type SheetTemplate,
  type StudentIdentity,
} from "./types/grading";

type ActiveTab = "input" | "report" | "history" | "graders" | "guide";

interface LevelConfig {
  questionCount: number;
  optionCount: OptionCount;
  templateType: SheetTemplate;
  questionFormats?: QuestionFormat[];
  keys: string[];
}

const STORAGE_KEY_SMP = "korektor_ljk_config_smp_v2";
const STORAGE_KEY_SD = "korektor_ljk_config_sd_v3";
const LEGACY_STORAGE_KEY_ANSWERS = "korektor_ljk_answer_key_v1";
const SAMPLE_SMP_IMAGE_URL = "/assets/aistudio/img20261206_18253046_272256e4.jpg";
const SAMPLE_SD_IMAGE_URL = "/assets/aistudio/img20261207_20553481_4834e2db.jpg";
const ALLOWED_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/heic",
  "application/pdf",
]);

const MAX_SERVERLESS_BASE64_CHARS = 2_900_000;
const SD_QUESTION_PRESETS = [25, 30, 35, 40, 50] as const;

async function safeParseJson<T>(res: Response): Promise<T> {
  const raw = await res.text();
  if (!raw) {
    return {} as T;
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new Error(
      `Respons server tidak valid (HTTP ${res.status}). Pastikan endpoint /api dan konfigurasi server sudah aktif.`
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
    // Fall back to original bytes if canvas fails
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

function defaultLevelConfig(level: SchoolLevel): LevelConfig {
  if (level === "SD") {
    const formats = buildSdSasFormats(DEFAULT_SD_SAS_COUNTS);
    return {
      questionCount: formats.length,
      optionCount: 4,
      templateType: getDefaultTemplateForLevel("SD"),
      questionFormats: formats,
      keys: Array.from({ length: formats.length }, () => ""),
    };
  }
  return {
    questionCount: 50,
    optionCount: 4,
    templateType: getDefaultTemplateForLevel("SMP"),
    keys: Array.from({ length: 50 }, () => ""),
  };
}

function loadSavedLevelConfig(level: SchoolLevel): LevelConfig {
  const storageKey = level === "SD" ? STORAGE_KEY_SD : STORAGE_KEY_SMP;
  try {
    const raw = localStorage.getItem(storageKey);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<LevelConfig>;
      const templateType = parsed.templateType || getDefaultTemplateForLevel(level);
      const qCount =
        typeof parsed.questionCount === "number" &&
        parsed.questionCount >= 10 &&
        parsed.questionCount <= 50
          ? parsed.questionCount
          : level === "SD"
            ? templateType === "sd_sas"
              ? 40
              : 35
            : 50;
      const optCount: OptionCount = parsed.optionCount === 3 ? 3 : 4;
      const questionFormats =
        templateType === "sd_sas"
          ? Array.isArray(parsed.questionFormats) && parsed.questionFormats.length === qCount
            ? (parsed.questionFormats as QuestionFormat[])
            : buildSdSasFormats(DEFAULT_SD_SAS_COUNTS).slice(0, qCount)
          : undefined;
      const keys = Array.isArray(parsed.keys)
        ? Array.from({ length: qCount }, (_, i) =>
            typeof parsed.keys?.[i] === "string" ? parsed.keys[i] : ""
          )
        : Array.from({ length: qCount }, () => "");
      return {
        questionCount: qCount,
        optionCount: optCount,
        templateType,
        questionFormats,
        keys,
      };
    }

    if (level === "SMP") {
      const legacyRaw = localStorage.getItem(LEGACY_STORAGE_KEY_ANSWERS);
      if (legacyRaw) {
        const parsedLegacy = JSON.parse(legacyRaw) as unknown;
        if (Array.isArray(parsedLegacy) && parsedLegacy.length === 50) {
          return {
            questionCount: 50,
            optionCount: 4,
            templateType: "smp_3col",
            keys: parsedLegacy.map((v) => (typeof v === "string" ? v : "")),
          };
        }
      }
    }
  } catch {
    // Ignore local storage errors
  }
  return defaultLevelConfig(level);
}

function resizeKeys(
  prevKeys: string[],
  nextCount: number,
  optCount: OptionCount,
  formats?: QuestionFormat[]
): string[] {
  const allowed = optCount === 3 ? new Set(["A", "B", "C"]) : new Set(["A", "B", "C", "D"]);
  return Array.from({ length: nextCount }, (_, idx) => {
    const val = prevKeys[idx] ?? "";
    const fmt = formats?.[idx] ?? "pg";
    if (fmt === "pg") {
      return allowed.has(val) ? val : "";
    }
    if (fmt === "pg_kompleks") {
      const filtered = val
        .split(",")
        .map((s) => s.trim())
        .filter((s) => allowed.has(s));
      return filtered.join(",");
    }
    return val;
  });
}

export default function App() {
  // Authentication state (Bearer token strictly kept in React memory, never in localStorage)
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<AppUser | null>(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [authStatus, setAuthStatus] = useState<{
    schemaReady: boolean;
    setupSql: string | null;
    hasAdmin: boolean;
    passcodeConfigured: boolean;
    supabaseConfigured: boolean;
  }>({
    schemaReady: true,
    setupSql: null,
    hasAdmin: false,
    passcodeConfigured: false,
    supabaseConfigured: true,
  });

  const [activeTab, setActiveTab] = useState<ActiveTab>("input");
  const [schoolLevel, setSchoolLevel] = useState<SchoolLevel>("SMP");
  const [levelConfigs, setLevelConfigs] = useState<Record<SchoolLevel, LevelConfig>>(() => ({
    SMP: loadSavedLevelConfig("SMP"),
    SD: loadSavedLevelConfig("SD"),
  }));

  const [queue, setQueue] = useState<BatchQueueItem[]>([]);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [scoreScale, setScoreScale] = useState<ScoreScale>("scale100");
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
  const [graders, setGraders] = useState<AppUser[]>([]);
  const [recapGraderFilter, setRecapGraderFilter] = useState<string>("ALL");
  const [activeResultId, setActiveResultId] = useState<string | null>(null);
  const [focusQuestionNo, setFocusQuestionNo] = useState<number | null>(null);

  const stopRequestedRef = useRef(false);
  const queueRef = useRef<BatchQueueItem[]>([]);
  const keyLoadedFromServerRef = useRef<Record<SchoolLevel, boolean>>({
    SMP: false,
    SD: false,
  });
  queueRef.current = queue;

  const currentLevelConfig = levelConfigs[schoolLevel];
  const answerKey = currentLevelConfig.keys;
  const questionCount = currentLevelConfig.questionCount;
  const optionCount = currentLevelConfig.optionCount;
  const templateType = currentLevelConfig.templateType;

  const refreshAuthStatus = useCallback(async () => {
    setAuthChecking(true);
    try {
      const res = await fetch("/api/auth/status");
      if (res.ok) {
        const data = (await res.json()) as {
          schemaReady?: boolean;
          setupSql?: string;
          hasAdmin?: boolean;
          passcodeConfigured?: boolean;
          supabaseConfigured?: boolean;
        };
        setAuthStatus({
          schemaReady: data.schemaReady !== false,
          setupSql: data.setupSql ?? null,
          hasAdmin: Boolean(data.hasAdmin),
          passcodeConfigured: Boolean(data.passcodeConfigured),
          supabaseConfigured: data.supabaseConfigured !== false,
        });
      }
    } catch {
      // Keep defaults
    } finally {
      setAuthChecking(false);
    }
  }, []);

  useEffect(() => {
    void refreshAuthStatus();
  }, [refreshAuthStatus]);

  const fetchGradersList = useCallback(async (token: string) => {
    try {
      const res = await fetch("/api/graders", {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = (await res.json()) as { users?: AppUser[] };
        if (Array.isArray(data.users)) {
          setGraders(data.users);
        }
      }
    } catch {
      // Non-blocking
    }
  }, []);

  const hydrateFromDatabase = useCallback(
    async (token: string, user: AppUser) => {
      try {
        const headers = { Authorization: `Bearer ${token}` };
        const [resultsRes, smpKeyRes, sdKeyRes] = await Promise.all([
          fetch("/api/results", { headers }),
          fetch("/api/answer-key?level=SMP", { headers }),
          fetch("/api/answer-key?level=SD", { headers }),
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
          if (
            data.configured &&
            data.schemaReady !== false &&
            Array.isArray(data.items)
          ) {
            setHistory(data.items);
            setActiveResultId(data.items[0]?.id ?? null);
          }
        }

        const applyServerKey = async (res: Response, lvl: SchoolLevel) => {
          if (!res.ok) return;
          const data = (await res.json()) as {
            configured?: boolean;
            schemaReady?: boolean;
            setupSql?: string;
            config?: LevelConfig | null;
          };
          if (data.configured && data.schemaReady === false && data.setupSql) {
            schemaMissingSql = schemaMissingSql ?? data.setupSql;
          }
          if (
            data.configured &&
            data.schemaReady !== false &&
            data.config &&
            Array.isArray(data.config.keys) &&
            data.config.keys.some((k) => k !== "")
          ) {
            keyLoadedFromServerRef.current[lvl] = true;
            const resolvedTemplate =
              data.config!.templateType || getDefaultTemplateForLevel(lvl);
            setLevelConfigs((prev) => ({
              ...prev,
              [lvl]: {
                questionCount: data.config!.questionCount,
                optionCount: data.config!.optionCount === 3 ? 3 : 4,
                templateType: resolvedTemplate,
                questionFormats:
                  resolvedTemplate === "sd_sas" &&
                  Array.isArray(data.config!.questionFormats) &&
                  data.config!.questionFormats.length === data.config!.questionCount
                    ? data.config!.questionFormats
                    : resolvedTemplate === "sd_sas"
                      ? buildSdSasFormats(DEFAULT_SD_SAS_COUNTS)
                      : undefined,
                keys: data.config!.keys,
              },
            }));
          }
        };

        await Promise.all([
          applyServerKey(smpKeyRes, "SMP"),
          applyServerKey(sdKeyRes, "SD"),
        ]);

        if (user.role === "admin") {
          await fetchGradersList(token);
        } else {
          setGraders([]);
        }

        setSupabaseSetupSql(schemaMissingSql);
      } catch {
        // Keep local state functional
      }
    },
    [fetchGradersList]
  );

  const handleAuthenticated = (token: string, user: AppUser) => {
    setAuthToken(token);
    setCurrentUser(user);
    setErrorMsg(null);
    if (user.schoolLevel === "SD") {
      setSchoolLevel("SD");
    } else if (user.schoolLevel === "SMP") {
      setSchoolLevel("SMP");
    }
    setActiveTab("input");
    void hydrateFromDatabase(token, user);
  };

  const handleLogout = async () => {
    if (authToken) {
      void fetch("/api/auth/logout", {
        method: "POST",
        headers: { Authorization: `Bearer ${authToken}` },
      }).catch(() => {});
    }
    setAuthToken(null);
    setCurrentUser(null);
    setHistory([]);
    setGraders([]);
    setActiveResultId(null);
    setRecapGraderFilter("ALL");
    setActiveTab("input");
    await refreshAuthStatus();
  };

  // Persist level configs locally & sync active level key to Supabase
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_SMP, JSON.stringify(levelConfigs.SMP));
      localStorage.setItem(STORAGE_KEY_SD, JSON.stringify(levelConfigs.SD));
    } catch {
      // Ignore storage write errors
    }
  }, [levelConfigs]);

  useEffect(() => {
    if (!authToken || supabaseSetupSql) return;

    if (keyLoadedFromServerRef.current[schoolLevel]) {
      keyLoadedFromServerRef.current[schoolLevel] = false;
      return;
    }

    const activeCfg = levelConfigs[schoolLevel];
    const timer = setTimeout(() => {
      void fetch("/api/answer-key", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          level: schoolLevel,
          keys: activeCfg.keys,
          questionCount: activeCfg.questionCount,
          optionCount: activeCfg.optionCount,
          templateType: activeCfg.templateType,
          questionFormats: activeCfg.questionFormats,
        }),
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
  }, [authToken, levelConfigs, schoolLevel, supabaseSetupSql]);

  useEffect(() => {
    return () => {
      for (const item of queueRef.current) {
        URL.revokeObjectURL(item.previewUrl);
      }
    };
  }, []);

  const updateCurrentLevelConfig = (updater: (prev: LevelConfig) => LevelConfig) => {
    setLevelConfigs((prev) => ({
      ...prev,
      [schoolLevel]: updater(prev[schoolLevel]),
    }));
  };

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

  const validChoices = getChoicesForOptionCount(optionCount);
  const isSdSasActive = schoolLevel === "SD" && templateType === "sd_sas";
  const filledKeyCount = answerKey
    .slice(0, questionCount)
    .filter((k) =>
      isSdSasActive
        ? k.trim() !== ""
        : validChoices.includes(k as "A" | "B" | "C" | "D")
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
        schoolLevel,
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
    const isSd = schoolLevel === "SD";
    const targetUrl = isSd ? SAMPLE_SD_IMAGE_URL : SAMPLE_SMP_IMAGE_URL;
    const sampleFileName = isSd
      ? "lembar-jawaban-sd-sas-template.jpg"
      : "lembar-jawaban-smp-template.jpg";
    try {
      const res = await fetch(targetUrl);
      if (!res.ok) throw new Error("Contoh lembar template tidak ditemukan.");
      const blob = await res.blob();
      const file = new File([blob], sampleFileName, {
        type: blob.type || "image/jpeg",
      });

      if (isSd) {
        const defaultFormats = buildSdSasFormats(DEFAULT_SD_SAS_COUNTS);
        setLevelConfigs((prev) => {
          const keepExisting =
            prev.SD.templateType === "sd_sas" &&
            prev.SD.questionFormats &&
            prev.SD.questionFormats.length > 0;
          const nextFormats = keepExisting ? prev.SD.questionFormats! : defaultFormats;
          return {
            ...prev,
            SD: {
              ...prev.SD,
              questionCount: nextFormats.length,
              optionCount: 4,
              templateType: "sd_sas",
              questionFormats: nextFormats,
              keys: resizeKeys(prev.SD.keys, nextFormats.length, 4, nextFormats),
            },
          };
        });
      } else {
        setLevelConfigs((prev) => ({
          ...prev,
          SMP: {
            ...prev.SMP,
            questionCount: 50,
            optionCount: 4,
            templateType: "smp_3col",
            questionFormats: undefined,
            keys: resizeKeys(prev.SMP.keys, 50, 4),
          },
        }));
      }
      handleAddFiles([file]);
    } catch {
      setErrorMsg(`Gagal memuat contoh lembar template ${schoolLevel}.`);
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
    if (!authToken) {
      throw new Error("Sesi login tidak aktif.");
    }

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
    const itemLevel = schoolLevel;
    const cfg = levelConfigs[itemLevel];

    const res = await fetch("/api/grade", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        fileName: item.fileName,
        fileBase64: base64,
        mimeType,
        answerKey: cfg.keys.slice(0, cfg.questionCount),
        scoreScale,
        mode: gradingMode,
        schoolLevel: itemLevel,
        questionCount: cfg.questionCount,
        optionCount: cfg.optionCount,
        templateType: cfg.templateType,
        questionFormats: cfg.questionFormats,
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
      schoolLevel: data.schoolLevel ?? itemLevel,
      questionCount: data.questionCount ?? cfg.questionCount,
      optionCount: data.optionCount ?? cfg.optionCount,
      templateType: data.templateType ?? cfg.templateType,
      questionFormats: data.questionFormats ?? cfg.questionFormats,
      graderId: data.graderId ?? currentUser?.id,
      graderName: data.graderName ?? currentUser?.fullName,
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
        maxSkor: scoreScale === "scale100" ? 100 : cfg.questionCount,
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

    if (filledKeyCount < questionCount) {
      setErrorMsg(
        `Kunci jawaban ${schoolLevel} baru terisi ${filledKeyCount}/${questionCount} nomor. Lengkapi seluruh ${questionCount} nomor terlebih dahulu.`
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

        setHistory((prev) => [result, ...prev]);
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
    if (!updated.persisted || !authToken) return;
    void fetch(`/api/results/${encodeURIComponent(updated.id)}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${authToken}`,
      },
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

  const handleUpdateRow = (
    no: number,
    nextRead: ReadAnswer,
    note?: string,
    overrideStatus?: QuestionStatus
  ) => {
    if (!activeResult) return;
    const nextRows = activeResult.rows.map((r) =>
      r.no === no
        ? {
            ...r,
            jawabanTerbaca: nextRead,
            status: overrideStatus ?? r.status,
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
    if (!activeResult || !authToken) return;
    const linkedItem =
      queue.find((q) => q.id === activeResult.queueItemId) ??
      queue.find((q) => q.id === selectedItemId);

    if (!linkedItem) {
      setErrorMsg("Gambar asli lembar ini sudah dihapus dari antrean.");
      return;
    }

    const targetRow = activeResult.rows.find((r) => r.no === no);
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
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          fileBase64: base64,
          mimeType,
          questionNo: no,
          questionCount: activeResult.questionCount,
          optionCount: activeResult.optionCount,
          questionFormat: targetRow?.format ?? "pg",
        }),
      });
      const data = await safeParseJson<{
        jawabanTerbaca?: ReadAnswer;
        catatan?: string;
        error?: string;
      }>(res);
      if (!res.ok || data.jawabanTerbaca === undefined) {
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
      "Jenjang,Jumlah_Soal,Guru_Korektor,Nama,Nomor,Mata_Pelajaran,Kelas,File,Benar,Salah,Kosong,Ambigu,Total_Skor,Skala_100,Nomor_Ambigu";
    const lines = items.map((item) => {
      const esc = (v: string | number) => {
        const s = String(v);
        return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      return [
        esc(item.schoolLevel || "SMP"),
        item.questionCount || 50,
        esc(item.graderName || "-"),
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
      "Jenjang,Guru_Korektor,Nama,Nomor,Kelas,File,No,Tipe,Jawaban_Terbaca,Kunci,Status,Skor,Catatan";
    const esc = (v: string | number) => {
      const s = String(v);
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines: string[] = [];
    for (const item of items) {
      for (const r of item.rows) {
        lines.push(
          [
            esc(item.schoolLevel || "SMP"),
            esc(item.graderName || "-"),
            esc(item.identitas.nama),
            esc(item.identitas.nomor),
            esc(item.identitas.kelas),
            esc(item.fileName),
            r.no,
            esc(getFormatShortLabel(r.format)),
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

  if (authChecking && !authToken) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="flex items-center gap-2.5 text-sm text-slate-600">
          <Loader2 className="w-4 h-4 animate-spin text-blue-700" aria-hidden="true" />
          Memuat sistem Korektor LJK...
        </div>
      </div>
    );
  }

  if (!authToken || !currentUser) {
    return (
      <AuthGate
        hasAdmin={authStatus.hasAdmin}
        passcodeConfigured={authStatus.passcodeConfigured}
        supabaseConfigured={authStatus.supabaseConfigured}
        schemaReady={authStatus.schemaReady}
        setupSql={authStatus.setupSql}
        onRefreshStatus={refreshAuthStatus}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  const isAdmin = currentUser.role === "admin";
  const navItems: Array<{ id: ActiveTab; label: string }> = [
    {
      id: "input",
      label: queue.length > 0 ? `Antrean (${queue.length})` : "Input & Kunci",
    },
    { id: "report", label: "Hasil Koreksi" },
    {
      id: "history",
      label:
        history.length > 0
          ? `Rekap Kelas (${history.length})`
          : "Rekap Kelas",
    },
    ...(isAdmin ? [{ id: "graders" as const, label: "Tim Korektor" }] : []),
    { id: "guide", label: "Panduan" },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Three-Zone Top Bar Contract */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30 no-print">
        <div className="max-w-[1380px] mx-auto px-6 h-16 flex items-center justify-between gap-6">
          <div className="flex items-baseline gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setActiveTab("input")}
              className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 font-display"
            >
              Korektor LJK
            </button>
            <span className="hidden xl:inline text-xs text-slate-500 truncate">
              {currentUser.fullName} · {isAdmin ? "Admin" : "Guru Korektor"}
            </span>
          </div>

          <nav
            aria-label="Navigasi utama"
            className="hidden md:flex items-center gap-5 text-sm font-medium"
          >
            {navItems.map((nav) => {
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

          <div className="flex items-center gap-2 shrink-0">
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
                    : `Periksa (${schoolLevel})`}
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleLogout()}
              title="Keluar akun"
              aria-label="Keluar dari akun"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Keluar</span>
            </button>
          </div>
        </div>

        {/* Mobile Tab Strip */}
        <div className="md:hidden border-t border-slate-100 px-4 py-2 flex items-center justify-between gap-4 overflow-x-auto text-xs font-medium">
          <div className="flex items-center gap-4">
            {navItems.map((nav) => (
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
          <span className="text-[11px] text-slate-500 whitespace-nowrap shrink-0">
            {currentUser.fullName}
          </span>
        </div>
      </header>

      <main className="flex-1 max-w-[1380px] w-full mx-auto px-6 py-8">
        {isBatchRunning && batchProgress && (
          <div className="mb-6 bg-white border border-blue-200 rounded-xl px-5 py-4 flex flex-wrap items-center justify-between gap-4 no-print">
            <div className="flex items-center gap-3 min-w-0">
              <Loader2 className="w-4 h-4 text-blue-700 animate-spin shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <div className="text-sm font-medium text-slate-900 truncate">
                  Memproses {schoolLevel} 1 per 1 ({batchProgress.current} dari {batchProgress.total}):{" "}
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
                Pembaruan Skema Supabase Diperlukan
              </div>
              <p className="text-xs text-amber-800 mt-1 leading-relaxed">
                Salin dan jalankan skrip SQL terbaru di <strong>Supabase SQL Editor</strong> agar kolom jenjang SD/SMP dan catatan guru korektor tersimpan permanen.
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
                onClick={() => void hydrateFromDatabase(authToken, currentUser)}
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
                Pemeriksa Lembar Jawaban SD &amp; SMP
              </h1>
              <p className="text-sm sm:text-base text-slate-600 mt-2 leading-relaxed">
                Pilih jenjang (SD atau SMP), sesuaikan template serta kunci jawaban, lalu unggah batch gambar scan Epson untuk dikoreksi berurutan atas nama{" "}
                <span className="font-medium text-slate-800">{currentUser.fullName}</span>.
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

              {/* Right Zone: Level/Template Config & Answer Key */}
              <div className="lg:col-span-7 space-y-6">
                <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
                  <div className="pb-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
                    <h2 className="text-base font-semibold text-slate-900">
                      Jenjang, Template Lembar &amp; Kelas Scan
                    </h2>
                    <span className="text-xs font-mono text-slate-500">
                      Korektor: {currentUser.fullName}
                    </span>
                  </div>

                  {/* Jenjang SD / SMP Selector */}
                  <div>
                    <span className="block text-xs font-medium text-slate-700 mb-2">
                      Jenjang Sekolah
                    </span>
                    <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-lg">
                      <button
                        type="button"
                        onClick={() => setSchoolLevel("SMP")}
                        className={`py-2 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                          schoolLevel === "SMP"
                            ? "bg-white text-slate-900 shadow-xs"
                            : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        Jenjang SMP (50 Soal · A–D)
                      </button>
                      <button
                        type="button"
                        onClick={() => setSchoolLevel("SD")}
                        className={`py-2 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                          schoolLevel === "SD"
                            ? "bg-white text-slate-900 shadow-xs"
                            : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        Jenjang SD (SAS 5 Bagian / PG)
                      </button>
                    </div>
                  </div>

                  {/* SD-Specific Question Count & Option Count */}
                  {schoolLevel === "SD" && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 p-4 bg-slate-50 border border-slate-200 rounded-lg">
                      <div>
                        <span className="block text-xs font-medium text-slate-700 mb-2">
                          Jumlah Soal SD
                        </span>
                        {templateType === "sd_sas" ? (
                          <div className="text-xs text-slate-700 bg-white border border-slate-200 rounded-md px-3 py-2">
                            <span className="font-mono font-semibold text-slate-900">
                              {questionCount} Soal
                            </span>{" "}
                            <span className="text-slate-500">
                              (5 Bagian — atur jumlah tiap bagian di panel Kunci Jawaban)
                            </span>
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center gap-1.5">
                            {SD_QUESTION_PRESETS.map((preset) => (
                              <button
                                key={preset}
                                type="button"
                                onClick={() =>
                                  updateCurrentLevelConfig((prev) => ({
                                    ...prev,
                                    questionCount: preset,
                                    keys: resizeKeys(
                                      prev.keys,
                                      preset,
                                      prev.optionCount,
                                      prev.questionFormats
                                    ),
                                  }))
                                }
                                className={`px-2.5 py-1.5 text-xs font-mono font-medium rounded-md border transition-colors ${
                                  questionCount === preset
                                    ? "bg-blue-700 text-white border-blue-700"
                                    : "bg-white text-slate-700 border-slate-200 hover:bg-slate-100"
                                }`}
                              >
                                {preset} Soal
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      <div>
                        <span className="block text-xs font-medium text-slate-700 mb-2">
                          Jumlah Pilihan Ganda SD
                        </span>
                        <div className="grid grid-cols-2 gap-2 p-1 bg-slate-200/70 rounded-lg">
                          <button
                            type="button"
                            onClick={() =>
                              updateCurrentLevelConfig((prev) => ({
                                ...prev,
                                optionCount: 3,
                                keys: resizeKeys(
                                  prev.keys,
                                  prev.questionCount,
                                  3,
                                  prev.questionFormats
                                ),
                              }))
                            }
                            className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                              optionCount === 3
                                ? "bg-white text-slate-900 shadow-xs"
                                : "text-slate-600 hover:text-slate-900"
                            }`}
                          >
                            3 Opsi (A, B, C)
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              updateCurrentLevelConfig((prev) => ({
                                ...prev,
                                optionCount: 4,
                                keys: resizeKeys(
                                  prev.keys,
                                  prev.questionCount,
                                  4,
                                  prev.questionFormats
                                ),
                              }))
                            }
                            className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                              optionCount === 4
                                ? "bg-white text-slate-900 shadow-xs"
                                : "text-slate-600 hover:text-slate-900"
                            }`}
                          >
                            4 Opsi (A, B, C, D)
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Template Selector Adapted per Level */}
                  <div>
                    <span className="block text-xs font-medium text-slate-700 mb-2">
                      Template Tata Letak Lembar Jawaban ({schoolLevel})
                    </span>
                    {schoolLevel === "SMP" ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 p-1 bg-slate-100 rounded-lg">
                        <button
                          type="button"
                          onClick={() =>
                            updateCurrentLevelConfig((prev) => ({
                              ...prev,
                              templateType: "smp_3col",
                            }))
                          }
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
                          onClick={() =>
                            updateCurrentLevelConfig((prev) => ({
                              ...prev,
                              templateType: "auto",
                            }))
                          }
                          className={`py-2 px-3 text-xs font-medium rounded-md transition-colors text-left sm:text-center whitespace-nowrap ${
                            templateType === "auto"
                              ? "bg-white text-slate-900 shadow-xs"
                              : "text-slate-600 hover:text-slate-900"
                          }`}
                        >
                          Auto-Deteksi SMP (Tata Letak Bebas)
                        </button>
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 p-1 bg-slate-100 rounded-lg">
                        <button
                          type="button"
                          onClick={() =>
                            updateCurrentLevelConfig((prev) => {
                              const nextFormats =
                                prev.questionFormats && prev.questionFormats.length > 0
                                  ? prev.questionFormats
                                  : buildSdSasFormats(DEFAULT_SD_SAS_COUNTS);
                              const nextCount = nextFormats.length;
                              return {
                                ...prev,
                                templateType: "sd_sas",
                                questionCount: nextCount,
                                questionFormats: nextFormats,
                                keys: resizeKeys(
                                  prev.keys,
                                  nextCount,
                                  prev.optionCount,
                                  nextFormats
                                ),
                              };
                            })
                          }
                          className={`py-2 px-2.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                            templateType === "sd_sas"
                              ? "bg-white text-slate-900 shadow-xs"
                              : "text-slate-600 hover:text-slate-900"
                          }`}
                        >
                          SD SAS (5 Bagian)
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            updateCurrentLevelConfig((prev) => {
                              const nextCount =
                                prev.templateType === "sd_sas" ? 35 : prev.questionCount;
                              return {
                                ...prev,
                                templateType: "sd_2col",
                                questionCount: nextCount,
                                questionFormats: undefined,
                                keys: resizeKeys(prev.keys, nextCount, prev.optionCount),
                              };
                            })
                          }
                          className={`py-2 px-2.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                            templateType === "sd_2col"
                              ? "bg-white text-slate-900 shadow-xs"
                              : "text-slate-600 hover:text-slate-900"
                          }`}
                        >
                          SD 2-Kolom (PG)
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            updateCurrentLevelConfig((prev) => {
                              const nextCount =
                                prev.templateType === "sd_sas" ? 35 : prev.questionCount;
                              return {
                                ...prev,
                                templateType: "sd_3col",
                                questionCount: nextCount,
                                questionFormats: undefined,
                                keys: resizeKeys(prev.keys, nextCount, prev.optionCount),
                              };
                            })
                          }
                          className={`py-2 px-2.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                            templateType === "sd_3col"
                              ? "bg-white text-slate-900 shadow-xs"
                              : "text-slate-600 hover:text-slate-900"
                          }`}
                        >
                          SD 3-Kolom (PG)
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            updateCurrentLevelConfig((prev) => {
                              const nextCount =
                                prev.templateType === "sd_sas" ? 35 : prev.questionCount;
                              return {
                                ...prev,
                                templateType: "auto",
                                questionCount: nextCount,
                                questionFormats: undefined,
                                keys: resizeKeys(prev.keys, nextCount, prev.optionCount),
                              };
                            })
                          }
                          className={`py-2 px-2.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                            templateType === "auto"
                              ? "bg-white text-slate-900 shadow-xs"
                              : "text-slate-600 hover:text-slate-900"
                          }`}
                        >
                          Auto-Deteksi SD
                        </button>
                      </div>
                    )}
                    <p className="text-[11px] text-slate-500 mt-1.5">
                      {schoolLevel === "SD"
                        ? templateType === "sd_sas"
                          ? "Sesuai format lembar SAS SD (Banyuwangi / 5 bagian): I. Benar/Salah, II.A PG Tunggal, II.B PG Kompleks (multi-silang), III. Menjodohkan, IV. Jawaban Singkat, dan V. Uraian."
                          : templateType === "sd_2col"
                            ? `Membaca format SD PG 2 kolom vertikal (1–${Math.ceil(questionCount / 2)} & ${Math.ceil(questionCount / 2) + 1}–${questionCount}) dengan pilihan ${optionCount === 3 ? "A, B, C" : "A, B, C, D"}.`
                            : templateType === "sd_3col"
                              ? `Membaca format SD PG 3 kolom vertikal hingga nomor ${questionCount} dengan pilihan ${optionCount === 3 ? "A, B, C" : "A, B, C, D"}.`
                              : `Auto-deteksi tata letak bebas khusus lembar SD (${questionCount} soal PG).`
                        : templateType === "smp_3col"
                          ? "Menyesuaikan template baku ASAS SMP: Nama/Nomor/Mapel/Kelas dan 3 kolom nomor 1–17, 18–34, 35–50."
                          : "Membaca tata letak fleksibel SMP (2 kolom, 5 blok, atau format lainnya)."}
                    </p>
                  </div>

                  {/* Pemisahan Kelas */}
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
                        placeholder={
                          schoolLevel === "SD"
                            ? "Atau ketik kelas SD, mis. 5A"
                            : "Atau ketik kelas SMP, mis. 8A"
                        }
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
                          Poin 0–{questionCount}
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
                </section>

                <AnswerKeyEditor
                  answerKey={answerKey}
                  schoolLevel={schoolLevel}
                  templateType={templateType}
                  questionCount={questionCount}
                  optionCount={optionCount}
                  questionFormats={currentLevelConfig.questionFormats}
                  authToken={authToken}
                  onChange={(nextKeys) =>
                    updateCurrentLevelConfig((prev) => ({
                      ...prev,
                      keys: nextKeys,
                    }))
                  }
                  onChangeSdSasStructure={(nextFormats, nextKeys) =>
                    updateCurrentLevelConfig((prev) => ({
                      ...prev,
                      questionCount: nextFormats.length,
                      questionFormats: nextFormats,
                      keys: nextKeys,
                    }))
                  }
                />

                <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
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
                    Kunci {schoolLevel}:{" "}
                    <span className="font-mono font-medium text-slate-900">
                      {filledKeyCount}/{questionCount}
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
                          ? `Proses Antrean 1 per 1 (${pendingCount + errorCount} Lembar ${schoolLevel})`
                          : `Periksa Lembar ${schoolLevel} (1–${questionCount})`}
                      </button>
                    )}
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
                  Unggah lembar jawaban siswa dan lengkapi kunci soal terlebih dahulu untuk melihat laporan detail dan ekspor CSV.
                </p>
                <button
                  type="button"
                  onClick={() => setActiveTab("input")}
                  className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  Ke Halaman Antrean &amp; Kunci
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
                      <span className="mx-2" aria-hidden="true">·</span>
                      <span className="font-mono text-slate-700">
                        {activeResult.schoolLevel} · {activeResult.identitas.kelas}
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
            currentUser={currentUser}
            graders={graders}
            initialGraderFilter={recapGraderFilter}
            onSelectResult={handleSelectResult}
            onDeleteResult={(item) => {
              setHistory((prev) => prev.filter((h) => h.id !== item.id));
              if (item.persisted && authToken) {
                void fetch(`/api/results/${encodeURIComponent(item.id)}`, {
                  method: "DELETE",
                  headers: { Authorization: `Bearer ${authToken}` },
                }).catch(() => {});
              }
            }}
            onRenameClassGroup={handleRenameClassGroup}
            onExportRecapCsv={handleExportRecapCsv}
            onExportCombinedDetailsCsv={handleExportCombinedDetailsCsv}
            onGoToInput={() => setActiveTab("input")}
          />
        )}

        {activeTab === "graders" && isAdmin && (
          <GraderManagementPanel
            authToken={authToken}
            currentUser={currentUser}
            users={graders}
            history={history}
            onUsersChanged={() => fetchGradersList(authToken)}
            onFilterRecapByGrader={(graderKey) => {
              setRecapGraderFilter(graderKey);
              setActiveTab("history");
            }}
          />
        )}

        {activeTab === "guide" && <GuideSection />}
      </main>
    </div>
  );
}
