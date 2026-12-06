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

export function isUuid(value: string): boolean {
  return UUID_REGEX.test(value);
}

export function isSupabaseConfigured(): boolean {
  const url = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  return Boolean(url && key && url.startsWith("https://"));
}

let cachedClient: SupabaseClient | null = null;
let cachedConfigKey = "";

export function getSupabaseAdmin(): SupabaseClient | null {
  const url = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) return null;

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

export async function listGradingResults(limit = 100): Promise<GradeResult[]> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return [];

  const { data, error } = await supabase
    .from("grading_results")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(Math.min(Math.max(limit, 1), 200));

  if (error) {
    console.error("Supabase listGradingResults failed:", error.message);
    throw new Error("Gagal mengambil riwayat koreksi dari Supabase.");
  }

  return ((data as DbGradingRow[] | null) ?? []).map(mapDbRowToGradeResult);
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
): Promise<{ id: string } | null> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return null;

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
    console.error("Supabase saveGradingResult failed:", error.message);
    throw new Error("Gagal menyimpan hasil koreksi ke Supabase.");
  }

  return data as { id: string };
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
): Promise<boolean> {
  const supabase = getSupabaseAdmin();
  if (!supabase || !isUuid(id)) return false;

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
    console.error("Supabase updateGradingResultInDb failed:", error.message);
    throw new Error("Gagal memperbarui hasil koreksi di Supabase.");
  }

  return true;
}

export async function deleteGradingResultInDb(id: string): Promise<boolean> {
  const supabase = getSupabaseAdmin();
  if (!supabase || !isUuid(id)) return false;

  const { error } = await supabase
    .from("grading_results")
    .delete()
    .eq("id", id);

  if (error) {
    console.error("Supabase deleteGradingResultInDb failed:", error.message);
    throw new Error("Gagal menghapus hasil koreksi di Supabase.");
  }

  return true;
}

export async function getSavedAnswerKeyFromDb(): Promise<string[] | null> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return null;

  const { data, error } = await supabase
    .from("answer_keys")
    .select("answers")
    .eq("id", "default")
    .maybeSingle();

  if (error) {
    console.error("Supabase getSavedAnswerKeyFromDb failed:", error.message);
    throw new Error("Gagal mengambil kunci jawaban dari Supabase.");
  }

  if (!data || !Array.isArray((data as { answers?: unknown }).answers)) {
    return null;
  }
  const answers = (data as { answers: unknown[] }).answers;
  if (answers.length !== 50) return null;
  return answers.map((v) => (typeof v === "string" ? v : ""));
}

export async function saveAnswerKeyToDb(answers: string[]): Promise<boolean> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return false;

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
    console.error("Supabase saveAnswerKeyToDb failed:", error.message);
    throw new Error("Gagal menyimpan kunci jawaban ke Supabase.");
  }

  return true;
}
