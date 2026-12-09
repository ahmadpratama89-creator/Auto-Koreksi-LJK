import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  MinusCircle,
  Printer,
  RefreshCw,
  Search,
  XCircle,
} from "lucide-react";
import {
  getChoicesForOptionCount,
  getFormatShortLabel,
  normalizePgKompleksValue,
  type GradeResult,
  type QuestionStatus,
  type ReadAnswer,
  type StudentIdentity,
} from "../types/grading";

interface GradingReportProps {
  result: GradeResult;
  hasAttachedFile: boolean;
  focusQuestionNo?: number | null;
  onUpdateRow: (
    no: number,
    nextRead: ReadAnswer,
    note?: string,
    overrideStatus?: QuestionStatus
  ) => void;
  onUpdateIdentity: (nextIdentity: StudentIdentity) => void;
  onRecheckQuestion: (no: number) => Promise<void>;
  recheckingNo: number | null;
}

type StatusFilter = "ALL" | QuestionStatus;

export const GradingReport: React.FC<GradingReportProps> = ({
  result,
  hasAttachedFile,
  focusQuestionNo,
  onUpdateRow,
  onUpdateIdentity,
  onRecheckQuestion,
  recheckingNo,
}) => {
  const [filter, setFilter] = useState<StatusFilter>("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [copiedCsv, setCopiedCsv] = useState(false);

  const totalQuestions = result.questionCount || result.rows.length || 50;
  const optionCount = result.optionCount === 3 ? 3 : 4;
  const choices = getChoicesForOptionCount(optionCount);
  const hasMixedFormats = result.rows.some(
    (r) => r.format && r.format !== "pg"
  );

  useEffect(() => {
    if (
      typeof focusQuestionNo === "number" &&
      focusQuestionNo >= 1 &&
      focusQuestionNo <= totalQuestions
    ) {
      setFilter("ALL");
      setSearchQuery("");
      const timer = setTimeout(() => {
        const el = document.getElementById(`row-soal-${focusQuestionNo}`);
        el?.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 80);
      return () => clearTimeout(timer);
    }
  }, [focusQuestionNo, result.id, totalQuestions]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return result.rows.filter((row) => {
      if (filter !== "ALL" && row.status !== filter) return false;
      if (!q) return true;
      return (
        String(row.no) === q ||
        row.catatan.toLowerCase().includes(q) ||
        row.jawabanTerbaca.toLowerCase().includes(q) ||
        row.kunci.toLowerCase().includes(q)
      );
    });
  }, [result.rows, filter, searchQuery]);

  const handleCopyCsv = async () => {
    try {
      await navigator.clipboard.writeText(result.csv);
      setCopiedCsv(true);
      setTimeout(() => setCopiedCsv(false), 2000);
    } catch {
      // Fallback ignored if clipboard blocked
    }
  };

  const handleDownloadCsv = () => {
    const bom = "\uFEFF";
    const blob = new Blob([bom + result.csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const safeName = (result.identitas.nama || "hasil-koreksi")
      .replace(/\[Perlu Cek\]/g, "siswa")
      .replace(/[^a-zA-Z0-9_-]+/g, "_")
      .toLowerCase();
    a.href = url;
    a.download = `koreksi-ljk-${safeName}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const jumpToQuestion = (no: number) => {
    setFilter("ALL");
    setSearchQuery("");
    setTimeout(() => {
      const el = document.getElementById(`row-soal-${no}`);
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 40);
  };

  const renderStatusLabel = (status: QuestionStatus) => {
    switch (status) {
      case "BENAR":
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            BENAR
          </span>
        );
      case "SALAH":
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700">
            <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            SALAH
          </span>
        );
      case "KOSONG":
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
            <MinusCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            KOSONG
          </span>
        );
      case "AMBIGU":
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            AMBIGU
          </span>
        );
    }
  };

  return (
    <div className="space-y-6 print-full">
      {/* 1. Identitas Lembar */}
      <section className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-100">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              1. Identitas Lembar
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Jenjang <span className="font-mono font-medium text-slate-700">{result.schoolLevel || "SMP"}</span>
              {" · "}
              <span className="font-mono text-slate-700">
                {result.templateType === "sd_sas"
                  ? `${totalQuestions} Soal SAS SD`
                  : `${totalQuestions} Soal (${optionCount === 3 ? "A–C" : "A–D"})`}
              </span>
              {result.graderName && (
                <>
                  {" · Korektor: "}
                  <span className="font-medium text-slate-700">{result.graderName}</span>
                </>
              )}
              {" · File: "}
              {result.fileName}
              {typeof result.durationMs === "number" && (
                <>
                  {" · "}
                  <span className="font-mono text-slate-700">
                    {(result.durationMs / 1000).toFixed(1)} dtk
                  </span>
                </>
              )}
            </p>
          </div>
          <div className="flex items-center gap-2 no-print">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Printer className="w-3.5 h-3.5" aria-hidden="true" />
              Cetak Laporan
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-4">
          <div>
            <label
              htmlFor="id-nama"
              className="block text-xs font-medium text-slate-500 mb-1"
            >
              Nama Siswa
            </label>
            <input
              id="id-nama"
              type="text"
              value={result.identitas.nama}
              onChange={(e) =>
                onUpdateIdentity({ ...result.identitas, nama: e.target.value })
              }
              className={`w-full px-3 py-2 text-sm rounded-lg border focus:outline-none focus:ring-2 focus:ring-blue-600 ${
                result.identitas.nama === "[Perlu Cek]"
                  ? "border-amber-300 bg-amber-50/40 text-amber-900 font-medium"
                  : "border-slate-200 bg-white text-slate-900"
              }`}
            />
          </div>
          <div>
            <label
              htmlFor="id-nomor"
              className="block text-xs font-medium text-slate-500 mb-1"
            >
              Nomor Peserta / Absen
            </label>
            <input
              id="id-nomor"
              type="text"
              value={result.identitas.nomor}
              onChange={(e) =>
                onUpdateIdentity({ ...result.identitas, nomor: e.target.value })
              }
              className={`w-full px-3 py-2 text-sm font-mono rounded-lg border focus:outline-none focus:ring-2 focus:ring-blue-600 ${
                result.identitas.nomor === "[Perlu Cek]"
                  ? "border-amber-300 bg-amber-50/40 text-amber-900 font-medium"
                  : "border-slate-200 bg-white text-slate-900"
              }`}
            />
          </div>
          <div>
            <label
              htmlFor="id-mapel"
              className="block text-xs font-medium text-slate-500 mb-1"
            >
              Mata Pelajaran
            </label>
            <input
              id="id-mapel"
              type="text"
              value={result.identitas.mataPelajaran}
              onChange={(e) =>
                onUpdateIdentity({
                  ...result.identitas,
                  mataPelajaran: e.target.value,
                })
              }
              className={`w-full px-3 py-2 text-sm rounded-lg border focus:outline-none focus:ring-2 focus:ring-blue-600 ${
                result.identitas.mataPelajaran === "[Perlu Cek]"
                  ? "border-amber-300 bg-amber-50/40 text-amber-900 font-medium"
                  : "border-slate-200 bg-white text-slate-900"
              }`}
            />
          </div>
          <div>
            <label
              htmlFor="id-kelas"
              className="block text-xs font-medium text-slate-500 mb-1"
            >
              Kelas
            </label>
            <input
              id="id-kelas"
              type="text"
              value={result.identitas.kelas}
              onChange={(e) =>
                onUpdateIdentity({ ...result.identitas, kelas: e.target.value })
              }
              className={`w-full px-3 py-2 text-sm rounded-lg border focus:outline-none focus:ring-2 focus:ring-blue-600 ${
                result.identitas.kelas === "[Perlu Cek]"
                  ? "border-amber-300 bg-amber-50/40 text-amber-900 font-medium"
                  : "border-slate-200 bg-white text-slate-900"
              }`}
            />
          </div>
        </div>
      </section>

      {/* 2. Ringkasan Nilai */}
      <section className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2 pb-4 border-b border-slate-100">
          <h2 className="text-base font-semibold text-slate-900">
            2. Ringkasan Nilai
          </h2>
          <p className="text-xs text-slate-500">
            Skala aktif:{" "}
            {result.scoreScale === "scale100"
              ? "0–100"
              : `0–${totalQuestions} (1 poin/soal)`}{" "}
            · Nilai Skala 100:{" "}
            <span className="font-mono font-semibold text-slate-800">
              {result.summary.nilaiSkala100}
            </span>
          </p>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 pt-4">
          <div className="py-2 sm:pr-4">
            <div className="text-xs text-slate-500">Total Skor</div>
            <div className="text-2xl font-bold font-mono text-blue-700 mt-1">
              {result.summary.totalSkor}
              <span className="text-sm font-normal text-slate-400">
                /{result.summary.maxSkor}
              </span>
            </div>
          </div>
          <div className="py-2 sm:px-4">
            <div className="text-xs text-slate-500">Total Benar</div>
            <div className="text-2xl font-bold font-mono text-emerald-700 mt-1">
              {result.summary.benar}
            </div>
          </div>
          <div className="py-2 sm:px-4">
            <div className="text-xs text-slate-500">Total Salah</div>
            <div className="text-2xl font-bold font-mono text-red-700 mt-1">
              {result.summary.salah}
            </div>
          </div>
          <div className="py-2 sm:px-4">
            <div className="text-xs text-slate-500">Total Kosong</div>
            <div className="text-2xl font-bold font-mono text-slate-700 mt-1">
              {result.summary.kosong}
            </div>
          </div>
          <div className="py-2 sm:pl-4">
            <div className="text-xs text-slate-500">Total Ambigu</div>
            <div className="text-2xl font-bold font-mono text-amber-700 mt-1">
              {result.summary.ambigu}
            </div>
          </div>
        </div>

        {result.catatanUmum && (
          <p className="mt-4 pt-3 border-t border-slate-100 text-xs text-slate-600 leading-relaxed">
            <span className="font-medium text-slate-800">Observasi Lembar:</span>{" "}
            {result.catatanUmum}
          </p>
        )}
      </section>

      {/* 3. Daftar Nomor Ambigu / Perlu Cek Manual */}
      <section className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
          <h2 className="text-base font-semibold text-slate-900">
            3. Daftar Nomor Ambigu / Perlu Cek Manual
          </h2>
          <span className="text-xs font-mono text-slate-600">
            {result.ambiguousNumbers.length} nomor meragukan
          </span>
        </div>

        {result.ambiguousNumbers.length === 0 ? (
          <p className="text-sm text-emerald-700 pt-3 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            Seluruh tanda jawaban terlihat jelas atau kosong tanpa ada nomor ambigu yang tersisa.
          </p>
        ) : (
          <div className="pt-3 space-y-3">
            <p className="text-xs text-slate-600">
              Sesuai aturan anti-halusinasi, nomor berikut diberi status AMBIGU (skor 0) karena tanda samar, ganda, atau tulisan meragukan. Klik nomor untuk meninjau dan menetapkan jawaban final di tabel.
            </p>
            <div className="flex flex-wrap gap-2">
              {result.ambiguousNumbers.map((no) => {
                const row = result.rows[no - 1];
                return (
                  <button
                    key={no}
                    type="button"
                    onClick={() => jumpToQuestion(no)}
                    title={row?.catatan || `Ke nomor ${no}`}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono font-medium text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                    No. {no}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* 4. Tabel Detail */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              4. Tabel Detail Nomor 1–{totalQuestions}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Klik pilihan atau tombol Benar/Salah pada kolom Verifikasi Guru untuk menetapkan hasil final.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 no-print">
            <div className="relative">
              <Search
                className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari no. atau catatan..."
                aria-label="Cari nomor atau catatan"
                className="pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600 w-44"
              />
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  { id: "ALL", label: `Semua (${result.rows.length})` },
                  { id: "AMBIGU", label: `Ambigu (${result.summary.ambigu})` },
                  { id: "SALAH", label: `Salah (${result.summary.salah})` },
                  { id: "KOSONG", label: `Kosong (${result.summary.kosong})` },
                  { id: "BENAR", label: `Benar (${result.summary.benar})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    filter === tab.id
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                <th className="py-2.5 px-4 w-16">No.</th>
                {hasMixedFormats && <th className="py-2.5 px-2 w-16">Tipe</th>}
                <th className="py-2.5 px-3 min-w-[120px]">Jawaban Terbaca</th>
                <th className="py-2.5 px-3 min-w-[100px]">Kunci</th>
                <th className="py-2.5 px-3 w-28">Status</th>
                <th className="py-2.5 px-3 w-16 text-right">Skor</th>
                <th className="py-2.5 px-4">Catatan</th>
                <th className="py-2.5 px-4 w-56 no-print">Verifikasi Guru</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filteredRows.length === 0 ? (
                <tr>
                  <td
                    colSpan={hasMixedFormats ? 8 : 7}
                    className="py-8 text-center text-sm text-slate-500"
                  >
                    Tidak ada nomor soal yang cocok dengan filter saat ini.
                  </td>
                </tr>
              ) : (
                filteredRows.map((row) => {
                  const isAmbigu = row.status === "AMBIGU";
                  const fmt = row.format ?? "pg";
                  const selectedMulti =
                    fmt === "pg_kompleks"
                      ? normalizePgKompleksValue(row.jawabanTerbaca, optionCount)
                          .split(",")
                          .filter(Boolean)
                      : [];

                  return (
                    <tr
                      key={row.no}
                      id={`row-soal-${row.no}`}
                      className={`transition-colors ${
                        isAmbigu
                          ? "bg-amber-50/40 hover:bg-amber-50/70"
                          : "hover:bg-slate-50/80"
                      }`}
                    >
                      <td className="py-2.5 px-4 font-mono text-xs font-medium text-slate-700">
                        {row.no}
                      </td>
                      {hasMixedFormats && (
                        <td className="py-2.5 px-2 text-[11px] font-mono text-slate-500 whitespace-nowrap">
                          {getFormatShortLabel(fmt)}
                        </td>
                      )}
                      <td className="py-2.5 px-3 font-mono text-xs font-semibold text-slate-900 max-w-[200px] break-words">
                        {row.jawabanTerbaca}
                        {row.manualVerified && (
                          <span className="ml-1.5 font-sans font-normal text-slate-500">
                            (Manual)
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-xs font-semibold text-slate-700 max-w-[180px] break-words">
                        {row.kunci}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        {renderStatusLabel(row.status)}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-xs text-slate-800 text-right">
                        {row.skor}
                      </td>
                      <td className="py-2.5 px-4 text-xs text-slate-600 leading-relaxed max-w-xs">
                        {row.catatan}
                      </td>
                      <td className="py-2.5 px-4 no-print">
                        <div className="flex flex-wrap items-center gap-1">
                          {fmt === "benar_salah" && (
                            <>
                              {(["BENAR", "SALAH"] as const).map((opt) => (
                                <button
                                  key={opt}
                                  type="button"
                                  onClick={() =>
                                    onUpdateRow(
                                      row.no,
                                      opt,
                                      `Diverifikasi manual guru: ${opt}`
                                    )
                                  }
                                  className={`px-2 h-6 text-[11px] font-medium rounded transition-colors ${
                                    row.jawabanTerbaca.toUpperCase() === opt
                                      ? "bg-blue-700 text-white"
                                      : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                                  }`}
                                >
                                  {opt === "BENAR" ? "B" : "S"}
                                </button>
                              ))}
                            </>
                          )}

                          {fmt === "pg" && (
                            <>
                              {choices.map((opt) => (
                                <button
                                  key={opt}
                                  type="button"
                                  onClick={() =>
                                    onUpdateRow(
                                      row.no,
                                      opt,
                                      `Diverifikasi manual guru: ${opt}`
                                    )
                                  }
                                  aria-label={`Set nomor ${row.no} ke ${opt}`}
                                  className={`w-6 h-6 text-[11px] font-mono font-medium rounded transition-colors ${
                                    row.jawabanTerbaca === opt
                                      ? "bg-blue-700 text-white"
                                      : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                                  }`}
                                >
                                  {opt}
                                </button>
                              ))}
                            </>
                          )}

                          {fmt === "pg_kompleks" && (
                            <>
                              {choices.map((opt) => {
                                const active = selectedMulti.includes(opt);
                                return (
                                  <button
                                    key={opt}
                                    type="button"
                                    onClick={() => {
                                      const nextParts = active
                                        ? selectedMulti.filter((c) => c !== opt)
                                        : [...selectedMulti, opt].sort();
                                      const nextVal =
                                        nextParts.length > 0
                                          ? nextParts.join(",")
                                          : "KOSONG";
                                      onUpdateRow(
                                        row.no,
                                        nextVal,
                                        `Diverifikasi manual guru: ${nextVal}`
                                      );
                                    }}
                                    aria-label={`Toggle nomor ${row.no} pilihan ${opt}`}
                                    className={`w-6 h-6 text-[11px] font-mono font-medium rounded transition-colors ${
                                      active
                                        ? "bg-blue-700 text-white"
                                        : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                                    }`}
                                  >
                                    {opt}
                                  </button>
                                );
                              })}
                            </>
                          )}

                          {(fmt === "menjodohkan" ||
                            fmt === "isian" ||
                            fmt === "uraian") && (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  onUpdateRow(
                                    row.no,
                                    row.jawabanTerbaca === "KOSONG" ||
                                      row.jawabanTerbaca === "AMBIGU"
                                      ? row.kunci || "[Diterima Guru]"
                                      : row.jawabanTerbaca,
                                    "Dinilai BENAR oleh guru",
                                    "BENAR"
                                  )
                                }
                                className={`px-2 h-6 text-[11px] font-medium rounded transition-colors ${
                                  row.status === "BENAR"
                                    ? "bg-emerald-700 text-white"
                                    : "bg-slate-100 text-slate-700 hover:bg-emerald-50"
                                }`}
                              >
                                Benar
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  onUpdateRow(
                                    row.no,
                                    row.jawabanTerbaca,
                                    "Dinilai SALAH oleh guru",
                                    "SALAH"
                                  )
                                }
                                className={`px-2 h-6 text-[11px] font-medium rounded transition-colors ${
                                  row.status === "SALAH"
                                    ? "bg-red-700 text-white"
                                    : "bg-slate-100 text-slate-700 hover:bg-red-50"
                                }`}
                              >
                                Salah
                              </button>
                            </>
                          )}

                          <button
                            type="button"
                            onClick={() =>
                              onUpdateRow(
                                row.no,
                                "KOSONG",
                                "Ditetapkan kosong oleh guru",
                                "KOSONG"
                              )
                            }
                            title="Tandai Kosong"
                            className={`px-1.5 h-6 text-[11px] font-medium rounded transition-colors ${
                              row.jawabanTerbaca === "KOSONG"
                                ? "bg-slate-800 text-white"
                                : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                            }`}
                          >
                            -
                          </button>
                          {hasAttachedFile && (
                            <button
                              type="button"
                              disabled={recheckingNo === row.no}
                              onClick={() => void onRecheckQuestion(row.no)}
                              title="Cek ulang cepat nomor ini dengan AI"
                              aria-label={`Cek ulang cepat nomor ${row.no}`}
                              className="p-1 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded transition-colors disabled:opacity-40"
                            >
                              <RefreshCw
                                className={`w-3.5 h-3.5 ${
                                  recheckingNo === row.no ? "animate-spin" : ""
                                }`}
                              />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* 5. Blok CSV */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden no-print">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              5. Blok CSV (Ekspor Excel / Spreadsheet)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Header standar: <code className="font-mono">No,Tipe,Jawaban_Terbaca,Kunci,Status,Skor,Catatan</code>
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleCopyCsv()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {copiedCsv ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
                  Tersalin
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  Salin Blok CSV
                </>
              )}
            </button>
            <button
              type="button"
              onClick={handleDownloadCsv}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Unduh File .CSV
            </button>
          </div>
        </div>
        <pre className="p-5 bg-slate-950 text-slate-100 text-xs font-mono overflow-x-auto max-h-72 leading-relaxed">
          {result.csv}
        </pre>
      </section>
    </div>
  );
};
