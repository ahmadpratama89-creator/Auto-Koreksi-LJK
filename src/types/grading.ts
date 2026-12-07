export type AnswerChoice = "A" | "B" | "C" | "D";
export type ReadAnswer = string;
export type QuestionStatus = "BENAR" | "SALAH" | "KOSONG" | "AMBIGU";
export type ScoreScale = "points50" | "scale100";
export type GradingMode = "fast" | "standard" | "deep";
export type SchoolLevel = "SMP" | "SD";
export type OptionCount = 3 | 4;
export type SheetTemplate = "smp_3col" | "sd_sas" | "sd_2col" | "sd_3col" | "auto";
export type UserRole = "admin" | "guru_korektor";

export type QuestionFormat =
  | "pg"
  | "pg_kompleks"
  | "benar_salah"
  | "menjodohkan"
  | "isian"
  | "uraian";

export interface SdSasSectionCounts {
  benar_salah: number;
  pg: number;
  pg_kompleks: number;
  menjodohkan: number;
  isian: number;
  uraian: number;
}

export const DEFAULT_SD_SAS_COUNTS: SdSasSectionCounts = {
  benar_salah: 5,
  pg: 10,
  pg_kompleks: 5,
  menjodohkan: 5,
  isian: 10,
  uraian: 5,
};

export interface AppUser {
  id: string;
  username: string;
  fullName: string;
  role: UserRole;
  schoolLevel: SchoolLevel | "BOTH";
  subjectArea: string;
  isActive: boolean;
  createdAt?: string;
}

export interface StudentIdentity {
  nama: string;
  nomor: string;
  kelas: string;
  mataPelajaran: string;
}

export interface GradedRow {
  no: number;
  format?: QuestionFormat;
  jawabanTerbaca: ReadAnswer;
  kunci: string;
  status: QuestionStatus;
  skor: number;
  catatan: string;
  manualVerified?: boolean;
}

export interface GradeSummary {
  benar: number;
  salah: number;
  kosong: number;
  ambigu: number;
  totalSkor: number;
  maxSkor: number;
  nilaiSkala100: number;
}

export type BatchItemStatus = "queued" | "processing" | "done" | "error";

export interface BatchQueueItem {
  id: string;
  file: File;
  fileName: string;
  fileSize: number;
  previewUrl: string;
  targetClass?: string;
  schoolLevel?: SchoolLevel;
  optimizedBase64?: string;
  optimizedMimeType?: string;
  status: BatchItemStatus;
  errorMsg?: string;
  resultId?: string;
}

export interface GradeResult {
  id: string;
  persisted?: boolean;
  queueItemId?: string;
  fileName: string;
  gradedAt: string;
  durationMs?: number;
  schoolLevel: SchoolLevel;
  questionCount: number;
  optionCount: OptionCount;
  templateType?: SheetTemplate;
  questionFormats?: QuestionFormat[];
  graderId?: string;
  graderName?: string;
  identitas: StudentIdentity;
  catatanUmum: string;
  modelUsed: string;
  scoreScale: ScoreScale;
  summary: GradeSummary;
  ambiguousNumbers: number[];
  rows: GradedRow[];
  csv: string;
}

export interface UploadedSheet {
  fileName: string;
  fileSize: number;
  mimeType: string;
  base64: string;
  previewUrl: string;
}

export function getChoicesForOptionCount(optionCount: OptionCount): AnswerChoice[] {
  return optionCount === 3 ? ["A", "B", "C"] : ["A", "B", "C", "D"];
}

export function getDefaultTemplateForLevel(level: SchoolLevel): SheetTemplate {
  return level === "SD" ? "sd_sas" : "smp_3col";
}

export function buildSdSasFormats(
  counts: SdSasSectionCounts = DEFAULT_SD_SAS_COUNTS
): QuestionFormat[] {
  const result: QuestionFormat[] = [];
  const order: Array<keyof SdSasSectionCounts> = [
    "benar_salah",
    "pg",
    "pg_kompleks",
    "menjodohkan",
    "isian",
    "uraian",
  ];
  for (const key of order) {
    const count = Math.max(0, Math.min(50, Math.round(counts[key] || 0)));
    for (let i = 0; i < count; i++) {
      if (result.length < 50) result.push(key);
    }
  }
  return result;
}

export function extractSdSasCounts(formats: QuestionFormat[]): SdSasSectionCounts {
  const counts: SdSasSectionCounts = {
    benar_salah: 0,
    pg: 0,
    pg_kompleks: 0,
    menjodohkan: 0,
    isian: 0,
    uraian: 0,
  };
  for (const f of formats) {
    if (f in counts) counts[f] += 1;
  }
  return counts;
}

export function getFormatShortLabel(format?: QuestionFormat): string {
  switch (format) {
    case "benar_salah":
      return "B/S";
    case "pg_kompleks":
      return "PGK";
    case "menjodohkan":
      return "Jodoh";
    case "isian":
      return "Isian";
    case "uraian":
      return "Uraian";
    default:
      return "PG";
  }
}

export function normalizeBenarSalahValue(raw: string): "BENAR" | "SALAH" | "" {
  const cleaned = raw.trim().toUpperCase();
  if (cleaned === "BENAR" || cleaned === "B" || cleaned === "TRUE" || cleaned === "T") {
    return "BENAR";
  }
  if (cleaned === "SALAH" || cleaned === "S" || cleaned === "FALSE" || cleaned === "F") {
    return "SALAH";
  }
  return "";
}

export function normalizePgKompleksValue(
  raw: string,
  optionCount: OptionCount = 4
): string {
  const allowed = optionCount === 3 ? new Set(["A", "B", "C"]) : new Set(["A", "B", "C", "D"]);
  const tokens = raw
    .toUpperCase()
    .split(/[^ABCD]+/)
    .flatMap((chunk) => (chunk.length > 1 && /^[ABCD]+$/.test(chunk) ? chunk.split("") : [chunk]))
    .filter((ch) => allowed.has(ch));
  const uniqueSorted = Array.from(new Set(tokens)).sort();
  return uniqueSorted.join(",");
}

export function matchesWrittenKey(
  readValue: string,
  keyValue: string,
  format: QuestionFormat
): boolean {
  const r = readValue.trim().toLowerCase().replace(/\s+/g, " ");
  const k = keyValue.trim().toLowerCase().replace(/\s+/g, " ");
  if (!r || !k) return false;
  if (r === k) return true;

  if (format === "menjodohkan") {
    const rLetter = r.match(/^([a-z])(?:\s*[.)-]|\s|$)/)?.[1];
    const kLetter = k.match(/^([a-z])(?:\s*[.)-]|\s|$)/)?.[1];
    if (rLetter && kLetter && rLetter === kLetter) return true;
    const rText = r.replace(/^[a-z]\s*[.)-]\s*/, "").trim();
    const kText = k.replace(/^[a-z]\s*[.)-]\s*/, "").trim();
    if (rText && kText && rText === kText) return true;
  }

  return false;
}

function escapeCsvField(value: string | number): string {
  const str = String(value ?? "");
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildCsvFromRows(rows: GradedRow[]): string {
  const header = "No,Tipe,Jawaban_Terbaca,Kunci,Status,Skor,Catatan";
  const lines = rows.map((r) =>
    [
      r.no,
      escapeCsvField(getFormatShortLabel(r.format)),
      escapeCsvField(r.jawabanTerbaca),
      escapeCsvField(r.kunci),
      escapeCsvField(r.status),
      r.skor,
      escapeCsvField(r.catatan || "-"),
    ].join(",")
  );
  return [header, ...lines].join("\n");
}

export function computeScoreSummary(
  rows: GradedRow[],
  scoreScale: ScoreScale,
  questionCount: number,
  optionCount: OptionCount = 4
): { normalizedRows: GradedRow[]; summary: GradeSummary; ambiguousNumbers: number[] } {
  const totalQ = Math.max(1, questionCount || rows.length || 50);
  const pointPerCorrect =
    scoreScale === "scale100" ? Number((100 / totalQ).toFixed(2)) : 1;

  const normalizedRows = rows.map((row) => {
    const format: QuestionFormat = row.format ?? "pg";
    const upperRead = row.jawabanTerbaca.trim().toUpperCase();
    let status: QuestionStatus;

    if (upperRead === "KOSONG" || row.jawabanTerbaca.trim() === "") {
      status = "KOSONG";
    } else if (upperRead === "AMBIGU") {
      status = "AMBIGU";
    } else if (format === "pg") {
      status =
        upperRead === row.kunci.trim().toUpperCase() ? "BENAR" : "SALAH";
    } else if (format === "benar_salah") {
      const rBs = normalizeBenarSalahValue(row.jawabanTerbaca);
      const kBs = normalizeBenarSalahValue(row.kunci);
      status = rBs && kBs && rBs === kBs ? "BENAR" : "SALAH";
    } else if (format === "pg_kompleks") {
      const rMulti = normalizePgKompleksValue(row.jawabanTerbaca, optionCount);
      const kMulti = normalizePgKompleksValue(row.kunci, optionCount);
      status = rMulti && kMulti && rMulti === kMulti ? "BENAR" : "SALAH";
    } else {
      // Written formats (menjodohkan, isian, uraian):
      // Preserve explicit BENAR/SALAH from AI semantic check or manual teacher override;
      // fall back to exact/prefix match if status is not yet resolved.
      if (row.manualVerified || row.status === "BENAR" || row.status === "SALAH") {
        status = row.status;
      } else {
        status = matchesWrittenKey(row.jawabanTerbaca, row.kunci, format)
          ? "BENAR"
          : "SALAH";
      }
    }

    return {
      ...row,
      format,
      status,
      skor: status === "BENAR" ? pointPerCorrect : 0,
    };
  });

  const benar = normalizedRows.filter((r) => r.status === "BENAR").length;
  const salah = normalizedRows.filter((r) => r.status === "SALAH").length;
  const kosong = normalizedRows.filter((r) => r.status === "KOSONG").length;
  const ambigu = normalizedRows.filter((r) => r.status === "AMBIGU").length;
  const nilaiSkala100 = Number(((benar / totalQ) * 100).toFixed(1));
  const totalSkor = scoreScale === "scale100" ? nilaiSkala100 : benar;
  const maxSkor = scoreScale === "scale100" ? 100 : totalQ;

  return {
    normalizedRows,
    ambiguousNumbers: normalizedRows.filter((r) => r.status === "AMBIGU").map((r) => r.no),
    summary: {
      benar,
      salah,
      kosong,
      ambigu,
      totalSkor,
      maxSkor,
      nilaiSkala100,
    },
  };
}

export function recomputeGradeResult(
  current: GradeResult,
  updatedRows: GradedRow[],
  updatedIdentity?: StudentIdentity
): GradeResult {
  const totalQ = current.questionCount || updatedRows.length || 50;
  const { normalizedRows, summary, ambiguousNumbers } = computeScoreSummary(
    updatedRows,
    current.scoreScale,
    totalQ,
    current.optionCount ?? 4
  );

  return {
    ...current,
    identitas: updatedIdentity ?? current.identitas,
    rows: normalizedRows,
    ambiguousNumbers,
    summary,
    csv: buildCsvFromRows(normalizedRows),
  };
}

export function normalizeClassName(raw?: string | null): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed || /^\[?perlu\s*cek\]?$/i.test(trimmed)) {
    return "";
  }
  const withoutPrefix = trimmed.replace(/^(kelas|kls\.?)\s+/i, "").trim();
  if (!withoutPrefix) return "";

  const compact = withoutPrefix.replace(/\s+/g, " ");
  const numericClassMatch = compact.match(/^(\d{1,2})\s*[-_/.]?\s*([a-zA-Z]{1,3})$/);
  if (numericClassMatch) {
    return `${numericClassMatch[1]}${numericClassMatch[2].toUpperCase()}`;
  }

  const romanClassMatch = compact.match(
    /^(VIII|VII|IX|XII|XI|VI|IV|III|II|I|V|X)\s*[-_/.]?\s*([a-zA-Z]{1,3})$/i
  );
  if (romanClassMatch) {
    return `${romanClassMatch[1].toUpperCase()} ${romanClassMatch[2].toUpperCase()}`;
  }

  return compact;
}
