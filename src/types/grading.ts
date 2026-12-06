export type AnswerChoice = "A" | "B" | "C" | "D";
export type ReadAnswer = AnswerChoice | "KOSONG" | "AMBIGU";
export type QuestionStatus = "BENAR" | "SALAH" | "KOSONG" | "AMBIGU";
export type ScoreScale = "points50" | "scale100";
export type GradingMode = "fast" | "standard" | "deep";
export type SheetTemplate = "smp_3col" | "auto";

export interface StudentIdentity {
  nama: string;
  nomor: string;
  kelas: string;
  mataPelajaran: string;
}

export interface GradedRow {
  no: number;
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
  templateType?: SheetTemplate;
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

function escapeCsvField(value: string | number): string {
  const str = String(value ?? "");
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildCsvFromRows(rows: GradedRow[]): string {
  const header = "No,Jawaban_Terbaca,Kunci,Status,Skor,Catatan";
  const lines = rows.map((r) =>
    [
      r.no,
      escapeCsvField(r.jawabanTerbaca),
      escapeCsvField(r.kunci),
      escapeCsvField(r.status),
      r.skor,
      escapeCsvField(r.catatan || "-"),
    ].join(",")
  );
  return [header, ...lines].join("\n");
}

export function recomputeGradeResult(
  current: GradeResult,
  updatedRows: GradedRow[],
  updatedIdentity?: StudentIdentity
): GradeResult {
  const pointPerCorrect = current.scoreScale === "scale100" ? 2 : 1;

  const normalizedRows = updatedRows.map((row) => {
    let status: QuestionStatus;
    if (row.jawabanTerbaca === "KOSONG") {
      status = "KOSONG";
    } else if (row.jawabanTerbaca === "AMBIGU") {
      status = "AMBIGU";
    } else if (row.jawabanTerbaca === row.kunci) {
      status = "BENAR";
    } else {
      status = "SALAH";
    }

    return {
      ...row,
      status,
      skor: status === "BENAR" ? pointPerCorrect : 0,
    };
  });

  const benar = normalizedRows.filter((r) => r.status === "BENAR").length;
  const salah = normalizedRows.filter((r) => r.status === "SALAH").length;
  const kosong = normalizedRows.filter((r) => r.status === "KOSONG").length;
  const ambigu = normalizedRows.filter((r) => r.status === "AMBIGU").length;
  const totalSkor = normalizedRows.reduce((sum, r) => sum + r.skor, 0);

  return {
    ...current,
    identitas: updatedIdentity ?? current.identitas,
    rows: normalizedRows,
    ambiguousNumbers: normalizedRows.filter((r) => r.status === "AMBIGU").map((r) => r.no),
    summary: {
      benar,
      salah,
      kosong,
      ambigu,
      totalSkor,
      maxSkor: 50 * pointPerCorrect,
      nilaiSkala100: benar * 2,
    },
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

