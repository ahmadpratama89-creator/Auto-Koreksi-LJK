import React, { useRef, useState } from "react";
import { Sparkles, Trash2, Upload, Check, AlertCircle } from "lucide-react";
import type { AnswerChoice } from "../types/grading";

interface AnswerKeyEditorProps {
  answerKey: string[];
  onChange: (nextKey: string[]) => void;
}

const CHOICES: AnswerChoice[] = ["A", "B", "C", "D"];

export const AnswerKeyEditor: React.FC<AnswerKeyEditorProps> = ({
  answerKey,
  onChange,
}) => {
  const [rawImportText, setRawImportText] = useState("");
  const [showQuickImport, setShowQuickImport] = useState(false);
  const [isParsing, setIsParsing] = useState(false);
  const [parseFeedback, setParseFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const keyFileInputRef = useRef<HTMLInputElement | null>(null);

  const filledCount = answerKey.filter((k) => CHOICES.includes(k as AnswerChoice)).length;

  const setSingleKey = (index: number, choice: AnswerChoice) => {
    const next = [...answerKey];
    next[index] = next[index] === choice ? "" : choice;
    onChange(next);
  };

  const handleQuickStringApply = () => {
    const letters = rawImportText
      .toUpperCase()
      .replace(/[^ABCD]/g, "")
      .split("")
      .slice(0, 50);

    if (letters.length === 50) {
      onChange(letters);
      setParseFeedback({
        type: "success",
        text: "50 kunci jawaban berhasil diterapkan langsung.",
      });
      setShowQuickImport(false);
      return;
    }
    void handleAiFastParse(rawImportText);
  };

  const handleAiFastParse = async (textToParse: string, file?: File) => {
    setIsParsing(true);
    setParseFeedback(null);
    try {
      let fileBase64: string | undefined;
      let mimeType: string | undefined;

      if (file) {
        mimeType = file.type;
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(new Error("Gagal membaca file kunci jawaban."));
          reader.readAsDataURL(file);
        });
        fileBase64 = dataUrl.split(",")[1];
      }

      const res = await fetch("/api/parse-key", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rawText: textToParse.trim() || undefined,
          fileBase64,
          mimeType,
        }),
      });

      const rawResponseText = await res.text();
      let data: { keys?: string[]; error?: string } = {};
      try {
        data = JSON.parse(rawResponseText) as { keys?: string[]; error?: string };
      } catch {
        throw new Error(
          res.ok
            ? "Respon server tidak valid."
            : `Server error (${res.status}). Pastikan API /api/parse-key aktif di Vercel.`
        );
      }
      if (!res.ok || !Array.isArray(data.keys)) {
        throw new Error(data.error || "Gagal mengekstrak kunci jawaban.");
      }

      const count = data.keys.filter((k) => k !== "").length;
      onChange(data.keys);
      setParseFeedback({
        type: "success",
        text: `Berhasil mengekstrak ${count} dari 50 kunci jawaban dengan pembacaan cepat.`,
      });
      if (count === 50) {
        setShowQuickImport(false);
      }
    } catch (err) {
      setParseFeedback({
        type: "error",
        text: err instanceof Error ? err.message : "Terjadi kesalahan saat memproses kunci.",
      });
    } finally {
      setIsParsing(false);
    }
  };

  const handleKeyFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void handleAiFastParse(rawImportText, file);
    }
    e.target.value = "";
  };

  const blocks = [0, 10, 20, 30, 40];

  return (
    <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Kunci Jawaban (Nomor 1–50)
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Status kelengkapan:{" "}
            <span
              className={`font-mono font-medium ${
                filledCount === 50 ? "text-emerald-700" : "text-amber-700"
              }`}
            >
              {filledCount}/50 terisi
            </span>
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowQuickImport((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
            {showQuickImport ? "Tutup Impor Cepat" : "Impor Teks / Foto Kunci"}
          </button>
          <button
            type="button"
            onClick={() => {
              onChange(Array.from({ length: 50 }, () => ""));
              setParseFeedback(null);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-red-700 hover:bg-red-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            Reset
          </button>
        </div>
      </div>

      {showQuickImport && (
        <div className="p-5 bg-slate-50 border-b border-slate-200 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="quick-key-textarea"
              className="text-xs font-medium text-slate-700"
            >
              Tempel teks kunci (contoh: &quot;1.A 2.C 3.B...&quot; atau deretan 50 huruf &quot;ABCD...&quot;) atau unggah foto/PDF kunci
            </label>
          </div>
          <textarea
            id="quick-key-textarea"
            rows={3}
            value={rawImportText}
            onChange={(e) => setRawImportText(e.target.value)}
            placeholder="1. A  2. C  3. D  4. B  5. A ..."
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <input
              ref={keyFileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,application/pdf"
              onChange={handleKeyFileChange}
              className="hidden"
            />
            <button
              type="button"
              disabled={isParsing}
              onClick={() => keyFileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              Ekstrak dari Foto/PDF Kunci
            </button>

            <button
              type="button"
              disabled={isParsing || rawImportText.trim().length === 0}
              onClick={handleQuickStringApply}
              className="px-4 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              {isParsing ? "Mengekstrak Cepat..." : "Terapkan ke 50 Kolom"}
            </button>
          </div>
        </div>
      )}

      {parseFeedback && (
        <div
          className={`px-5 py-2.5 text-xs flex items-center gap-2 border-b border-slate-200 ${
            parseFeedback.type === "success"
              ? "bg-emerald-50 text-emerald-800"
              : "bg-red-50 text-red-800"
          }`}
        >
          {parseFeedback.type === "success" ? (
            <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          )}
          <span>{parseFeedback.text}</span>
        </div>
      )}

      <div className="p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        {blocks.map((start) => (
          <div key={start} className="space-y-1.5">
            <div className="text-xs font-medium text-slate-500 pb-1 border-b border-slate-100 font-mono">
              No. {start + 1}–{start + 10}
            </div>
            {Array.from({ length: 10 }, (_, offset) => {
              const idx = start + offset;
              const no = idx + 1;
              const currentVal = answerKey[idx];
              return (
                <div
                  key={no}
                  className="flex items-center justify-between gap-1.5 py-0.5"
                >
                  <span className="w-6 text-right text-xs font-mono text-slate-500 shrink-0">
                    {no}.
                  </span>
                  <div className="grid grid-cols-4 gap-1 flex-1">
                    {CHOICES.map((choice) => {
                      const active = currentVal === choice;
                      return (
                        <button
                          key={choice}
                          type="button"
                          onClick={() => setSingleKey(idx, choice)}
                          aria-label={`Nomor ${no} pilihan ${choice}`}
                          aria-pressed={active}
                          className={`h-7 text-xs font-mono font-medium rounded transition-colors ${
                            active
                              ? "bg-blue-700 text-white"
                              : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                          }`}
                        >
                          {choice}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </section>
  );
};
