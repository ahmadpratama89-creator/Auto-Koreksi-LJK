import React, { useMemo, useRef, useState } from "react";
import {
  Sparkles,
  Trash2,
  Upload,
  Check,
  AlertCircle,
  SlidersHorizontal,
} from "lucide-react";
import {
  DEFAULT_SD_SAS_COUNTS,
  buildSdSasFormats,
  extractSdSasCounts,
  getChoicesForOptionCount,
  normalizePgKompleksValue,
  type AnswerChoice,
  type OptionCount,
  type QuestionFormat,
  type SchoolLevel,
  type SdSasSectionCounts,
  type SheetTemplate,
} from "../types/grading";

interface AnswerKeyEditorProps {
  answerKey: string[];
  schoolLevel: SchoolLevel;
  templateType: SheetTemplate;
  questionCount: number;
  optionCount: OptionCount;
  questionFormats?: QuestionFormat[];
  authToken: string;
  onChange: (nextKey: string[]) => void;
  onChangeSdSasStructure?: (
    nextFormats: QuestionFormat[],
    nextKeys: string[]
  ) => void;
}

const SECTION_META: Array<{
  key: keyof SdSasSectionCounts;
  roman: string;
  title: string;
  hint: string;
}> = [
  {
    key: "benar_salah",
    roman: "I.",
    title: "Benar / Salah",
    hint: "Pilih Benar atau Salah",
  },
  {
    key: "pg",
    roman: "II. A.",
    title: "Pilihan Ganda Tunggal",
    hint: "Pilih 1 huruf jawaban benar",
  },
  {
    key: "pg_kompleks",
    roman: "II. B.",
    title: "Pilihan Ganda Kompleks",
    hint: "Boleh pilih lebih dari 1 huruf (mis. A, C)",
  },
  {
    key: "menjodohkan",
    roman: "III.",
    title: "Menjodohkan",
    hint: "Isi pasangan huruf atau kata kunci (mis. e. ijabah)",
  },
  {
    key: "isian",
    roman: "IV.",
    title: "Jawaban Singkat",
    hint: "Isi kata atau angka kunci singkat",
  },
  {
    key: "uraian",
    roman: "V.",
    title: "Jawaban Uraian",
    hint: "Isi poin / kata kunci jawaban uraian",
  },
];

export const AnswerKeyEditor: React.FC<AnswerKeyEditorProps> = ({
  answerKey,
  schoolLevel,
  templateType,
  questionCount,
  optionCount,
  questionFormats,
  authToken,
  onChange,
  onChangeSdSasStructure,
}) => {
  const [rawImportText, setRawImportText] = useState("");
  const [showQuickImport, setShowQuickImport] = useState(false);
  const [showStructureEditor, setShowStructureEditor] = useState(false);
  const [isParsing, setIsParsing] = useState(false);
  const [parseFeedback, setParseFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const keyFileInputRef = useRef<HTMLInputElement | null>(null);

  const isSdSas = schoolLevel === "SD" && templateType === "sd_sas";
  const choices = getChoicesForOptionCount(optionCount);

  const activeFormats: QuestionFormat[] = useMemo(() => {
    if (isSdSas) {
      if (questionFormats && questionFormats.length === questionCount) {
        return questionFormats;
      }
      const defaults = buildSdSasFormats(DEFAULT_SD_SAS_COUNTS);
      return Array.from({ length: questionCount }, (_, idx) => defaults[idx] ?? "uraian");
    }
    return Array.from({ length: questionCount }, () => "pg");
  }, [isSdSas, questionFormats, questionCount]);

  const sasCounts = useMemo(() => extractSdSasCounts(activeFormats), [activeFormats]);

  const activeKeySlice = Array.from(
    { length: questionCount },
    (_, idx) => answerKey[idx] ?? ""
  );
  const filledCount = activeKeySlice.filter((k) => k.trim() !== "").length;

  const setSingleKey = (index: number, value: string) => {
    const next = Array.from(
      { length: questionCount },
      (_, idx) => answerKey[idx] ?? ""
    );
    next[index] = next[index] === value ? "" : value;
    onChange(next);
  };

  const toggleMultiChoiceKey = (index: number, choice: AnswerChoice) => {
    const next = Array.from(
      { length: questionCount },
      (_, idx) => answerKey[idx] ?? ""
    );
    const current = normalizePgKompleksValue(next[index], optionCount);
    const parts = current ? current.split(",") : [];
    const exists = parts.includes(choice);
    const updated = exists
      ? parts.filter((c) => c !== choice)
      : [...parts, choice].sort();
    next[index] = updated.join(",");
    onChange(next);
  };

  const setTextKey = (index: number, value: string) => {
    const next = Array.from(
      { length: questionCount },
      (_, idx) => answerKey[idx] ?? ""
    );
    next[index] = value;
    onChange(next);
  };

  const handleUpdateSectionCount = (
    sectionKey: keyof SdSasSectionCounts,
    nextVal: number
  ) => {
    if (!onChangeSdSasStructure) return;
    const clamped = Math.max(0, Math.min(40, Math.round(nextVal || 0)));
    const nextCounts: SdSasSectionCounts = { ...sasCounts, [sectionKey]: clamped };
    const nextFormats = buildSdSasFormats(nextCounts);
    if (nextFormats.length < 10 || nextFormats.length > 50) {
      setParseFeedback({
        type: "error",
        text: "Total seluruh soal template SD harus antara 10 hingga 50 nomor.",
      });
      return;
    }
    setParseFeedback(null);
    const nextKeys = Array.from({ length: nextFormats.length }, (_, idx) => {
      if (activeFormats[idx] === nextFormats[idx]) {
        return answerKey[idx] ?? "";
      }
      return "";
    });
    onChangeSdSasStructure(nextFormats, nextKeys);
  };

  const handleResetToDefaultSas = () => {
    if (!onChangeSdSasStructure) return;
    const nextFormats = buildSdSasFormats(DEFAULT_SD_SAS_COUNTS);
    const nextKeys = Array.from({ length: nextFormats.length }, (_, idx) =>
      activeFormats[idx] === nextFormats[idx] ? answerKey[idx] ?? "" : ""
    );
    setParseFeedback(null);
    onChangeSdSasStructure(nextFormats, nextKeys);
  };

  const handleQuickStringApply = () => {
    if (!isSdSas) {
      const allowedRegex = optionCount === 3 ? /[^ABC]/g : /[^ABCD]/g;
      const letters = rawImportText
        .toUpperCase()
        .replace(allowedRegex, "")
        .split("")
        .slice(0, questionCount);

      if (letters.length === questionCount) {
        onChange(letters);
        setParseFeedback({
          type: "success",
          text: `${questionCount} kunci jawaban ${schoolLevel} berhasil diterapkan langsung.`,
        });
        setShowQuickImport(false);
        return;
      }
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
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          rawText: textToParse.trim() || undefined,
          fileBase64,
          mimeType,
          schoolLevel,
          templateType,
          questionCount,
          optionCount,
          questionFormats: activeFormats,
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
            : `Server error (${res.status}). Pastikan API /api/parse-key aktif.`
        );
      }
      if (!res.ok || !Array.isArray(data.keys)) {
        throw new Error(data.error || "Gagal mengekstrak kunci jawaban.");
      }

      const normalized = Array.from(
        { length: questionCount },
        (_, idx) => data.keys?.[idx] ?? ""
      );
      const count = normalized.filter((k) => k.trim() !== "").length;
      onChange(normalized);
      setParseFeedback({
        type: "success",
        text: `Berhasil mengekstrak ${count} dari ${questionCount} kunci jawaban ${schoolLevel}.`,
      });
      if (count === questionCount) {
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

  // Group SD SAS questions sequentially by section
  const sasSections = useMemo(() => {
    if (!isSdSas) return [];
    const groups: Array<{
      meta: (typeof SECTION_META)[number];
      indices: number[];
    }> = [];
    let cursor = 0;
    for (const meta of SECTION_META) {
      const count = sasCounts[meta.key];
      if (count > 0) {
        const indices = Array.from({ length: count }, (_, i) => cursor + i);
        groups.push({ meta, indices });
        cursor += count;
      }
    }
    return groups;
  }, [isSdSas, sasCounts]);

  const blocks: number[] = [];
  for (let start = 0; start < questionCount; start += 10) {
    blocks.push(start);
  }

  return (
    <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            {isSdSas
              ? `Kunci Jawaban Template SD SAS (No. 1–${questionCount} · 5 Bagian)`
              : `Kunci Jawaban ${schoolLevel} (Nomor 1–${questionCount} · ${
                  optionCount === 3 ? "A–C" : "A–D"
                })`}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Status kelengkapan:{" "}
            <span
              className={`font-mono font-medium ${
                filledCount === questionCount ? "text-emerald-700" : "text-amber-700"
              }`}
            >
              {filledCount}/{questionCount} terisi
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isSdSas && onChangeSdSasStructure && (
            <button
              type="button"
              onClick={() => setShowStructureEditor((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
              {showStructureEditor ? "Tutup Struktur" : "Atur Jumlah per Bagian"}
            </button>
          )}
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
              onChange(Array.from({ length: questionCount }, () => ""));
              setParseFeedback(null);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-red-700 hover:bg-red-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            Reset
          </button>
        </div>
      </div>

      {isSdSas && showStructureEditor && onChangeSdSasStructure && (
        <div className="p-5 bg-slate-50 border-b border-slate-200 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-slate-800">
                Sesuaikan Jumlah Soal Tiap Bagian Lembar SD
              </div>
              <p className="text-[11px] text-slate-500">
                Default mengikuti format PKG SD (40 soal): 5 B/S, 10 PG, 5 PGK, 5 Menjodohkan, 10 Isian, 5 Uraian.
              </p>
            </div>
            <button
              type="button"
              onClick={handleResetToDefaultSas}
              className="px-2.5 py-1 text-xs font-medium text-blue-700 bg-white border border-blue-200 hover:bg-blue-50 rounded-md"
            >
              Reset Baku 40 Soal
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            {SECTION_META.map((meta) => (
              <div key={meta.key} className="bg-white border border-slate-200 rounded-lg p-2.5">
                <label
                  htmlFor={`sas-count-${meta.key}`}
                  className="block text-[11px] font-medium text-slate-600 mb-1 truncate"
                >
                  {meta.roman} {meta.title}
                </label>
                <input
                  id={`sas-count-${meta.key}`}
                  type="number"
                  min={0}
                  max={40}
                  value={sasCounts[meta.key]}
                  onChange={(e) =>
                    handleUpdateSectionCount(meta.key, Number(e.target.value))
                  }
                  className="w-full rounded border border-slate-200 px-2 py-1 text-xs font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            ))}
          </div>
        </div>
      )}

      {showQuickImport && (
        <div className="p-5 bg-slate-50 border-b border-slate-200 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="quick-key-textarea"
              className="text-xs font-medium text-slate-700"
            >
              {isSdSas
                ? `Tempel teks atau unggah foto/PDF kunci jawaban SD (B/S, PG, PGK, Menjodohkan, Isian, Uraian) untuk nomor 1–${questionCount}`
                : `Tempel teks kunci (contoh: "1.A 2.C 3.B..." atau deretan ${questionCount} huruf) atau unggah foto/PDF kunci`}
            </label>
          </div>
          <textarea
            id="quick-key-textarea"
            rows={3}
            value={rawImportText}
            onChange={(e) => setRawImportText(e.target.value)}
            placeholder={
              isSdSas
                ? "1. Benar  2. Salah ... 6. D ... 16. A,C ... 21. e. ijabah ... 26. Nabi Muhammad ..."
                : `1. A  2. C  3. ${optionCount === 3 ? "B" : "D"}  4. B  5. A ...`
            }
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
              {isParsing ? "Mengekstrak Cepat..." : `Terapkan ke ${questionCount} Nomor`}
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

      {isSdSas ? (
        <div className="divide-y divide-slate-200">
          {sasSections.map(({ meta, indices }) => {
            const firstNo = indices[0] + 1;
            const lastNo = indices[indices.length - 1] + 1;
            const sectionFilled = indices.filter(
              (idx) => (answerKey[idx] ?? "").trim() !== ""
            ).length;

            return (
              <div key={meta.key} className="p-5 space-y-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2 pb-2 border-b border-slate-100">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      {meta.roman} {meta.title}{" "}
                      <span className="font-mono text-xs font-normal text-slate-500">
                        (No. {firstNo}–{lastNo})
                      </span>
                    </h3>
                    <p className="text-[11px] text-slate-500">{meta.hint}</p>
                  </div>
                  <span
                    className={`text-xs font-mono ${
                      sectionFilled === indices.length
                        ? "text-emerald-700"
                        : "text-amber-700"
                    }`}
                  >
                    {sectionFilled}/{indices.length}
                  </span>
                </div>

                {meta.key === "benar_salah" && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                    {indices.map((idx) => {
                      const no = idx + 1;
                      const val = (answerKey[idx] ?? "").toUpperCase();
                      return (
                        <div
                          key={no}
                          className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5"
                        >
                          <span className="text-xs font-mono font-medium text-slate-600 w-6">
                            {no}.
                          </span>
                          <div className="grid grid-cols-2 gap-1 flex-1">
                            {(["BENAR", "SALAH"] as const).map((opt) => (
                              <button
                                key={opt}
                                type="button"
                                onClick={() => setSingleKey(idx, opt)}
                                className={`py-1 text-[11px] font-medium rounded transition-colors ${
                                  val === opt
                                    ? "bg-blue-700 text-white"
                                    : "bg-white text-slate-700 hover:bg-slate-200"
                                }`}
                              >
                                {opt === "BENAR" ? "Benar" : "Salah"}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {meta.key === "pg" && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                    {indices.map((idx) => {
                      const no = idx + 1;
                      const val = answerKey[idx] ?? "";
                      return (
                        <div
                          key={no}
                          className="flex items-center gap-1.5 py-0.5"
                        >
                          <span className="w-6 text-right text-xs font-mono text-slate-500 shrink-0">
                            {no}.
                          </span>
                          <div
                            className={`grid gap-1 flex-1 ${
                              optionCount === 3 ? "grid-cols-3" : "grid-cols-4"
                            }`}
                          >
                            {choices.map((choice) => {
                              const active = val === choice;
                              return (
                                <button
                                  key={choice}
                                  type="button"
                                  onClick={() => setSingleKey(idx, choice)}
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
                )}

                {meta.key === "pg_kompleks" && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                    {indices.map((idx) => {
                      const no = idx + 1;
                      const selectedParts = normalizePgKompleksValue(
                        answerKey[idx] ?? "",
                        optionCount
                      )
                        .split(",")
                        .filter(Boolean);
                      return (
                        <div
                          key={no}
                          className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 space-y-1"
                        >
                          <div className="flex items-center justify-between text-[11px] font-mono">
                            <span className="text-slate-600 font-medium">No. {no}</span>
                            <span className="text-blue-700 font-semibold">
                              {selectedParts.length > 0 ? selectedParts.join(",") : "-"}
                            </span>
                          </div>
                          <div
                            className={`grid gap-1 ${
                              optionCount === 3 ? "grid-cols-3" : "grid-cols-4"
                            }`}
                          >
                            {choices.map((choice) => {
                              const active = selectedParts.includes(choice);
                              return (
                                <button
                                  key={choice}
                                  type="button"
                                  onClick={() => toggleMultiChoiceKey(idx, choice)}
                                  className={`h-7 text-xs font-mono font-medium rounded transition-colors ${
                                    active
                                      ? "bg-blue-700 text-white"
                                      : "bg-white text-slate-700 hover:bg-slate-200 border border-slate-200"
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
                )}

                {(meta.key === "menjodohkan" ||
                  meta.key === "isian" ||
                  meta.key === "uraian") && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {indices.map((idx) => {
                      const no = idx + 1;
                      const val = answerKey[idx] ?? "";
                      return (
                        <div key={no} className="flex items-center gap-2">
                          <span className="w-7 text-right text-xs font-mono font-medium text-slate-500 shrink-0">
                            {no}.
                          </span>
                          <input
                            type="text"
                            value={val}
                            onChange={(e) => setTextKey(idx, e.target.value)}
                            placeholder={
                              meta.key === "menjodohkan"
                                ? "Mis. e. ijabah atau E"
                                : meta.key === "isian"
                                  ? "Kata kunci jawaban singkat..."
                                  : "Poin / kata kunci uraian..."
                            }
                            aria-label={`Kunci nomor ${no}`}
                            className="flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                          />
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          {blocks.map((start) => {
            const end = Math.min(start + 10, questionCount);
            const countInBlock = end - start;
            return (
              <div key={start} className="space-y-1.5">
                <div className="text-xs font-medium text-slate-500 pb-1 border-b border-slate-100 font-mono">
                  No. {start + 1}–{end}
                </div>
                {Array.from({ length: countInBlock }, (_, offset) => {
                  const idx = start + offset;
                  const no = idx + 1;
                  const currentVal = answerKey[idx] ?? "";
                  return (
                    <div
                      key={no}
                      className="flex items-center justify-between gap-1.5 py-0.5"
                    >
                      <span className="w-6 text-right text-xs font-mono text-slate-500 shrink-0">
                        {no}.
                      </span>
                      <div
                        className={`grid gap-1 flex-1 ${
                          optionCount === 3 ? "grid-cols-3" : "grid-cols-4"
                        }`}
                      >
                        {choices.map((choice) => {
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
            );
          })}
        </div>
      )}
    </section>
  );
};
