import express from "express";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";
import {
  extractBearerToken,
  generateSessionToken,
  getConfiguredAdminPasscode,
  getConfiguredAdminUsername,
  hashPassword,
  hashSessionToken,
  requireAdmin,
  requireAuth,
  safeEqualStrings,
  verifyPassword,
  type AuthenticatedRequest,
} from "./auth.ts";
import {
  SUPABASE_SETUP_SQL,
  createSessionInDb,
  createUserInDb,
  deleteGradingResultInDb,
  deleteSessionFromDb,
  deleteUserInDb,
  findUserByUsername,
  getGradingResultOwner,
  getSavedAnswerKeyFromDb,
  hasAnyAdminUser,
  isSupabaseConfigured,
  listGradingResults,
  listUsersFromDb,
  saveAnswerKeyToDb,
  saveGradingResult,
  updateGradingResultInDb,
  updateUserInDb,
} from "./supabase.ts";
import {
  DEFAULT_SD_SAS_COUNTS,
  buildCsvFromRows,
  buildSdSasFormats,
  computeScoreSummary,
  normalizeBenarSalahValue,
  normalizeClassName,
  normalizePgKompleksValue,
  type GradedRow,
  type OptionCount,
  type QuestionFormat,
  type QuestionStatus,
  type ReadAnswer,
  type SchoolLevel,
  type ScoreScale,
  type SheetTemplate,
  type StudentIdentity,
} from "../types/grading.ts";

const ALLOWED_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/heic",
  "application/pdf",
]);

function resolveGeminiApiKey(): string {
  const raw =
    process.env.GEMINI_API_KEY ??
    process.env.GOOGLE_API_KEY ??
    "";
  return raw.trim().replace(/^["']+|["']+$/g, "").trim();
}

function getGeminiStatus(): { configured: boolean; issue?: string } {
  const apiKey = resolveGeminiApiKey();
  if (!apiKey || apiKey === "MY_GEMINI_API_KEY") {
    return { configured: false, issue: "GEMINI_API_KEY_MISSING" };
  }
  if (/[\r\n\s]/.test(apiKey) || apiKey.length > 256) {
    return { configured: false, issue: "GEMINI_API_KEY_MALFORMED" };
  }
  return { configured: true };
}

function getGeminiClient(): GoogleGenAI {
  const status = getGeminiStatus();
  if (!status.configured) {
    throw new Error(status.issue || "GEMINI_API_KEY_MISSING");
  }
  return new GoogleGenAI({
    apiKey: resolveGeminiApiKey(),
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

const VALID_QUESTION_FORMATS = new Set<QuestionFormat>([
  "pg",
  "pg_kompleks",
  "benar_salah",
  "menjodohkan",
  "isian",
  "uraian",
]);

function normalizeAnswerLetter(raw: unknown, optionCount: OptionCount = 4): string {
  if (typeof raw !== "string") return "";
  const cleaned = raw.trim().toUpperCase();
  const allowed = optionCount === 3 ? ["A", "B", "C"] : ["A", "B", "C", "D"];
  return allowed.includes(cleaned) ? cleaned : "";
}

function normalizeKeyByFormat(
  raw: unknown,
  format: QuestionFormat,
  optionCount: OptionCount = 4
): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (format === "pg") return normalizeAnswerLetter(trimmed, optionCount);
  if (format === "pg_kompleks") return normalizePgKompleksValue(trimmed, optionCount);
  if (format === "benar_salah") return normalizeBenarSalahValue(trimmed);
  return trimmed.slice(0, 400);
}

function normalizeReadAnswerByFormat(
  raw: unknown,
  format: QuestionFormat,
  optionCount: OptionCount = 4
): ReadAnswer {
  if (typeof raw !== "string") return "AMBIGU";
  const trimmed = raw.trim();
  if (!trimmed) return "KOSONG";
  const upper = trimmed.toUpperCase();
  if (upper === "KOSONG" || upper === "AMBIGU") return upper;

  if (format === "pg") {
    const allowed = optionCount === 3 ? ["A", "B", "C"] : ["A", "B", "C", "D"];
    return allowed.includes(upper) ? upper : "AMBIGU";
  }
  if (format === "pg_kompleks") {
    const multi = normalizePgKompleksValue(trimmed, optionCount);
    return multi || "AMBIGU";
  }
  if (format === "benar_salah") {
    const bs = normalizeBenarSalahValue(trimmed);
    return bs || "AMBIGU";
  }
  return trimmed.slice(0, 500);
}

function normalizeSchoolLevel(raw: unknown): SchoolLevel {
  return raw === "SD" ? "SD" : "SMP";
}

function normalizeOptionCount(raw: unknown): OptionCount {
  return raw === 3 ? 3 : 4;
}

function normalizeQuestionCount(
  raw: unknown,
  level: SchoolLevel,
  templateType?: SheetTemplate
): number {
  if (typeof raw === "number" && Number.isInteger(raw) && raw >= 10 && raw <= 50) {
    return raw;
  }
  if (level === "SD") {
    return templateType === "sd_sas" ? 40 : 35;
  }
  return 50;
}

function normalizeQuestionFormats(
  rawFormats: unknown,
  templateType: SheetTemplate,
  questionCount: number,
  schoolLevel: SchoolLevel
): QuestionFormat[] {
  if (Array.isArray(rawFormats) && rawFormats.length > 0) {
    return Array.from({ length: questionCount }, (_, idx) => {
      const f = rawFormats[idx];
      return typeof f === "string" && VALID_QUESTION_FORMATS.has(f as QuestionFormat)
        ? (f as QuestionFormat)
        : "pg";
    });
  }
  if (schoolLevel === "SD" && templateType === "sd_sas") {
    const defaults = buildSdSasFormats(DEFAULT_SD_SAS_COUNTS);
    return Array.from({ length: questionCount }, (_, idx) => defaults[idx] ?? "uraian");
  }
  return Array.from({ length: questionCount }, () => "pg");
}

function describeFormatRanges(formats: QuestionFormat[]): string {
  const ranges: string[] = [];
  let start = 0;
  const labelMap: Record<QuestionFormat, string> = {
    benar_salah: "Benar/Salah",
    pg: "PG Tunggal",
    pg_kompleks: "PG Kompleks (bisa >1 silang)",
    menjodohkan: "Menjodohkan",
    isian: "Jawaban Singkat",
    uraian: "Jawaban Uraian",
  };
  while (start < formats.length) {
    const fmt = formats[start];
    let end = start;
    while (end + 1 < formats.length && formats[end + 1] === fmt) {
      end++;
    }
    const rangeLabel = start === end ? `No.${start + 1}` : `No.${start + 1}-${end + 1}`;
    ranges.push(`${rangeLabel}: ${labelMap[fmt]}`);
    start = end + 1;
  }
  return ranges.join(" | ");
}

interface GradedRowInput {
  no: number;
  jawabanTerbaca: ReadAnswer;
  penilaianTertulis?: string;
  catatan: string;
}

function mapGeminiError(err: unknown): { status: number; message: string; code: string } {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg === "GEMINI_API_KEY_MISSING") {
    return {
      status: 503,
      code: "API_KEY_MISSING",
      message:
        "Kunci API Gemini belum dikonfigurasi pada server. Silakan periksa Settings > Secrets atau Environment Variables.",
    };
  }
  const lower = msg.toLowerCase();
  if (
    msg === "GEMINI_API_KEY_MALFORMED" ||
    lower.includes("headers.append") ||
    lower.includes("invalid header value")
  ) {
    return {
      status: 400,
      code: "API_KEY_MALFORMED",
      message:
        "Nilai GEMINI_API_KEY pada Settings > Secrets / Environment Variables tidak valid karena berisi spasi, baris baru, atau teks lain (misalnya skrip SQL). Perbaiki GEMINI_API_KEY dengan kunci API Gemini asli.",
    };
  }
  if (
    lower.includes("permission_denied") ||
    lower.includes("403") ||
    lower.includes("resource_exhausted") ||
    lower.includes("429") ||
    lower.includes("paid") ||
    lower.includes("billing")
  ) {
    return {
      status: 402,
      code: "PAID_KEY_OR_QUOTA",
      message:
        "Model Gemini 4 Carbon memerlukan API key berbayar aktif atau kuota telah habis. Gunakan Mode Cepat / Standar atau perbarui key.",
    };
  }
  if (lower.includes("api_key_invalid") || (lower.includes("400") && lower.includes("key"))) {
    return {
      status: 400,
      code: "API_KEY_INVALID",
      message: "API key Gemini tidak valid. Silakan periksa konfigurasi server.",
    };
  }
  return {
    status: 500,
    code: "GEMINI_ERROR",
    message: `Gagal memproses koreksi AI: ${msg}`,
  };
}

function buildLayoutInstruction(
  schoolLevel: SchoolLevel,
  templateType: SheetTemplate,
  questionCount: number,
  optionCount: OptionCount,
  questionFormats: QuestionFormat[]
): string {
  const optionLetters = optionCount === 3 ? "A, B, C" : "A, B, C, D";
  const optionRangeDesc =
    optionCount === 3
      ? "3 pilihan huruf (A, B, C)"
      : "4 pilihan huruf (A, B, C, D)";

  if (schoolLevel === "SD") {
    if (templateType === "sd_sas") {
      const rangeSummary = describeFormatRanges(questionFormats);
      return `JENJANG SD — TEMPLATE BAKU SAS / PKG SD (${questionCount} SOAL MULTI-BAGIAN):
- Bagian atas berisi kotak identitas siswa SD: Nama, Nomor, Kelas (mis. IV C / 4C), Mapel, SD (nama sekolah), Nilai.
- Lembar jawaban tersusun berurutan ke bawah dalam beberapa bagian sesuai format berikut:
  ${rangeSummary}
- ATURAN PEMBACAAN TIAP TIPE SOAL:
  1) Benar/Salah: siswa menulis "Benar"/"Salah" atau "B"/"S". Normalkan hasil bacaan ke "BENAR" atau "SALAH".
  2) PG Tunggal: siswa menyilang (X) tepat satu huruf (${optionLetters}). Jika >1 tanda tanpa coretan pembatalan yang jelas, isi "AMBIGU".
  3) PG Kompleks: siswa memang BOLEH menyilang LEBIH DARI SATU huruf (${optionLetters}) pada nomor yang sama! Baca SEMUA huruf yang disilang dengan jelas lalu tulis urut abjad dipisah koma (mis. "A,C" atau "B,D"). Jangan menandai PG Kompleks sebagai AMBIGU hanya karena ada 2 tanda silang, kecuali tanda sangat pudar/membingungkan.
  4) Menjodohkan: baca huruf atau pasangan kata yang ditulis siswa persis seperti tertulis (mis. "e. ijabah" atau "E").
  5) Jawaban Singkat & Jawaban Uraian: transkripsikan tulisan tangan siswa SD seakurat mungkin. Jika siswa mencoret lalu menulis ulang di sebelahnya, baca jawaban final yang jelas. Jika tidak ada jawaban isi "KOSONG"; jika tulisan benar-benar tidak terbaca sama sekali isi "AMBIGU".
- Catatan khusus: jika siswa menulis nomor tambahan di sela kolom, utamakan mencocokkan nomor 1 sampai ${questionCount} sesuai bagian tercetak resminya (atau tulisan jelas jika bagian tersebut memang kosong pada cetakan).`;
    }
    if (templateType === "sd_2col") {
      const splitPoint = Math.ceil(questionCount / 2);
      return `JENJANG SD — TATA LETAK TEMPLATE 2 KOLOM VERTIKAL (${questionCount} SOAL, ${optionRangeDesc}):
- Bagian atas berisi kotak identitas siswa SD: Nama Siswa, Nomor Absen/Peserta, Kelas (mis. 4A, 5B, 6A), dan Mata Pelajaran.
- Soal Pilihan Ganda berjumlah ${questionCount} nomor tersusun dalam 2 kolom vertikal (baca per kolom dari atas ke bawah):
  * Kolom 1 (kiri): Nomor 1 sampai ${splitPoint}
  * Kolom 2 (kanan): Nomor ${splitPoint + 1} sampai ${questionCount}
- Setiap nomor memiliki pilihan ${optionLetters}. Siswa SD menandai jawaban dengan tanda silang (X), centang (✓), lingkaran, atau arsiran pada huruf pilihan.`;
    }
    if (templateType === "sd_3col") {
      const c1 = Math.ceil(questionCount / 3);
      const c2 = Math.ceil((questionCount * 2) / 3);
      return `JENJANG SD — TATA LETAK TEMPLATE 3 KOLOM RINGKAS (${questionCount} SOAL, ${optionRangeDesc}):
- Bagian atas berisi identitas siswa SD (Nama, Nomor, Kelas, Mata Pelajaran).
- Soal tersusun dalam 3 kolom vertikal (baca per kolom dari atas ke bawah):
  * Kolom 1 (kiri): Nomor 1 sampai ${c1}
  * Kolom 2 (tengah): Nomor ${c1 + 1} sampai ${c2}
  * Kolom 3 (kanan): Nomor ${c2 + 1} sampai ${questionCount}
- Pilihan jawaban per nomor adalah ${optionLetters} dengan tanda silang (X), centang (✓), lingkaran, atau coretan.`;
    }
    return `JENJANG SD — TATA LETAK FLEKSIBEL (${questionCount} SOAL, ${optionRangeDesc}):
- Lembar jawaban siswa SD berisi nomor soal 1 sampai ${questionCount} yang dapat terbagi ke dalam beberapa bagian atau kolom. Telusuri nomor tercetak secara berurutan 1 hingga ${questionCount}.`;
  }

  if (templateType === "smp_3col") {
    const c1 = questionCount === 50 ? 17 : Math.ceil(questionCount / 3);
    const c2 = questionCount === 50 ? 34 : Math.ceil((questionCount * 2) / 3);
    return `JENJANG SMP — TATA LETAK TEMPLATE BAKU 3 KOLOM VERTIKAL (${questionCount} SOAL, ${optionRangeDesc}):
- Bagian atas berisi kotak identitas: Kiri = Nama & Nomor; Kanan = Mata Pelajaran & Kelas.
- Bagian Pilihan Ganda tersusun dalam tepat 3 kolom vertikal (baca per kolom dari atas ke bawah):
  * Kolom 1 (kiri): Nomor 1 sampai ${c1}
  * Kolom 2 (tengah): Nomor ${c1 + 1} sampai ${c2}
  * Kolom 3 (kanan): Nomor ${c2 + 1} sampai ${questionCount}
- Setiap nomor menampilkan huruf ${optionLetters} tanpa lingkaran/kotak; siswa menandai jawaban dengan tanda silang (X), centang (✓), atau coretan langsung pada huruf pilihan.`;
  }

  return `JENJANG SMP — TATA LETAK FLEKSIBEL (${questionCount} SOAL, ${optionRangeDesc}):
- Lembar dapat terbagi dalam beberapa kolom/blok nomor soal. Telusuri nomor soal yang tercetak dari 1 sampai ${questionCount} secara berurutan.
- Siswa menandai pilihan menggunakan tanda silang (X), centang (✓), lingkaran, arsiran, atau coretan pada huruf ${optionLetters}.`;
}

export function createApiApp(): express.Express {
  const app = express();
  const jsonParser = express.json({ limit: "30mb" });

  // Vercel pre-parses req.body; skip express.json stream reader if body is already populated
  app.use((req, res, next) => {
    if (req.body !== undefined && req.body !== null && typeof req.body === "object") {
      next();
      return;
    }
    jsonParser(req, res, next);
  });

  app.get("/api/health", async (_req, res) => {
    const gemini = getGeminiStatus();
    let adminInitialized = false;
    let schemaReady = true;
    try {
      const adminStatus = await hasAnyAdminUser();
      adminInitialized = adminStatus.hasAdmin;
      schemaReady = adminStatus.schemaReady;
    } catch {
      // Keep health endpoint resilient
    }
    res.json({
      ok: true,
      geminiConfigured: gemini.configured,
      geminiIssue: gemini.issue,
      supabaseConfigured: isSupabaseConfigured(),
      adminInitialized,
      schemaReady,
    });
  });

  // Authentication & First-Run Admin Setup
  app.get("/api/auth/status", async (_req, res) => {
    try {
      const configuredUsername = getConfiguredAdminUsername();
      const configuredPasscode = getConfiguredAdminPasscode();
      const passcodeConfigured = Boolean(configuredPasscode);
      let adminStatus = await hasAnyAdminUser();

      if (
        isSupabaseConfigured() &&
        adminStatus.schemaReady &&
        !adminStatus.hasAdmin &&
        configuredUsername &&
        configuredPasscode
      ) {
        const existing = await findUserByUsername(configuredUsername);
        if (existing.schemaReady && !existing.user) {
          const created = await createUserInDb({
            username: configuredUsername,
            fullName: "Admin Utama",
            role: "admin",
            schoolLevel: "BOTH",
            subjectArea: "Koordinator Koreksi",
            passwordHash: hashPassword(configuredPasscode),
          });
          if (created.user) {
            adminStatus = { schemaReady: true, hasAdmin: true };
          }
        }
      }

      res.json({
        schemaReady: adminStatus.schemaReady,
        setupSql: adminStatus.schemaReady ? undefined : SUPABASE_SETUP_SQL,
        hasAdmin: adminStatus.hasAdmin,
        passcodeConfigured,
        supabaseConfigured: isSupabaseConfigured(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Gagal memeriksa status autentikasi.";
      res.status(500).json({ error: msg });
    }
  });

  app.post("/api/auth/setup-admin", async (req, res) => {
    try {
      if (!isSupabaseConfigured()) {
        res.status(503).json({
          error:
            "Database Supabase belum dikonfigurasi. Atur SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY terlebih dahulu agar akun tersimpan di database.",
        });
        return;
      }

      if (getConfiguredAdminPasscode()) {
        res.status(409).json({
          error:
            "ADMIN_PASSCODE sudah dikonfigurasi di server. Gunakan halaman masuk Admin.",
        });
        return;
      }

      const adminStatus = await hasAnyAdminUser();
      if (!adminStatus.schemaReady) {
        res.status(503).json({
          schemaReady: false,
          setupSql: SUPABASE_SETUP_SQL,
          error: "Tabel Supabase perlu diperbarui sebelum aktivasi akun Admin.",
        });
        return;
      }
      if (adminStatus.hasAdmin) {
        res.status(409).json({
          error: "Akun Admin sudah aktif. Silakan masuk menggunakan akun Admin yang terdaftar.",
        });
        return;
      }

      const { username, fullName, password } = req.body as {
        username?: string;
        fullName?: string;
        password?: string;
      };

      const cleanUsername = (username ?? "").trim().toLowerCase();
      const cleanName = (fullName ?? "").trim();
      const cleanPassword = password ?? "";

      if (cleanName.length < 2) {
        res.status(400).json({ error: "Nama lengkap Admin minimal 2 karakter." });
        return;
      }
      if (!/^[a-z0-9._@-]{3,64}$/.test(cleanUsername)) {
        res.status(400).json({
          error: "Username/email Admin minimal 3 karakter (huruf, angka, ., _, @, -).",
        });
        return;
      }
      if (cleanPassword.length < 6) {
        res.status(400).json({ error: "Kata sandi Admin minimal 6 karakter." });
        return;
      }

      const created = await createUserInDb({
        username: cleanUsername,
        fullName: cleanName,
        role: "admin",
        schoolLevel: "BOTH",
        subjectArea: "Koordinator Koreksi",
        passwordHash: hashPassword(cleanPassword),
      });

      if (!created.schemaReady) {
        res.status(503).json({
          schemaReady: false,
          setupSql: SUPABASE_SETUP_SQL,
          error: "Tabel pengguna Supabase belum tersedia.",
        });
        return;
      }
      if (created.duplicate || !created.user) {
        res.status(409).json({ error: "Username sudah terdaftar di database." });
        return;
      }

      const rawToken = generateSessionToken();
      const expiresAtIso = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      await createSessionInDb(hashSessionToken(rawToken), created.user.id, expiresAtIso);

      res.status(201).json({ token: rawToken, user: created.user });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Gagal mengaktifkan akun Admin.";
      res.status(500).json({ error: msg });
    }
  });

  app.post("/api/auth/register", async (req, res) => {
    try {
      if (!isSupabaseConfigured()) {
        res.status(503).json({
          error:
            "Database Supabase belum dikonfigurasi. Pendaftaran akun membutuhkan koneksi Supabase aktif.",
        });
        return;
      }

      const { username, fullName, schoolLevel, subjectArea, password } = req.body as {
        username?: string;
        fullName?: string;
        schoolLevel?: "SD" | "SMP" | "BOTH";
        subjectArea?: string;
        password?: string;
      };

      const cleanUsername = (username ?? "").trim().toLowerCase();
      const cleanName = (fullName ?? "").trim();
      const cleanLevel =
        schoolLevel === "SD" || schoolLevel === "SMP" ? schoolLevel : "BOTH";
      const cleanSubject = (subjectArea ?? "").trim();
      const cleanPassword = password ?? "";

      if (cleanName.length < 2) {
        res.status(400).json({ error: "Nama lengkap guru minimal 2 karakter." });
        return;
      }
      if (!/^[a-z0-9._@-]{3,64}$/.test(cleanUsername)) {
        res.status(400).json({
          error: "Username/email minimal 3 karakter (huruf, angka, ., _, @, -).",
        });
        return;
      }
      if (cleanPassword.length < 6) {
        res.status(400).json({ error: "Kata sandi minimal 6 karakter." });
        return;
      }

      // Server always enforces guru_korektor role for self-registration
      const created = await createUserInDb({
        username: cleanUsername,
        fullName: cleanName,
        role: "guru_korektor",
        schoolLevel: cleanLevel,
        subjectArea: cleanSubject,
        passwordHash: hashPassword(cleanPassword),
      });

      if (!created.schemaReady) {
        res.status(503).json({
          schemaReady: false,
          setupSql: SUPABASE_SETUP_SQL,
          error: "Tabel pengguna Supabase belum tersedia.",
        });
        return;
      }
      if (created.duplicate || !created.user) {
        res.status(409).json({ error: "Username/email tersebut sudah terdaftar di database." });
        return;
      }

      const rawToken = generateSessionToken();
      const expiresAtIso = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      const sessRes = await createSessionInDb(
        hashSessionToken(rawToken),
        created.user.id,
        expiresAtIso
      );
      if (!sessRes.schemaReady) {
        res.status(503).json({
          schemaReady: false,
          setupSql: SUPABASE_SETUP_SQL,
          error: "Tabel sesi Supabase belum tersedia.",
        });
        return;
      }

      res.status(201).json({ token: rawToken, user: created.user });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Gagal mendaftarkan akun guru korektor.";
      res.status(500).json({ error: msg });
    }
  });

  app.post("/api/auth/login", async (req, res) => {
    try {
      if (!isSupabaseConfigured()) {
        res.status(503).json({
          error:
            "Database Supabase belum dikonfigurasi. Atur SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY terlebih dahulu.",
        });
        return;
      }

      const { username, password } = req.body as {
        username?: string;
        password?: string;
      };

      const cleanUsername = (username ?? "").trim().toLowerCase();
      const rawPassword = password ?? "";
      if (!cleanUsername || !rawPassword) {
        res.status(400).json({ error: "Username/email dan kata sandi wajib diisi." });
        return;
      }

      const found = await findUserByUsername(cleanUsername);
      if (!found.schemaReady) {
        res.status(503).json({
          schemaReady: false,
          setupSql: SUPABASE_SETUP_SQL,
          error: "Tabel pengguna Supabase belum tersedia.",
        });
        return;
      }

      const configuredPasscode = getConfiguredAdminPasscode();
      let authenticatedUser = found.user;

      if (authenticatedUser) {
        const matchesPassword = verifyPassword(rawPassword, authenticatedUser.passwordHash);
        const matchesEnvAdminPasscode =
          authenticatedUser.role === "admin" &&
          Boolean(configuredPasscode) &&
          safeEqualStrings(rawPassword, configuredPasscode);

        if (!matchesPassword && !matchesEnvAdminPasscode) {
          res.status(401).json({ error: "Username atau kata sandi salah." });
          return;
        }
        if (!authenticatedUser.isActive) {
          res.status(403).json({
            error: "Akun guru korektor ini sedang dinonaktifkan oleh Admin.",
          });
          return;
        }
      } else if (
        configuredPasscode &&
        (cleanUsername === (getConfiguredAdminUsername() || "admin") ||
          cleanUsername === "admin" ||
          !(await hasAnyAdminUser()).hasAdmin) &&
        safeEqualStrings(rawPassword, configuredPasscode)
      ) {
        const provisioned = await createUserInDb({
          username: cleanUsername,
          fullName: "Admin Utama",
          role: "admin",
          schoolLevel: "BOTH",
          subjectArea: "Koordinator Koreksi",
          passwordHash: hashPassword(rawPassword),
        });
        if (!provisioned.user) {
          res.status(500).json({ error: "Gagal menginisialisasi akun Admin ke database." });
          return;
        }
        authenticatedUser = { ...provisioned.user, passwordHash: "" };
      } else {
        res.status(401).json({ error: "Username atau kata sandi salah." });
        return;
      }

      const rawToken = generateSessionToken();
      const expiresAtIso = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      const sessRes = await createSessionInDb(
        hashSessionToken(rawToken),
        authenticatedUser.id,
        expiresAtIso
      );
      if (!sessRes.schemaReady) {
        res.status(503).json({
          schemaReady: false,
          setupSql: SUPABASE_SETUP_SQL,
          error: "Tabel sesi Supabase belum tersedia.",
        });
        return;
      }

      const { passwordHash: _ignored, ...publicUser } = authenticatedUser;
      res.json({ token: rawToken, user: publicUser });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Gagal memproses login.";
      res.status(500).json({ error: msg });
    }
  });

  app.get("/api/auth/me", requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ user: req.authUser });
  });

  app.post("/api/auth/logout", async (req, res) => {
    try {
      const rawToken = extractBearerToken(req);
      if (rawToken) {
        await deleteSessionFromDb(hashSessionToken(rawToken));
      }
      res.json({ ok: true });
    } catch {
      res.json({ ok: true });
    }
  });

  // Admin-only User & Grader (Admin / Guru Korektor) Account Management in Supabase
  app.get("/api/graders", requireAuth, requireAdmin, async (_req, res) => {
    try {
      const result = await listUsersFromDb();
      res.json({
        schemaReady: result.schemaReady,
        setupSql: result.schemaReady ? undefined : SUPABASE_SETUP_SQL,
        users: result.users,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Gagal memuat daftar pengguna dari database.";
      res.status(500).json({ error: msg });
    }
  });

  app.post("/api/graders", requireAuth, requireAdmin, async (req, res) => {
    try {
      const { username, fullName, role, schoolLevel, subjectArea, password } = req.body as {
        username?: string;
        fullName?: string;
        role?: "admin" | "guru_korektor";
        schoolLevel?: "SD" | "SMP" | "BOTH";
        subjectArea?: string;
        password?: string;
      };

      const cleanUsername = (username ?? "").trim().toLowerCase();
      const cleanName = (fullName ?? "").trim();
      const cleanRole = role === "admin" ? "admin" : "guru_korektor";
      const cleanLevel =
        schoolLevel === "SD" || schoolLevel === "SMP" ? schoolLevel : "BOTH";
      const cleanSubject = (subjectArea ?? "").trim();
      const rawPassword = password ?? "";

      if (cleanName.length < 2) {
        res.status(400).json({ error: "Nama lengkap pengguna minimal 2 karakter." });
        return;
      }
      if (!/^[a-z0-9._@-]{3,64}$/.test(cleanUsername)) {
        res.status(400).json({
          error: "Username/email minimal 3 karakter (huruf, angka, ., _, @, -).",
        });
        return;
      }
      if (rawPassword.length < 6) {
        res.status(400).json({ error: "Kata sandi awal minimal 6 karakter." });
        return;
      }

      const created = await createUserInDb({
        username: cleanUsername,
        fullName: cleanName,
        role: cleanRole,
        schoolLevel: cleanLevel,
        subjectArea: cleanSubject,
        passwordHash: hashPassword(rawPassword),
      });

      if (!created.schemaReady) {
        res.status(503).json({
          schemaReady: false,
          setupSql: SUPABASE_SETUP_SQL,
          error: "Tabel pengguna Supabase belum siap.",
        });
        return;
      }
      if (created.duplicate || !created.user) {
        res.status(409).json({ error: "Username tersebut sudah terdaftar di database." });
        return;
      }

      res.status(201).json({ user: created.user });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Gagal menyimpan pengguna ke database.";
      res.status(500).json({ error: msg });
    }
  });

  app.patch(
    "/api/graders/:id",
    requireAuth,
    requireAdmin,
    async (req: AuthenticatedRequest, res) => {
      try {
        const { id } = req.params;
        const { fullName, schoolLevel, subjectArea, isActive, password } = req.body as {
          fullName?: string;
          schoolLevel?: "SD" | "SMP" | "BOTH";
          subjectArea?: string;
          isActive?: boolean;
          password?: string;
        };

        if (req.authUser?.id === id && isActive === false) {
          res.status(400).json({ error: "Admin tidak dapat menonaktifkan akun sendiri." });
          return;
        }
        if (password !== undefined && password.length < 6) {
          res.status(400).json({ error: "Kata sandi baru minimal 6 karakter." });
          return;
        }

        const result = await updateUserInDb(id, {
          fullName: typeof fullName === "string" && fullName.trim().length >= 2 ? fullName : undefined,
          schoolLevel:
            schoolLevel === "SD" || schoolLevel === "SMP" || schoolLevel === "BOTH"
              ? schoolLevel
              : undefined,
          subjectArea: typeof subjectArea === "string" ? subjectArea : undefined,
          isActive: typeof isActive === "boolean" ? isActive : undefined,
          passwordHash: password ? hashPassword(password) : undefined,
        });

        if (!result.schemaReady) {
          res.status(503).json({ schemaReady: false, setupSql: SUPABASE_SETUP_SQL });
          return;
        }
        if (!result.user) {
          res.status(404).json({ error: "Akun pengguna tidak ditemukan di database." });
          return;
        }
        res.json({ user: result.user });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Gagal memperbarui akun pengguna.";
        res.status(500).json({ error: msg });
      }
    }
  );

  app.delete(
    "/api/graders/:id",
    requireAuth,
    requireAdmin,
    async (req: AuthenticatedRequest, res) => {
      try {
        const { id } = req.params;
        if (req.authUser?.id === id) {
          res.status(400).json({ error: "Admin tidak dapat menghapus akun sendiri." });
          return;
        }
        const result = await deleteUserInDb(id);
        res.json({ schemaReady: result.schemaReady, deleted: result.deleted });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Gagal menghapus akun pengguna.";
        res.status(500).json({ error: msg });
      }
    }
  );

  // Supabase persistence: Answer Key per School Level (SD / SMP)
  app.get("/api/answer-key", requireAuth, async (req, res) => {
    try {
      const level = normalizeSchoolLevel(req.query.level);
      if (!isSupabaseConfigured()) {
        res.json({ configured: false, schemaReady: true, config: null });
        return;
      }
      const result = await getSavedAnswerKeyFromDb(level);
      res.json({
        configured: true,
        schemaReady: result.schemaReady,
        setupSql: result.schemaReady ? undefined : SUPABASE_SETUP_SQL,
        config: result.config,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Gagal memuat kunci jawaban.";
      res.status(500).json({ error: msg });
    }
  });

  app.put("/api/answer-key", requireAuth, async (req, res) => {
    try {
      const { level, keys, questionCount, optionCount, templateType, questionFormats } =
        req.body as {
          level?: unknown;
          keys?: unknown;
          questionCount?: unknown;
          optionCount?: unknown;
          templateType?: SheetTemplate;
          questionFormats?: unknown;
        };
      const schoolLevel = normalizeSchoolLevel(level);
      const resolvedTemplate: SheetTemplate =
        templateType || (schoolLevel === "SD" ? "sd_sas" : "smp_3col");
      const qCount = normalizeQuestionCount(questionCount, schoolLevel, resolvedTemplate);
      const optCount = normalizeOptionCount(optionCount);

      if (!Array.isArray(keys) || keys.length < 10 || keys.length > 50) {
        res.status(400).json({ error: "Kunci jawaban harus berisi antara 10 hingga 50 elemen." });
        return;
      }

      const formats = normalizeQuestionFormats(
        questionFormats,
        resolvedTemplate,
        qCount,
        schoolLevel
      );

      const sanitized = Array.from({ length: qCount }, (_, idx) =>
        normalizeKeyByFormat(keys[idx], formats[idx], optCount)
      );

      if (!isSupabaseConfigured()) {
        res.json({ configured: false, schemaReady: true, saved: false });
        return;
      }
      const result = await saveAnswerKeyToDb(schoolLevel, {
        keys: sanitized,
        questionCount: qCount,
        optionCount: optCount,
        templateType: resolvedTemplate,
        questionFormats: formats,
      });
      res.json({
        configured: true,
        schemaReady: result.schemaReady,
        setupSql: result.schemaReady ? undefined : SUPABASE_SETUP_SQL,
        saved: result.saved,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Gagal menyimpan kunci jawaban.";
      res.status(500).json({ error: msg });
    }
  });

  // Supabase persistence: Grading Results (RBAC: Admin sees all; Guru Korektor sees own)
  app.get("/api/results", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      if (!isSupabaseConfigured()) {
        res.json({ configured: false, schemaReady: true, items: [] });
        return;
      }
      const user = req.authUser!;
      const result = await listGradingResults({
        limit: 200,
        graderIdFilter: user.role === "admin" ? undefined : user.id,
      });
      res.json({
        configured: true,
        schemaReady: result.schemaReady,
        setupSql: result.schemaReady ? undefined : SUPABASE_SETUP_SQL,
        items: result.items,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Gagal memuat data hasil koreksi.";
      res.status(500).json({ error: msg });
    }
  });

  app.patch(
    "/api/results/:id",
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      try {
        if (!isSupabaseConfigured()) {
          res.json({ configured: false, schemaReady: true, updated: false });
          return;
        }
        const { id } = req.params;
        const user = req.authUser!;
        const owner = await getGradingResultOwner(id);
        if (!owner.schemaReady) {
          res.status(503).json({
            configured: true,
            schemaReady: false,
            setupSql: SUPABASE_SETUP_SQL,
          });
          return;
        }
        if (!owner.found) {
          res.status(404).json({ error: "Hasil koreksi tidak ditemukan." });
          return;
        }
        if (user.role !== "admin" && owner.graderId !== user.id) {
          res.status(403).json({
            error: "Anda hanya dapat mengubah hasil koreksi milik Anda sendiri.",
          });
          return;
        }

        const { identitas, summary, ambiguousNumbers, rows, csv } = req.body as {
          identitas?: StudentIdentity;
          summary?: {
            benar: number;
            salah: number;
            kosong: number;
            ambigu: number;
            totalSkor: number;
            maxSkor: number;
            nilaiSkala100: number;
          };
          ambiguousNumbers?: number[];
          rows?: GradedRow[];
          csv?: string;
        };

        if (!identitas || !summary || !Array.isArray(rows) || typeof csv !== "string") {
          res.status(400).json({ error: "Payload pembaruan hasil tidak lengkap." });
          return;
        }

        const result = await updateGradingResultInDb(id, {
          identitas,
          summary,
          ambiguousNumbers: Array.isArray(ambiguousNumbers) ? ambiguousNumbers : [],
          rows,
          csv,
        });

        res.json({
          configured: true,
          schemaReady: result.schemaReady,
          updated: result.updated,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Gagal memperbarui hasil koreksi.";
        res.status(500).json({ error: msg });
      }
    }
  );

  app.delete(
    "/api/results/:id",
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      try {
        if (!isSupabaseConfigured()) {
          res.json({ configured: false, schemaReady: true, deleted: false });
          return;
        }
        const { id } = req.params;
        const user = req.authUser!;
        const owner = await getGradingResultOwner(id);
        if (!owner.schemaReady) {
          res.status(503).json({
            configured: true,
            schemaReady: false,
            setupSql: SUPABASE_SETUP_SQL,
          });
          return;
        }
        if (!owner.found) {
          res.json({ configured: true, schemaReady: true, deleted: false });
          return;
        }
        if (user.role !== "admin" && owner.graderId !== user.id) {
          res.status(403).json({
            error: "Anda hanya dapat menghapus hasil koreksi milik Anda sendiri.",
          });
          return;
        }

        const result = await deleteGradingResultInDb(id);
        res.json({
          configured: true,
          schemaReady: result.schemaReady,
          deleted: result.deleted,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Gagal menghapus hasil koreksi.";
        res.status(500).json({ error: msg });
      }
    }
  );

  // Fast low-latency endpoint using gemini-3.1-flash-lite to parse messy text or image answer keys
  app.post("/api/parse-key", requireAuth, async (req, res) => {
    try {
      const {
        rawText,
        fileBase64,
        mimeType,
        questionCount,
        optionCount,
        schoolLevel,
        templateType: rawTemplateType,
        questionFormats: rawQuestionFormats,
      } = req.body as {
        rawText?: string;
        fileBase64?: string;
        mimeType?: string;
        questionCount?: unknown;
        optionCount?: unknown;
        schoolLevel?: unknown;
        templateType?: SheetTemplate;
        questionFormats?: unknown;
      };

      const level = normalizeSchoolLevel(schoolLevel);
      const resolvedTemplate: SheetTemplate =
        rawTemplateType || (level === "SD" ? "sd_sas" : "smp_3col");
      const totalQ = normalizeQuestionCount(questionCount, level, resolvedTemplate);
      const optCount = normalizeOptionCount(optionCount);
      const formats = normalizeQuestionFormats(
        rawQuestionFormats,
        resolvedTemplate,
        totalQ,
        level
      );
      const choiceListStr = optCount === 3 ? "A, B, atau C" : "A, B, C, atau D";

      if (!rawText && !fileBase64) {
        res.status(400).json({ error: "Sertakan teks atau gambar kunci jawaban." });
        return;
      }

      if (fileBase64) {
        if (!mimeType || !ALLOWED_MIME_TYPES.has(mimeType)) {
          res.status(400).json({ error: "Format file tidak didukung. Gunakan PNG, JPG, WEBP, atau PDF." });
          return;
        }
        if (fileBase64.length > 28 * 1024 * 1024) {
          res.status(413).json({ error: "Ukuran file terlalu besar (maksimal 20MB)." });
          return;
        }
      }

      const ai = getGeminiClient();
      const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];

      if (fileBase64 && mimeType) {
        parts.push({
          inlineData: {
            mimeType: mimeType === "image/jpg" ? "image/jpeg" : mimeType,
            data: fileBase64,
          },
        });
      }

      const formatGuide = describeFormatRanges(formats);
      parts.push({
        text: `Ekstrak daftar kunci jawaban jenjang ${level} untuk nomor 1 sampai ${totalQ}.
Struktur tipe soal: ${formatGuide}
Aturan tiap tipe:
- Benar/Salah: kembalikan "BENAR" atau "SALAH".
- PG Tunggal: kembalikan 1 huruf (${choiceListStr}).
- PG Kompleks: kembalikan semua huruf benar dipisah koma urut abjad (mis. "A,C").
- Menjodohkan / Isian Singkat / Uraian: salin teks kunci jawaban secara ringkas & jelas.
${rawText ? `Teks sumber:\n${rawText}\n` : ""}
Jika ada nomor yang tidak tersedia atau tidak terbaca, isi dengan string kosong "".
Kembalikan tepat ${totalQ} elemen berurutan dari nomor 1 hingga ${totalQ}.`,
      });

      const response = await ai.models.generateContent({
        model: "gemini-3.1-flash-lite",
        contents: { parts },
        config: {
          systemInstruction: `Anda adalah parser kunci jawaban cepat dan presisi untuk jenjang ${level}. Keluarkan hanya JSON array berisi objek { no, kunci } untuk nomor 1 sampai ${totalQ}.`,
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              kunciList: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    no: { type: Type.INTEGER },
                    kunci: {
                      type: Type.STRING,
                      description: `Nilai kunci sesuai tipe soal, atau string kosong jika tidak ada`,
                    },
                  },
                  required: ["no", "kunci"],
                },
              },
            },
            required: ["kunciList"],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? "{}").trim()) as {
        kunciList?: Array<{ no: number; kunci: string }>;
      };

      const keys = Array.from({ length: totalQ }, () => "");
      if (Array.isArray(parsed.kunciList)) {
        for (const item of parsed.kunciList) {
          if (item && typeof item.no === "number" && item.no >= 1 && item.no <= totalQ) {
            keys[item.no - 1] = normalizeKeyByFormat(
              item.kunci,
              formats[item.no - 1],
              optCount
            );
          }
        }
      }

      res.json({ keys, modelUsed: "gemini-3.1-flash-lite" });
    } catch (err) {
      const mapped = mapGeminiError(err);
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  });

  // Main anti-hallucination sheet grading endpoint supporting SD SAS multi-format & SMP templates
  app.post("/api/grade", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const startedAt = Date.now();
      const authUser = req.authUser!;
      const {
        fileName = "lembar-jawaban.jpg",
        fileBase64,
        mimeType,
        answerKey,
        scoreScale = "scale100",
        mode = "fast",
        schoolLevel: rawSchoolLevel = "SMP",
        questionCount: rawQuestionCount,
        optionCount: rawOptionCount = 4,
        templateType: rawTemplateType,
        questionFormats: rawQuestionFormats,
        targetClass = "",
        teacherNotes = "",
      } = req.body as {
        fileName?: string;
        fileBase64?: string;
        mimeType?: string;
        answerKey?: string[];
        scoreScale?: ScoreScale;
        mode?: "standard" | "deep" | "fast";
        schoolLevel?: SchoolLevel;
        questionCount?: number;
        optionCount?: OptionCount;
        templateType?: SheetTemplate;
        questionFormats?: unknown;
        targetClass?: string;
        teacherNotes?: string;
      };

      const schoolLevel = normalizeSchoolLevel(rawSchoolLevel);
      const templateType: SheetTemplate =
        rawTemplateType || (schoolLevel === "SD" ? "sd_sas" : "smp_3col");
      const optionCount = normalizeOptionCount(rawOptionCount);
      const questionCount = normalizeQuestionCount(
        rawQuestionCount,
        schoolLevel,
        templateType
      );
      const questionFormats = normalizeQuestionFormats(
        rawQuestionFormats,
        templateType,
        questionCount,
        schoolLevel
      );

      if (!fileBase64 || !mimeType) {
        res.status(400).json({ error: "Lampiran gambar atau PDF lembar jawaban wajib diunggah." });
        return;
      }

      if (!ALLOWED_MIME_TYPES.has(mimeType)) {
        res.status(400).json({ error: "Format file tidak didukung. Gunakan PNG, JPG, WEBP, atau PDF." });
        return;
      }

      if (fileBase64.length > 28 * 1024 * 1024) {
        res.status(413).json({ error: "Ukuran file melebihi batas 20MB." });
        return;
      }

      if (!Array.isArray(answerKey) || answerKey.length < questionCount) {
        res.status(400).json({
          error: `Kunci jawaban harus berjumlah tepat ${questionCount} nomor.`,
        });
        return;
      }

      const normalizedKeys = Array.from({ length: questionCount }, (_, idx) =>
        normalizeKeyByFormat(answerKey[idx], questionFormats[idx], optionCount)
      );
      const incompleteCount = normalizedKeys.filter((k) => k === "").length;
      if (incompleteCount > 0) {
        res.status(400).json({
          error: `Kunci jawaban belum lengkap (${questionCount - incompleteCount}/${questionCount} terisi). Lengkapi seluruh ${questionCount} nomor sesuai template terlebih dahulu.`,
        });
        return;
      }

      const ai = getGeminiClient();
      const validChoiceText = optionCount === 3 ? "A, B, C" : "A, B, C, D";
      const layoutInstruction = buildLayoutInstruction(
        schoolLevel,
        templateType,
        questionCount,
        optionCount,
        questionFormats
      );

      const writtenItemsGuide = questionFormats
        .map((fmt, idx) => {
          if (fmt === "menjodohkan" || fmt === "isian" || fmt === "uraian") {
            return `No.${idx + 1} (${fmt}): Kunci="${normalizedKeys[idx]}"`;
          }
          return null;
        })
        .filter(Boolean)
        .join("\n");

      const systemInstruction = `Anda adalah asisten koreksi lembar jawaban jenjang ${schoolLevel} (${questionCount} soal) yang cepat dan presisi.

${layoutInstruction}

ATURAN KETAT (ANTI-HALUSINASI):
1. Periksa satu per satu nomor 1 hingga ${questionCount} sesuai nomor tercetak.
2. Untuk soal Benar/Salah: jika jelas terbaca Benar/B -> "BENAR", Salah/S -> "SALAH"; jika samar -> "AMBIGU"; jika kosong -> "KOSONG".
3. Untuk PG Tunggal (${validChoiceText}): jika tepat 1 huruf ditandai jelas -> huruf tersebut; jika samar/ganda -> "AMBIGU"; jika kosong -> "KOSONG".
4. Untuk PG Kompleks (${validChoiceText}): semua pilihan yang disilang dengan jelas ditulis urut abjad dipisah koma (mis. "A,C"); jika meragukan -> "AMBIGU"; jika kosong -> "KOSONG".
5. Untuk Menjodohkan, Jawaban Singkat, dan Uraian: transkripsikan jawaban tulisan tangan siswa di jawabanTerbaca, lalu bandingkan maknanya dengan kunci tertulis pada penilaianTertulis ("BENAR" jika makna/inti jawaban sesuai kunci meski ada perbedaan kapitalisasi/ejaan ringan anak SD, "SALAH" jika tidak sesuai, "KOSONG" jika kosong, "AMBIGU" jika tulisan tangan benar-benar tidak terbaca).
6. Ekstrak identitas (nama, nomor, kelas, mataPelajaran) jika terbaca; jika kosong/samar tulis "[Perlu Cek]".`;

      const userPrompt = `Baca identitas dan seluruh jawaban nomor 1–${questionCount} dari lembar jenjang ${schoolLevel} terlampir sesuai tata letak dan tipe soalnya.${
        writtenItemsGuide
          ? `\n\nReferensi kunci khusus soal tertulis (Menjodohkan / Isian / Uraian) untuk menilai penilaianTertulis:\n${writtenItemsGuide}`
          : ""
      }${teacherNotes.trim() ? `\n\nCatatan guru korektor: ${teacherNotes.trim()}.` : ""}`;

      const selectedModel =
        mode === "deep"
          ? "gemini-4-carbon"
          : mode === "standard"
            ? "gemini-4-hydrogen"
            : "gemini-3.1-flash-lite";

      const config: {
        systemInstruction: string;
        responseMimeType: string;
        responseSchema: Record<string, unknown>;
        thinkingConfig?: { thinkingLevel: ThinkingLevel };
      } = {
        systemInstruction,
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            identitas: {
              type: Type.OBJECT,
              properties: {
                nama: { type: Type.STRING },
                nomor: { type: Type.STRING },
                kelas: { type: Type.STRING },
                mataPelajaran: { type: Type.STRING },
              },
              required: ["nama", "nomor", "kelas", "mataPelajaran"],
            },
            catatanUmum: { type: Type.STRING },
            jawaban: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  no: { type: Type.INTEGER },
                  jawabanTerbaca: {
                    type: Type.STRING,
                    description: `Isi huruf pilihan (${validChoiceText}), multi-huruf ("A,C"), "BENAR"/"SALAH", teks tulisan siswa, "KOSONG", atau "AMBIGU"`,
                  },
                  penilaianTertulis: {
                    type: Type.STRING,
                    description: `Khusus Menjodohkan/Isian/Uraian: BENAR, SALAH, KOSONG, atau AMBIGU. Untuk PG/BS boleh "-".`,
                  },
                  catatan: {
                    type: Type.STRING,
                    description: "'-' jika jelas, atau alasan singkat jika AMBIGU / ringkasan evaluasi uraian.",
                  },
                },
                required: ["no", "jawabanTerbaca", "catatan"],
              },
            },
          },
          required: ["identitas", "jawaban"],
        },
      };

      if (selectedModel === "gemini-4-carbon") {
        config.thinkingConfig = { thinkingLevel: ThinkingLevel.HIGH };
      } else if (selectedModel === "gemini-4-hydrogen") {
        config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
      }

      const response = await ai.models.generateContent({
        model: selectedModel,
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: mimeType === "image/jpg" ? "image/jpeg" : mimeType,
                data: fileBase64,
              },
            },
            { text: userPrompt },
          ],
        },
        config,
      });

      const rawJson = (response.text ?? "{}").trim();
      const parsed = JSON.parse(rawJson) as {
        identitas?: {
          nama?: string;
          nomor?: string;
          kelas?: string;
          mataPelajaran?: string;
        };
        catatanUmum?: string;
        jawaban?: GradedRowInput[];
      };

      const mapByNo = new Map<number, GradedRowInput>();
      if (Array.isArray(parsed.jawaban)) {
        for (const item of parsed.jawaban) {
          if (
            item &&
            typeof item.no === "number" &&
            item.no >= 1 &&
            item.no <= questionCount
          ) {
            mapByNo.set(item.no, item);
          }
        }
      }

      const initialRows: GradedRow[] = Array.from({ length: questionCount }, (_, idx) => {
        const no = idx + 1;
        const format = questionFormats[idx];
        const kunci = normalizedKeys[idx];
        const found = mapByNo.get(no);
        const jawabanTerbaca = found
          ? normalizeReadAnswerByFormat(found.jawabanTerbaca, format, optionCount)
          : "AMBIGU";
        const rawNote = found?.catatan?.trim() || "";
        const catatan = found
          ? rawNote || "-"
          : "Tidak dikembalikan oleh pembacaan awal — perlu cek manual.";

        let initialStatus: QuestionStatus = "AMBIGU";
        if (
          format === "menjodohkan" ||
          format === "isian" ||
          format === "uraian"
        ) {
          const upperJudgement = (found?.penilaianTertulis ?? "").trim().toUpperCase();
          if (upperJudgement === "BENAR") initialStatus = "BENAR";
          else if (upperJudgement === "SALAH") initialStatus = "SALAH";
        }

        return {
          no,
          format,
          jawabanTerbaca,
          kunci,
          status: initialStatus,
          skor: 0,
          catatan,
        };
      });

      const { normalizedRows: rows, summary, ambiguousNumbers } = computeScoreSummary(
        initialRows,
        scoreScale,
        questionCount,
        optionCount
      );

      const explicitClass = normalizeClassName(
        typeof targetClass === "string" ? targetClass : ""
      );
      const detectedClass = normalizeClassName(parsed.identitas?.kelas);
      const finalClass = explicitClass || detectedClass || "[Perlu Cek]";

      const identitas: StudentIdentity = {
        nama: parsed.identitas?.nama?.trim() || "[Perlu Cek]",
        nomor: parsed.identitas?.nomor?.trim() || "[Perlu Cek]",
        kelas: finalClass,
        mataPelajaran: parsed.identitas?.mataPelajaran?.trim() || "[Perlu Cek]",
      };

      const csv = buildCsvFromRows(rows);
      const catatanUmum = parsed.catatanUmum?.trim() || "";
      const durationMs = Date.now() - startedAt;

      let persistedId: string | undefined;
      let dbSchemaReady = true;
      if (isSupabaseConfigured()) {
        try {
          const saved = await saveGradingResult({
            fileName,
            identitas,
            schoolLevel,
            questionCount,
            optionCount,
            templateType,
            graderId: authUser.id,
            graderName: authUser.fullName,
            modelUsed: selectedModel,
            scoreScale,
            durationMs,
            catatanUmum,
            summary,
            ambiguousNumbers,
            rows,
            csv,
          });
          dbSchemaReady = saved.schemaReady;
          if (saved.id) persistedId = saved.id;
        } catch (dbErr) {
          console.error("Warning: failed to persist grading result to Supabase:", dbErr);
        }
      }

      res.json({
        id: persistedId,
        persisted: Boolean(persistedId),
        schemaReady: dbSchemaReady,
        setupSql: dbSchemaReady ? undefined : SUPABASE_SETUP_SQL,
        identitas,
        catatanUmum,
        modelUsed: selectedModel,
        schoolLevel,
        questionCount,
        optionCount,
        templateType,
        questionFormats,
        graderId: authUser.id,
        graderName: authUser.fullName,
        durationMs,
        scoreScale,
        summary,
        ambiguousNumbers,
        rows,
        csv,
      });
    } catch (err) {
      const mapped = mapGeminiError(err);
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  });

  // Low-latency single-question re-check using gemini-3.1-flash-lite
  app.post("/api/recheck-question", requireAuth, async (req, res) => {
    try {
      const {
        fileBase64,
        mimeType,
        questionNo,
        questionCount = 50,
        optionCount = 4,
        questionFormat = "pg",
      } = req.body as {
        fileBase64?: string;
        mimeType?: string;
        questionNo?: number;
        questionCount?: number;
        optionCount?: OptionCount;
        questionFormat?: QuestionFormat;
      };

      const totalQ =
        typeof questionCount === "number" && questionCount >= 10 && questionCount <= 50
          ? questionCount
          : 50;
      const optCount = normalizeOptionCount(optionCount);
      const validChoiceText = optCount === 3 ? "A, B, dan C" : "A, B, C, dan D";
      const fmt: QuestionFormat = VALID_QUESTION_FORMATS.has(questionFormat)
        ? questionFormat
        : "pg";

      if (!fileBase64 || !mimeType || !ALLOWED_MIME_TYPES.has(mimeType)) {
        res.status(400).json({ error: "Lampiran lembar jawaban tidak valid." });
        return;
      }
      if (typeof questionNo !== "number" || questionNo < 1 || questionNo > totalQ) {
        res.status(400).json({ error: `Nomor soal harus antara 1 sampai ${totalQ}.` });
        return;
      }

      const formatPrompt =
        fmt === "benar_salah"
          ? `Nomor ${questionNo} adalah soal Benar/Salah. Baca tulisan siswa dan kembalikan "BENAR", "SALAH", "KOSONG", atau "AMBIGU".`
          : fmt === "pg_kompleks"
            ? `Nomor ${questionNo} adalah PG Kompleks (boleh >1 huruf ${validChoiceText} yang disilang). Kembalikan semua huruf yang disilang dipisah koma (mis. "A,C"), "KOSONG", atau "AMBIGU".`
            : fmt === "menjodohkan" || fmt === "isian" || fmt === "uraian"
              ? `Nomor ${questionNo} adalah soal ${fmt}. Transkripsikan tulisan tangan siswa secara akurat, atau kembalikan "KOSONG" / "AMBIGU" jika tidak terbaca.`
              : `Nomor ${questionNo} adalah PG Tunggal (${validChoiceText}). Jika hanya satu huruf jelas ditandai (X/✓/lingkaran/arsiran), kembalikan huruf tersebut, jika ragu/ganda kembalikan "AMBIGU", jika kosong kembalikan "KOSONG".`;

      const ai = getGeminiClient();
      const response = await ai.models.generateContent({
        model: "gemini-3.1-flash-lite",
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: mimeType === "image/jpg" ? "image/jpeg" : mimeType,
                data: fileBase64,
              },
            },
            {
              text: `Fokus HANYA pada nomor soal ${questionNo} di lembar jawaban ini.\n${formatPrompt}`,
            },
          ],
        },
        config: {
          systemInstruction:
            "Anda memeriksa satu nomor soal secara cepat dan jujur. Jangan pernah menebak jika tanda atau tulisan meragukan.",
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              jawabanTerbaca: { type: Type.STRING },
              catatan: { type: Type.STRING },
            },
            required: ["jawabanTerbaca", "catatan"],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? "{}").trim()) as {
        jawabanTerbaca?: string;
        catatan?: string;
      };

      res.json({
        no: questionNo,
        jawabanTerbaca: normalizeReadAnswerByFormat(
          parsed.jawabanTerbaca,
          fmt,
          optCount
        ),
        catatan: parsed.catatan?.trim() || "Hasil pengecekan ulang.",
        modelUsed: "gemini-3.1-flash-lite",
      });
    } catch (err) {
      const mapped = mapGeminiError(err);
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  });

  return app;
}
