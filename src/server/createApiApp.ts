import express from "express";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";
import {
  SUPABASE_SETUP_SQL,
  deleteGradingResultInDb,
  getSavedAnswerKeyFromDb,
  isSupabaseConfigured,
  listGradingResults,
  saveAnswerKeyToDb,
  saveGradingResult,
  updateGradingResultInDb,
} from "./supabase.ts";
import {
  normalizeClassName,
  type GradeSummary,
  type GradedRow,
  type ReadAnswer,
  type ScoreScale,
  type SheetTemplate,
  type StudentIdentity,
} from "../types/grading.ts";

const VALID_CHOICES = new Set(["A", "B", "C", "D"]);
const VALID_READ_VALUES = new Set(["A", "B", "C", "D", "KOSONG", "AMBIGU"]);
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

function normalizeAnswerLetter(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const cleaned = raw.trim().toUpperCase();
  if (VALID_CHOICES.has(cleaned)) return cleaned;
  return "";
}

function normalizeReadAnswer(raw: unknown): ReadAnswer {
  if (typeof raw !== "string") return "AMBIGU";
  const cleaned = raw.trim().toUpperCase();
  if (VALID_READ_VALUES.has(cleaned)) {
    return cleaned as ReadAnswer;
  }
  return "AMBIGU";
}

function escapeCsvField(value: string | number): string {
  const str = String(value ?? "");
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

interface GradedRowInput {
  no: number;
  jawabanTerbaca: ReadAnswer;
  catatan: string;
}

function buildCsv(rows: GradedRow[]): string {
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

  app.get("/api/health", (_req, res) => {
    const gemini = getGeminiStatus();
    res.json({
      ok: true,
      geminiConfigured: gemini.configured,
      geminiIssue: gemini.issue,
      supabaseConfigured: isSupabaseConfigured(),
    });
  });

  // Supabase persistence: Answer Key
  app.get("/api/answer-key", async (_req, res) => {
    try {
      if (!isSupabaseConfigured()) {
        res.json({ configured: false, schemaReady: true, keys: null });
        return;
      }
      const result = await getSavedAnswerKeyFromDb();
      res.json({
        configured: true,
        schemaReady: result.schemaReady,
        setupSql: result.schemaReady ? undefined : SUPABASE_SETUP_SQL,
        keys: result.keys,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Gagal memuat kunci jawaban.";
      res.status(500).json({ error: msg });
    }
  });

  app.put("/api/answer-key", async (req, res) => {
    try {
      const { keys } = req.body as { keys?: unknown };
      if (!Array.isArray(keys) || keys.length !== 50) {
        res.status(400).json({ error: "Kunci jawaban harus tepat 50 elemen." });
        return;
      }
      const sanitized = keys.map(normalizeAnswerLetter);
      if (!isSupabaseConfigured()) {
        res.json({ configured: false, schemaReady: true, saved: false });
        return;
      }
      const result = await saveAnswerKeyToDb(sanitized);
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

  // Supabase persistence: Grading Results
  app.get("/api/results", async (_req, res) => {
    try {
      if (!isSupabaseConfigured()) {
        res.json({ configured: false, schemaReady: true, items: [] });
        return;
      }
      const result = await listGradingResults(100);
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

  app.patch("/api/results/:id", async (req, res) => {
    try {
      if (!isSupabaseConfigured()) {
        res.json({ configured: false, schemaReady: true, updated: false });
        return;
      }
      const { id } = req.params;
      const { identitas, summary, ambiguousNumbers, rows, csv } = req.body as {
        identitas?: StudentIdentity;
        summary?: GradeSummary;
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
  });

  app.delete("/api/results/:id", async (req, res) => {
    try {
      if (!isSupabaseConfigured()) {
        res.json({ configured: false, schemaReady: true, deleted: false });
        return;
      }
      const result = await deleteGradingResultInDb(req.params.id);
      res.json({
        configured: true,
        schemaReady: result.schemaReady,
        deleted: result.deleted,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Gagal menghapus hasil koreksi.";
      res.status(500).json({ error: msg });
    }
  });

  // Fast low-latency endpoint using gemini-3.1-flash-lite to parse messy text or image answer keys into 50 items
  app.post("/api/parse-key", async (req, res) => {
    try {
      const { rawText, fileBase64, mimeType } = req.body as {
        rawText?: string;
        fileBase64?: string;
        mimeType?: string;
      };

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

      parts.push({
        text: `Ekstrak daftar kunci jawaban pilihan ganda untuk nomor 1 sampai 50 (pilihan A, B, C, atau D).
${rawText ? `Teks sumber:\n${rawText}\n` : ""}
Jika ada nomor yang tidak tersedia atau tidak terbaca, isi dengan string kosong "".
Kembalikan tepat 50 elemen berurutan dari nomor 1 hingga 50.`,
      });

      const response = await ai.models.generateContent({
        model: "gemini-3.1-flash-lite",
        contents: { parts },
        config: {
          systemInstruction:
            "Anda adalah parser kunci jawaban cepat dan presisi. Keluarkan hanya JSON array berisi objek { no, kunci } untuk nomor 1 sampai 50.",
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
                    kunci: { type: Type.STRING, description: "A, B, C, D, atau string kosong jika tidak ada" },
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

      const keys = Array.from({ length: 50 }, () => "");
      if (Array.isArray(parsed.kunciList)) {
        for (const item of parsed.kunciList) {
          if (item && typeof item.no === "number" && item.no >= 1 && item.no <= 50) {
            keys[item.no - 1] = normalizeAnswerLetter(item.kunci);
          }
        }
      }

      res.json({ keys, modelUsed: "gemini-3.1-flash-lite" });
    } catch (err) {
      const mapped = mapGeminiError(err);
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  });

  // Main 50-question anti-hallucination sheet grading endpoint
  app.post("/api/grade", async (req, res) => {
    try {
      const startedAt = Date.now();
      const {
        fileName = "lembar-jawaban.jpg",
        fileBase64,
        mimeType,
        answerKey,
        scoreScale = "scale100",
        mode = "fast",
        templateType = "smp_3col",
        targetClass = "",
        teacherNotes = "",
      } = req.body as {
        fileName?: string;
        fileBase64?: string;
        mimeType?: string;
        answerKey?: string[];
        scoreScale?: ScoreScale;
        mode?: "standard" | "deep" | "fast";
        templateType?: SheetTemplate;
        targetClass?: string;
        teacherNotes?: string;
      };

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

      if (!Array.isArray(answerKey) || answerKey.length !== 50) {
        res.status(400).json({ error: "Kunci jawaban harus berjumlah tepat 50 nomor." });
        return;
      }

      const normalizedKeys = answerKey.map(normalizeAnswerLetter);
      const incompleteCount = normalizedKeys.filter((k) => k === "").length;
      if (incompleteCount > 0) {
        res.status(400).json({
          error: `Kunci jawaban belum lengkap (${50 - incompleteCount}/50 terisi). Lengkapi seluruh 50 nomor terlebih dahulu.`,
        });
        return;
      }

      const ai = getGeminiClient();

      const layoutInstruction =
        templateType === "smp_3col"
          ? `TATA LETAK TEMPLATE BAKU LEMBAR JAWABAN (3 KOLOM VERTIKAL):
- Bagian atas berisi kotak identitas: Kiri = Nama & Nomor; Kanan = Mata Pelajaran & Kelas.
- Bagian Pilihan Ganda tersusun dalam tepat 3 kolom vertikal (baca per kolom dari atas ke bawah):
  * Kolom 1 (kiri): Nomor 1 sampai 17
  * Kolom 2 (tengah): Nomor 18 sampai 34
  * Kolom 3 (kanan): Nomor 35 sampai 50
- Setiap nomor menampilkan huruf A, B, C, D tanpa lingkaran/kotak; siswa menandai jawaban dengan tanda silang (X), centang (✓), atau coretan langsung pada huruf pilihan.`
          : `TATA LETAK FLEKSIBEL:
- Lembar dapat terbagi dalam beberapa kolom/blok nomor soal (misalnya 1–25 & 26–50 atau 5 blok @ 10 soal). Telusuri nomor soal yang tercetak dari 1 sampai 50 secara berurutan.
- Siswa menandai pilihan menggunakan tanda silang (X), centang (✓), lingkaran, arsiran, atau coretan pada huruf A, B, C, atau D.`;

      const systemInstruction = `Anda adalah asisten koreksi lembar jawaban pilihan ganda (50 soal, pilihan A, B, C, D) yang cepat dan presisi.

${layoutInstruction}

ATURAN KETAT (ANTI-HALUSINASI):
1. Periksa satu per satu nomor 1 hingga 50 sesuai nomor tercetak.
2. Jika tepat satu huruf (A/B/C/D) ditandai jelas, isi jawabanTerbaca dengan huruf tersebut dan isi catatan dengan "-".
3. Jika tanda sangat samar/pudar, berada di antara dua huruf/kolom, atau lebih dari satu pilihan ditandai tanpa kejelasan final, JANGAN MENEBAK—isi jawabanTerbaca dengan "AMBIGU" dan beri alasan singkat pada catatan.
4. Jika tidak ada tanda sama sekali, isi jawabanTerbaca dengan "KOSONG" dan catatan "-".
5. Ekstrak identitas (nama, nomor, kelas, mataPelajaran) jika terbaca; jika kosong/samar tulis "[Perlu Cek]".`;

      const userPrompt = `Baca identitas dan seluruh jawaban nomor 1–50 dari lembar terlampir sesuai tata letak kolomnya.${
        teacherNotes.trim() ? ` Catatan guru: ${teacherNotes.trim()}.` : ""
      }`;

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
                    description: "A, B, C, D, KOSONG, atau AMBIGU",
                  },
                  catatan: {
                    type: Type.STRING,
                    description: "'-' jika jelas, atau alasan singkat jika AMBIGU/koreksi.",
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
          if (item && typeof item.no === "number" && item.no >= 1 && item.no <= 50) {
            mapByNo.set(item.no, item);
          }
        }
      }

      const pointPerCorrect = scoreScale === "scale100" ? 2 : 1;
      const rows: GradedRow[] = Array.from({ length: 50 }, (_, idx) => {
        const no = idx + 1;
        const kunci = normalizedKeys[idx];
        const found = mapByNo.get(no);
        const jawabanTerbaca = found ? normalizeReadAnswer(found.jawabanTerbaca) : "AMBIGU";
        const rawNote = found?.catatan?.trim() || "";
        const catatan = found
          ? rawNote || "-"
          : "Tidak dikembalikan oleh pembacaan awal — perlu cek manual.";

        let status: "BENAR" | "SALAH" | "KOSONG" | "AMBIGU";
        if (jawabanTerbaca === "KOSONG") {
          status = "KOSONG";
        } else if (jawabanTerbaca === "AMBIGU") {
          status = "AMBIGU";
        } else if (jawabanTerbaca === kunci) {
          status = "BENAR";
        } else {
          status = "SALAH";
        }

        const skor = status === "BENAR" ? pointPerCorrect : 0;
        return {
          no,
          jawabanTerbaca,
          kunci,
          status,
          skor,
          catatan,
        };
      });

      const totalBenar = rows.filter((r) => r.status === "BENAR").length;
      const totalSalah = rows.filter((r) => r.status === "SALAH").length;
      const totalKosong = rows.filter((r) => r.status === "KOSONG").length;
      const totalAmbigu = rows.filter((r) => r.status === "AMBIGU").length;
      const totalSkor = rows.reduce((acc, r) => acc + r.skor, 0);
      const maxSkor = 50 * pointPerCorrect;
      const ambiguousNumbers = rows.filter((r) => r.status === "AMBIGU").map((r) => r.no);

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

      const summary: GradeSummary = {
        benar: totalBenar,
        salah: totalSalah,
        kosong: totalKosong,
        ambigu: totalAmbigu,
        totalSkor,
        maxSkor,
        nilaiSkala100: totalBenar * 2,
      };

      const csv = buildCsv(rows);
      const catatanUmum = parsed.catatanUmum?.trim() || "";
      const durationMs = Date.now() - startedAt;

      let persistedId: string | undefined;
      let dbSchemaReady = true;
      if (isSupabaseConfigured()) {
        try {
          const saved = await saveGradingResult({
            fileName,
            identitas,
            templateType,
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
        templateType,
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
  app.post("/api/recheck-question", async (req, res) => {
    try {
      const { fileBase64, mimeType, questionNo } = req.body as {
        fileBase64?: string;
        mimeType?: string;
        questionNo?: number;
      };

      if (!fileBase64 || !mimeType || !ALLOWED_MIME_TYPES.has(mimeType)) {
        res.status(400).json({ error: "Lampiran lembar jawaban tidak valid." });
        return;
      }
      if (typeof questionNo !== "number" || questionNo < 1 || questionNo > 50) {
        res.status(400).json({ error: "Nomor soal harus antara 1 sampai 50." });
        return;
      }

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
              text: `Fokus HANYA pada nomor soal ${questionNo} di lembar jawaban ini. Periksa kolom/blok tempat nomor ${questionNo} berada.
Jelaskan tanda apa saja yang terlihat pada huruf A, B, C, dan D untuk nomor ${questionNo}.
Jika hanya ada satu pilihan yang jelas ditandai (X/✓/lingkaran/arsiran), kembalikan huruf tersebut. Jika meragukan, ganda, atau pudar, kembalikan "AMBIGU" beserta penjelasan singkat. Jika kosong, kembalikan "KOSONG".`,
            },
          ],
        },
        config: {
          systemInstruction:
            "Anda memeriksa satu nomor soal secara cepat dan jujur. Jangan pernah menebak jika tanda meragukan.",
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
        jawabanTerbaca: normalizeReadAnswer(parsed.jawabanTerbaca),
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
