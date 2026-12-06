import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type {
  GradeResult,
  GradeSummary,
  GradedRow,
  ScoreScale,
  SheetTemplate,
  StudentIdentity,
} from "../types/grading.ts";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const SUPABASE_SETUP_SQL = `-- Jalankan skrip ini di Supabase SQL Editor untuk menyiapkan tabel Korektor LJK.

create extension if not exists pgcrypto;

create table if not exists public.answer_keys (
  id text primary key,
  name text not null default 'Kunci Utama',
  answers jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.grading_results (
  id uuid primary key default gen_random_uuid(),
  file_name text not null,
  student_name text not null,
  student_number text not null,
  subject text not null default '[Perlu Cek]',
  class_name text not null,
  template_type text not null default 'smp_3col',
  model_used text not null,
  score_scale text not null default 'scale100',
  duration_ms integer,
  general_notes text not null default '',
  summary jsonb not null,
  ambiguous_numbers jsonb not null,
  rows jsonb not null,
  csv text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_grading_results_created_at
  on public.grading_results (created_at desc);

alter table public.answer_keys enable row level security;
alter table public.grading_results enable row level security;

notify pgrst, 'reload schema';`;

export function isUuid(value: string): boolean {
  return UUID_REGEX.test(value);
}

export function isSupabaseConfigured(): boolean {
  const url = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  return Boolean(
    url &&
      key &&
      url.startsWith("https://") &&
      !/[\r\n\s]/.test(url) &&
      !/[\r\n\s]/.test(key)
  );
}

export function isMissingTableError(error: {
  code?: string;
  message?: string;
} | null): boolean {
  if (!error) return false;
  const code = (error.code ?? "").toUpperCase();
  const msg = (error.message ?? "").toLowerCase();
  return (
    code === "PGRST205" ||
    code === "42P01" ||
    msg.includes("schema cache") ||
    msg.includes("could not find the table") ||
    msg.includes("does not exist")
  );
}

let cachedClient: SupabaseClient | null = null;
let cachedConfigKey = "";

export function getSupabaseAdmin(): SupabaseClient | null {
  if (!isSupabaseConfigured()) return null;
  const url = process.env.SUPABASE_URL!.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY!.trim();

  const configKey = `${url}::${key.slice(0, 8)}`;
  if (!cachedClient || cachedConfigKey !== configKey) {
    cachedClient = createClient(url, key, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
    cachedConfigKey = configKey;
  }
  return cachedClient;
}

interface DbGradingRow {
  id: string;
  file_name: string;
  student_name: string;
  student_number: string;
  subject: string;
  class_name: string;
  template_type: string;
  model_used: string;
  score_scale: string;
  duration_ms: number | null;
  general_notes: string;
  summary: GradeSummary;
  ambiguous_numbers: number[];
  rows: GradedRow[];
  csv: string;
  created_at: string;
}

function mapDbRowToGradeResult(row: DbGradingRow): GradeResult {
  const created = new Date(row.created_at);
  const gradedAt = Number.isNaN(created.getTime())
    ? ""
    : created.toLocaleTimeString("id-ID", {
        hour: "2-digit",
        minute: "2-digit",
      });

  return {
    id: row.id,
    persisted: true,
    fileName: row.file_name,
    gradedAt,
    durationMs: row.duration_ms ?? undefined,
    templateType: (row.template_type as SheetTemplate) || "smp_3col",
    identitas: {
      nama: row.student_name,
      nomor: row.student_number,
      mataPelajaran: row.subject || "[Perlu Cek]",
      kelas: row.class_name,
    },
    catatanUmum: row.general_notes || "",
    modelUsed: row.model_used,
    scoreScale: (row.score_scale as ScoreScale) || "scale100",
    summary: row.summary,
    ambiguousNumbers: Array.isArray(row.ambiguous_numbers)
      ? row.ambiguous_numbers
      : [],
    rows: Array.isArray(row.rows) ? row.rows : [],
    csv: row.csv || "",
  };
}

export async function listGradingResults(
  limit = 100
): Promise<{ schemaReady: boolean; items: GradeResult[] }> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return { schemaReady: true, items: [] };

  const { data, error } = await supabase
    .from("grading_results")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(Math.min(Math.max(limit, 1), 200));

  if (error) {
    if (isMissingTableError(error)) {
      return { schemaReady: false, items: [] };
    }
    console.error("Supabase listGradingResults failed:", error.message);
    throw new Error("Gagal mengambil riwayat koreksi dari Supabase.");
  }

  return {
    schemaReady: true,
    items: ((data as DbGradingRow[] | null) ?? []).map(mapDbRowToGradeResult),
  };
}

export interface SaveGradingInput {
  fileName: string;
  identitas: StudentIdentity;
  templateType: SheetTemplate;
  modelUsed: string;
  scoreScale: ScoreScale;
  durationMs?: number;
  catatanUmum: string;
  summary: GradeSummary;
  ambiguousNumbers: number[];
  rows: GradedRow[];
  csv: string;
}

export async function saveGradingResult(
  input: SaveGradingInput
): Promise<{ schemaReady: boolean; id?: string }> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return { schemaReady: true };

  const { data, error } = await supabase
    .from("grading_results")
    .insert({
      file_name: input.fileName,
      student_name: input.identitas.nama,
      student_number: input.identitas.nomor,
      subject: input.identitas.mataPelajaran,
      class_name: input.identitas.kelas,
      template_type: input.templateType,
      model_used: input.modelUsed,
      score_scale: input.scoreScale,
      duration_ms: input.durationMs ?? null,
      general_notes: input.catatanUmum,
      summary: input.summary,
      ambiguous_numbers: input.ambiguousNumbers,
      rows: input.rows,
      csv: input.csv,
    })
    .select("id")
    .single();

  if (error) {
    if (isMissingTableError(error)) {
      return { schemaReady: false };
    }
    console.error("Supabase saveGradingResult failed:", error.message);
    throw new Error("Gagal menyimpan hasil koreksi ke Supabase.");
  }

  return { schemaReady: true, id: (data as { id: string }).id };
}

export async function updateGradingResultInDb(
  id: string,
  payload: {
    identitas: StudentIdentity;
    summary: GradeSummary;
    ambiguousNumbers: number[];
    rows: GradedRow[];
    csv: string;
  }
): Promise<{ schemaReady: boolean; updated: boolean }> {
  const supabase = getSupabaseAdmin();
  if (!supabase || !isUuid(id)) return { schemaReady: true, updated: false };

  const { error } = await supabase
    .from("grading_results")
    .update({
      student_name: payload.identitas.nama,
      student_number: payload.identitas.nomor,
      subject: payload.identitas.mataPelajaran,
      class_name: payload.identitas.kelas,
      summary: payload.summary,
      ambiguous_numbers: payload.ambiguousNumbers,
      rows: payload.rows,
      csv: payload.csv,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id);

  if (error) {
    if (isMissingTableError(error)) {
      return { schemaReady: false, updated: false };
    }
    console.error("Supabase updateGradingResultInDb failed:", error.message);
    throw new Error("Gagal memperbarui hasil koreksi di Supabase.");
  }

  return { schemaReady: true, updated: true };
}

export async function deleteGradingResultInDb(
  id: string
): Promise<{ schemaReady: boolean; deleted: boolean }> {
  const supabase = getSupabaseAdmin();
  if (!supabase || !isUuid(id)) return { schemaReady: true, deleted: false };

  const { error } = await supabase
    .from("grading_results")
    .delete()
    .eq("id", id);

  if (error) {
    if (isMissingTableError(error)) {
      return { schemaReady: false, deleted: false };
    }
    console.error("Supabase deleteGradingResultInDb failed:", error.message);
    throw new Error("Gagal menghapus hasil koreksi di Supabase.");
  }

  return { schemaReady: true, deleted: true };
}

export async function getSavedAnswerKeyFromDb(): Promise<{
  schemaReady: boolean;
  keys: string[] | null;
}> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return { schemaReady: true, keys: null };

  const { data, error } = await supabase
    .from("answer_keys")
    .select("answers")
    .eq("id", "default")
    .maybeSingle();

  if (error) {
    if (isMissingTableError(error)) {
      return { schemaReady: false, keys: null };
    }
    console.error("Supabase getSavedAnswerKeyFromDb failed:", error.message);
    throw new Error("Gagal mengambil kunci jawaban dari Supabase.");
  }

  if (!data || !Array.isArray((data as { answers?: unknown }).answers)) {
    return { schemaReady: true, keys: null };
  }
  const answers = (data as { answers: unknown[] }).answers;
  if (answers.length !== 50) return { schemaReady: true, keys: null };
  return {
    schemaReady: true,
    keys: answers.map((v) => (typeof v === "string" ? v : "")),
  };
}

export async function saveAnswerKeyToDb(
  answers: string[]
): Promise<{ schemaReady: boolean; saved: boolean }> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return { schemaReady: true, saved: false };

  const { error } = await supabase.from("answer_keys").upsert(
    {
      id: "default",
      name: "Kunci Utama",
      answers,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "id" }
  );

  if (error) {
    if (isMissingTableError(error)) {
      return { schemaReady: false, saved: false };
    }
    console.error("Supabase saveAnswerKeyToDb failed:", error.message);
    throw new Error("Gagal menyimpan kunci jawaban ke Supabase.");
  }

  return { schemaReady: true, saved: true };
}
