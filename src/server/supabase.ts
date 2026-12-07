import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type {
  AppUser,
  GradeResult,
  GradeSummary,
  GradedRow,
  OptionCount,
  QuestionFormat,
  SchoolLevel,
  ScoreScale,
  SheetTemplate,
  StudentIdentity,
  UserRole,
} from "../types/grading.ts";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const SUPABASE_SETUP_SQL = `-- Jalankan skrip ini di Supabase SQL Editor untuk menyiapkan/memperbarui tabel Korektor LJK (SD & SMP + Multi-Role).

create extension if not exists pgcrypto;

create table if not exists public.app_users (
  id uuid primary key default gen_random_uuid(),
  username text unique not null,
  full_name text not null,
  role text not null check (role in ('admin', 'guru_korektor')),
  school_level text not null default 'BOTH' check (school_level in ('SD', 'SMP', 'BOTH')),
  subject_area text not null default '',
  password_hash text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.app_sessions (
  token_hash text primary key,
  user_id uuid not null references public.app_users(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_app_sessions_expires_at
  on public.app_sessions (expires_at);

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
  school_level text not null default 'SMP',
  question_count integer not null default 50,
  option_count integer not null default 4,
  template_type text not null default 'smp_3col',
  grader_id uuid references public.app_users(id) on delete set null,
  grader_name text not null default 'Admin',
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

alter table public.grading_results add column if not exists school_level text not null default 'SMP';
alter table public.grading_results add column if not exists question_count integer not null default 50;
alter table public.grading_results add column if not exists option_count integer not null default 4;
alter table public.grading_results add column if not exists grader_id uuid references public.app_users(id) on delete set null;
alter table public.grading_results add column if not exists grader_name text not null default 'Admin';

create index if not exists idx_grading_results_created_at
  on public.grading_results (created_at desc);

create index if not exists idx_grading_results_grader_id
  on public.grading_results (grader_id);

alter table public.app_users enable row level security;
alter table public.app_sessions enable row level security;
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

export function isSchemaOutdatedError(error: {
  code?: string;
  message?: string;
} | null): boolean {
  if (!error) return false;
  const code = (error.code ?? "").toUpperCase();
  const msg = (error.message ?? "").toLowerCase();
  return (
    code === "PGRST205" ||
    code === "PGRST204" ||
    code === "42P01" ||
    code === "42703" ||
    msg.includes("schema cache") ||
    msg.includes("could not find the table") ||
    msg.includes("could not find the") ||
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

function requireSupabaseClient(): SupabaseClient {
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    throw new Error(
      "Database Supabase belum dikonfigurasi (SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY wajib diatur)."
    );
  }
  return supabase;
}

interface DbUserRow {
  id: string;
  username: string;
  full_name: string;
  role: UserRole;
  school_level: "SD" | "SMP" | "BOTH";
  subject_area: string;
  password_hash: string;
  is_active: boolean;
  created_at: string;
}

function mapDbUserRow(row: DbUserRow): AppUser {
  return {
    id: row.id,
    username: row.username,
    fullName: row.full_name,
    role: row.role,
    schoolLevel: row.school_level || "BOTH",
    subjectArea: row.subject_area || "",
    isActive: Boolean(row.is_active),
    createdAt: row.created_at,
  };
}

export async function hasAnyAdminUser(): Promise<{
  schemaReady: boolean;
  hasAdmin: boolean;
}> {
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return { schemaReady: true, hasAdmin: false };
  }

  const { data: adminRows, error: usersErr } = await supabase
    .from("app_users")
    .select("id")
    .eq("role", "admin")
    .limit(1);

  if (usersErr) {
    if (isSchemaOutdatedError(usersErr) || !usersErr.message) {
      return { schemaReady: false, hasAdmin: false };
    }
    console.error("Supabase hasAnyAdminUser failed:", usersErr.message);
    throw new Error("Gagal memeriksa status akun admin di database.");
  }

  const { error: sessErr } = await supabase
    .from("app_sessions")
    .select("token_hash")
    .limit(1);

  if (sessErr && (isSchemaOutdatedError(sessErr) || !sessErr.message)) {
    return { schemaReady: false, hasAdmin: false };
  }

  const { error: resultsErr } = await supabase
    .from("grading_results")
    .select("id,school_level,question_count,option_count,grader_id,grader_name")
    .limit(1);

  if (resultsErr && (isSchemaOutdatedError(resultsErr) || !resultsErr.message)) {
    return { schemaReady: false, hasAdmin: false };
  }

  return {
    schemaReady: true,
    hasAdmin: Array.isArray(adminRows) && adminRows.length > 0,
  };
}

export async function findUserByUsername(username: string): Promise<{
  schemaReady: boolean;
  user: (AppUser & { passwordHash: string }) | null;
}> {
  const normalized = username.trim().toLowerCase();
  const supabase = requireSupabaseClient();

  const { data, error } = await supabase
    .from("app_users")
    .select("*")
    .eq("username", normalized)
    .maybeSingle();

  if (error) {
    if (isSchemaOutdatedError(error)) {
      return { schemaReady: false, user: null };
    }
    console.error("Supabase findUserByUsername failed:", error.message);
    throw new Error("Gagal mengambil data pengguna dari database.");
  }

  if (!data) return { schemaReady: true, user: null };
  const row = data as DbUserRow;
  return {
    schemaReady: true,
    user: {
      ...mapDbUserRow(row),
      passwordHash: row.password_hash,
    },
  };
}

export async function createUserInDb(input: {
  username: string;
  fullName: string;
  role: UserRole;
  schoolLevel: "SD" | "SMP" | "BOTH";
  subjectArea: string;
  passwordHash: string;
}): Promise<{ schemaReady: boolean; user?: AppUser; duplicate?: boolean }> {
  const normalizedUsername = input.username.trim().toLowerCase();
  const supabase = requireSupabaseClient();

  const { data, error } = await supabase
    .from("app_users")
    .insert({
      username: normalizedUsername,
      full_name: input.fullName.trim(),
      role: input.role,
      school_level: input.schoolLevel,
      subject_area: input.subjectArea.trim(),
      password_hash: input.passwordHash,
      is_active: true,
    })
    .select("*")
    .single();

  if (error) {
    if (isSchemaOutdatedError(error)) {
      return { schemaReady: false };
    }
    if (error.code === "23505" || error.message.toLowerCase().includes("duplicate")) {
      return { schemaReady: true, duplicate: true };
    }
    console.error("Supabase createUserInDb failed:", error.message);
    throw new Error("Gagal menyimpan akun pengguna ke database Supabase.");
  }

  return { schemaReady: true, user: mapDbUserRow(data as DbUserRow) };
}

export async function listUsersFromDb(): Promise<{
  schemaReady: boolean;
  users: AppUser[];
}> {
  const supabase = requireSupabaseClient();

  const { data, error } = await supabase
    .from("app_users")
    .select("id,username,full_name,role,school_level,subject_area,is_active,created_at")
    .order("role", { ascending: true })
    .order("full_name", { ascending: true });

  if (error) {
    if (isSchemaOutdatedError(error)) {
      return { schemaReady: false, users: [] };
    }
    console.error("Supabase listUsersFromDb failed:", error.message);
    throw new Error("Gagal mengambil daftar pengguna dari database.");
  }

  return {
    schemaReady: true,
    users: ((data as DbUserRow[] | null) ?? []).map(mapDbUserRow),
  };
}

export async function updateUserInDb(
  id: string,
  updates: {
    fullName?: string;
    role?: UserRole;
    schoolLevel?: "SD" | "SMP" | "BOTH";
    subjectArea?: string;
    isActive?: boolean;
    passwordHash?: string;
  }
): Promise<{ schemaReady: boolean; user?: AppUser }> {
  const supabase = requireSupabaseClient();

  if (!isUuid(id)) return { schemaReady: true };

  const patch: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };
  if (updates.fullName !== undefined) patch.full_name = updates.fullName.trim();
  if (updates.role !== undefined) patch.role = updates.role;
  if (updates.schoolLevel !== undefined) patch.school_level = updates.schoolLevel;
  if (updates.subjectArea !== undefined) patch.subject_area = updates.subjectArea.trim();
  if (updates.isActive !== undefined) patch.is_active = updates.isActive;
  if (updates.passwordHash !== undefined) patch.password_hash = updates.passwordHash;

  const { data, error } = await supabase
    .from("app_users")
    .update(patch)
    .eq("id", id)
    .select("id,username,full_name,role,school_level,subject_area,is_active,created_at")
    .maybeSingle();

  if (error) {
    if (isSchemaOutdatedError(error)) {
      return { schemaReady: false };
    }
    console.error("Supabase updateUserInDb failed:", error.message);
    throw new Error("Gagal memperbarui akun pengguna di database.");
  }

  return {
    schemaReady: true,
    user: data ? mapDbUserRow(data as DbUserRow) : undefined,
  };
}

export async function deleteUserInDb(id: string): Promise<{
  schemaReady: boolean;
  deleted: boolean;
}> {
  const supabase = requireSupabaseClient();

  if (!isUuid(id)) return { schemaReady: true, deleted: false };

  const { error } = await supabase
    .from("app_users")
    .delete()
    .eq("id", id)
    .eq("role", "guru_korektor");

  if (error) {
    if (isSchemaOutdatedError(error)) {
      return { schemaReady: false, deleted: false };
    }
    console.error("Supabase deleteUserInDb failed:", error.message);
    throw new Error("Gagal menghapus akun pengguna dari database.");
  }

  return { schemaReady: true, deleted: true };
}

export async function createSessionInDb(
  tokenHash: string,
  userId: string,
  expiresAtIso: string
): Promise<{ schemaReady: boolean }> {
  const supabase = requireSupabaseClient();

  const { error } = await supabase.from("app_sessions").insert({
    token_hash: tokenHash,
    user_id: userId,
    expires_at: expiresAtIso,
  });

  if (error) {
    if (isSchemaOutdatedError(error)) {
      return { schemaReady: false };
    }
    console.error("Supabase createSessionInDb failed:", error.message);
    throw new Error("Gagal menyimpan sesi login ke database.");
  }

  return { schemaReady: true };
}

export async function getSessionUserFromDb(tokenHash: string): Promise<{
  schemaReady: boolean;
  user: AppUser | null;
}> {
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return { schemaReady: true, user: null };
  }

  const { data: sess, error: sessError } = await supabase
    .from("app_sessions")
    .select("user_id,expires_at")
    .eq("token_hash", tokenHash)
    .maybeSingle();

  if (sessError) {
    if (isSchemaOutdatedError(sessError)) {
      return { schemaReady: false, user: null };
    }
    return { schemaReady: true, user: null };
  }

  if (!sess) return { schemaReady: true, user: null };
  const sessRow = sess as { user_id: string; expires_at: string };
  if (new Date(sessRow.expires_at).getTime() <= Date.now()) {
    await supabase.from("app_sessions").delete().eq("token_hash", tokenHash);
    return { schemaReady: true, user: null };
  }

  const { data: userRow, error: userError } = await supabase
    .from("app_users")
    .select("id,username,full_name,role,school_level,subject_area,is_active,created_at")
    .eq("id", sessRow.user_id)
    .maybeSingle();

  if (userError || !userRow) return { schemaReady: true, user: null };
  const mapped = mapDbUserRow(userRow as DbUserRow);
  if (!mapped.isActive) return { schemaReady: true, user: null };
  return { schemaReady: true, user: mapped };
}

export async function deleteSessionFromDb(tokenHash: string): Promise<void> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return;
  await supabase.from("app_sessions").delete().eq("token_hash", tokenHash);
}

interface DbGradingRow {
  id: string;
  file_name: string;
  student_name: string;
  student_number: string;
  subject: string;
  class_name: string;
  school_level?: string | null;
  question_count?: number | null;
  option_count?: number | null;
  template_type: string;
  grader_id?: string | null;
  grader_name?: string | null;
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

  const rows = Array.isArray(row.rows) ? row.rows : [];
  const schoolLevel: SchoolLevel = row.school_level === "SD" ? "SD" : "SMP";
  const questionCount =
    typeof row.question_count === "number" && row.question_count > 0
      ? row.question_count
      : rows.length || 50;
  const optionCount: OptionCount = row.option_count === 3 ? 3 : 4;

  return {
    id: row.id,
    persisted: true,
    fileName: row.file_name,
    gradedAt,
    durationMs: row.duration_ms ?? undefined,
    schoolLevel,
    questionCount,
    optionCount,
    templateType: (row.template_type as SheetTemplate) || "smp_3col",
    questionFormats: rows.some((r) => r.format)
      ? rows.map((r) => r.format || "pg")
      : undefined,
    graderId: row.grader_id ?? undefined,
    graderName: row.grader_name || "Admin / Tidak Tercatat",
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
    rows,
    csv: row.csv || "",
  };
}

export async function listGradingResults(options?: {
  limit?: number;
  graderIdFilter?: string;
}): Promise<{ schemaReady: boolean; items: GradeResult[] }> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return { schemaReady: true, items: [] };

  const limit = Math.min(Math.max(options?.limit ?? 150, 1), 300);
  let query = supabase
    .from("grading_results")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(limit);

  if (options?.graderIdFilter) {
    if (!isUuid(options.graderIdFilter)) {
      return { schemaReady: true, items: [] };
    }
    query = query.eq("grader_id", options.graderIdFilter);
  }

  const { data, error } = await query;

  if (error) {
    if (isSchemaOutdatedError(error)) {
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

export async function getGradingResultOwner(id: string): Promise<{
  schemaReady: boolean;
  found: boolean;
  graderId: string | null;
}> {
  const supabase = getSupabaseAdmin();
  if (!supabase || !isUuid(id)) {
    return { schemaReady: true, found: false, graderId: null };
  }

  const { data, error } = await supabase
    .from("grading_results")
    .select("id,grader_id")
    .eq("id", id)
    .maybeSingle();

  if (error) {
    if (isSchemaOutdatedError(error)) {
      return { schemaReady: false, found: false, graderId: null };
    }
    throw new Error("Gagal memeriksa kepemilikan hasil koreksi.");
  }

  if (!data) return { schemaReady: true, found: false, graderId: null };
  return {
    schemaReady: true,
    found: true,
    graderId: (data as { grader_id?: string | null }).grader_id ?? null,
  };
}

export interface SaveGradingInput {
  fileName: string;
  identitas: StudentIdentity;
  schoolLevel: SchoolLevel;
  questionCount: number;
  optionCount: OptionCount;
  templateType: SheetTemplate;
  graderId?: string;
  graderName: string;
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

  const validGraderId =
    input.graderId && isUuid(input.graderId) ? input.graderId : null;

  const { data, error } = await supabase
    .from("grading_results")
    .insert({
      file_name: input.fileName,
      student_name: input.identitas.nama,
      student_number: input.identitas.nomor,
      subject: input.identitas.mataPelajaran,
      class_name: input.identitas.kelas,
      school_level: input.schoolLevel,
      question_count: input.questionCount,
      option_count: input.optionCount,
      template_type: input.templateType,
      grader_id: validGraderId,
      grader_name: input.graderName,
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
    if (isSchemaOutdatedError(error)) {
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
    if (isSchemaOutdatedError(error)) {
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
    if (isSchemaOutdatedError(error)) {
      return { schemaReady: false, deleted: false };
    }
    console.error("Supabase deleteGradingResultInDb failed:", error.message);
    throw new Error("Gagal menghapus hasil koreksi di Supabase.");
  }

  return { schemaReady: true, deleted: true };
}

export interface StoredAnswerKeyConfig {
  keys: string[];
  questionCount: number;
  optionCount: OptionCount;
  templateType: SheetTemplate;
  questionFormats?: QuestionFormat[];
}

export async function getSavedAnswerKeyFromDb(
  level: SchoolLevel = "SMP"
): Promise<{
  schemaReady: boolean;
  config: StoredAnswerKeyConfig | null;
}> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return { schemaReady: true, config: null };

  const keyId = level === "SD" ? "sd" : "smp";
  let { data, error } = await supabase
    .from("answer_keys")
    .select("answers")
    .eq("id", keyId)
    .maybeSingle();

  if (!error && !data && level === "SMP") {
    const legacy = await supabase
      .from("answer_keys")
      .select("answers")
      .eq("id", "default")
      .maybeSingle();
    data = legacy.data;
    error = legacy.error;
  }

  if (error) {
    if (isSchemaOutdatedError(error)) {
      return { schemaReady: false, config: null };
    }
    console.error("Supabase getSavedAnswerKeyFromDb failed:", error.message);
    throw new Error("Gagal mengambil kunci jawaban dari Supabase.");
  }

  if (!data) return { schemaReady: true, config: null };
  const raw = (data as { answers?: unknown }).answers;

  if (Array.isArray(raw)) {
    return {
      schemaReady: true,
      config: {
        keys: raw.map((v) => (typeof v === "string" ? v : "")),
        questionCount: raw.length || (level === "SD" ? 40 : 50),
        optionCount: 4,
        templateType: level === "SD" ? "sd_sas" : "smp_3col",
      },
    };
  }

  if (raw && typeof raw === "object" && Array.isArray((raw as { keys?: unknown }).keys)) {
    const obj = raw as {
      keys: unknown[];
      questionCount?: number;
      optionCount?: number;
      templateType?: SheetTemplate;
      questionFormats?: QuestionFormat[];
    };
    const qCount =
      typeof obj.questionCount === "number" && obj.questionCount >= 10 && obj.questionCount <= 50
        ? obj.questionCount
        : obj.keys.length || (level === "SD" ? 40 : 50);
    return {
      schemaReady: true,
      config: {
        keys: obj.keys.map((v) => (typeof v === "string" ? v : "")),
        questionCount: qCount,
        optionCount: obj.optionCount === 3 ? 3 : 4,
        templateType: obj.templateType || (level === "SD" ? "sd_sas" : "smp_3col"),
        questionFormats: Array.isArray(obj.questionFormats)
          ? obj.questionFormats
          : undefined,
      },
    };
  }

  return { schemaReady: true, config: null };
}

export async function saveAnswerKeyToDb(
  level: SchoolLevel,
  config: StoredAnswerKeyConfig
): Promise<{ schemaReady: boolean; saved: boolean }> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return { schemaReady: true, saved: false };

  const keyId = level === "SD" ? "sd" : "smp";
  const { error } = await supabase.from("answer_keys").upsert(
    {
      id: keyId,
      name: level === "SD" ? "Kunci Utama SD" : "Kunci Utama SMP",
      answers: config,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "id" }
  );

  if (error) {
    if (isSchemaOutdatedError(error)) {
      return { schemaReady: false, saved: false };
    }
    console.error("Supabase saveAnswerKeyToDb failed:", error.message);
    throw new Error("Gagal menyimpan kunci jawaban ke Supabase.");
  }

  return { schemaReady: true, saved: true };
}
