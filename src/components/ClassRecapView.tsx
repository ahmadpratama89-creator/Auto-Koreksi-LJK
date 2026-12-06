import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  Edit3,
  FileSpreadsheet,
  History,
  Trash2,
  X,
} from "lucide-react";
import { normalizeClassName, type GradeResult } from "../types/grading";

interface ClassRecapViewProps {
  history: GradeResult[];
  onSelectResult: (result: GradeResult, focusQuestionNo?: number) => void;
  onDeleteResult: (item: GradeResult) => void;
  onRenameClassGroup?: (items: GradeResult[], nextClass: string) => void;
  onExportRecapCsv: (items: GradeResult[], label: string) => void;
  onExportCombinedDetailsCsv: (items: GradeResult[], label: string) => void;
  onGoToInput: () => void;
}

function normalizeClassLabel(raw: string | undefined): string {
  const normalized = normalizeClassName(raw);
  return normalized || "Kelas Belum Terbaca";
}

export const ClassRecapView: React.FC<ClassRecapViewProps> = ({
  history,
  onSelectResult,
  onDeleteResult,
  onRenameClassGroup,
  onExportRecapCsv,
  onExportCombinedDetailsCsv,
  onGoToInput,
}) => {
  const [selectedClass, setSelectedClass] = useState<string>("ALL");
  const [editingClassLabel, setEditingClassLabel] = useState<string | null>(null);
  const [editingClassValue, setEditingClassValue] = useState("");

  const groupedByClass = useMemo(() => {
    const groups = new Map<string, GradeResult[]>();
    for (const item of history) {
      const cls = normalizeClassLabel(item.identitas.kelas);
      const existing = groups.get(cls) ?? [];
      existing.push(item);
      groups.set(cls, existing);
    }
    return Array.from(groups.entries()).sort(([a], [b]) => {
      if (a === "Kelas Belum Terbaca") return 1;
      if (b === "Kelas Belum Terbaca") return -1;
      return a.localeCompare(b, "id", { numeric: true, sensitivity: "base" });
    });
  }, [history]);

  const activeGroups = useMemo(() => {
    if (selectedClass === "ALL") return groupedByClass;
    const matched = groupedByClass.filter(([cls]) => cls === selectedClass);
    return matched.length > 0 ? matched : groupedByClass;
  }, [groupedByClass, selectedClass]);

  const visibleItems = useMemo(
    () => activeGroups.flatMap(([, items]) => items),
    [activeGroups]
  );

  const exportLabel =
    selectedClass === "ALL"
      ? `${history.length}-siswa-semua-kelas`
      : `kelas-${selectedClass.replace(/[^a-zA-Z0-9_-]+/g, "-").toLowerCase()}`;

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 flex items-center gap-2">
              <History className="w-4 h-4 text-slate-500" aria-hidden="true" />
              Rekap Nilai Per Kelas ({history.length} Siswa)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Setiap kelas dipisahkan otomatis beserta daftar nomor soal ambigu untuk dicek ulang.
            </p>
          </div>

          {history.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onExportCombinedDetailsCsv(visibleItems, exportLabel)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
                Unduh Detail 50 Soal (.CSV)
              </button>
              <button
                type="button"
                onClick={() => onExportRecapCsv(visibleItems, exportLabel)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
                Unduh Rekap Nilai (.CSV)
              </button>
            </div>
          )}
        </div>

        {groupedByClass.length > 1 && (
          <div className="mt-4 pt-4 border-t border-slate-100 flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSelectedClass("ALL")}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                selectedClass === "ALL"
                  ? "bg-blue-700 text-white"
                  : "bg-slate-100 text-slate-700 hover:bg-slate-200"
              }`}
            >
              Semua Kelas ({history.length})
            </button>
            {groupedByClass.map(([cls, items]) => (
              <button
                key={cls}
                type="button"
                onClick={() => setSelectedClass(cls)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                  selectedClass === cls
                    ? "bg-blue-700 text-white"
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                }`}
              >
                {cls} ({items.length})
              </button>
            ))}
          </div>
        )}
      </section>

      {history.length === 0 ? (
        <section className="bg-white border border-slate-200 rounded-xl p-12 text-center">
          <p className="text-sm text-slate-600 mb-4">
            Belum ada lembar jawaban yang diperiksa pada sesi ini.
          </p>
          <button
            type="button"
            onClick={onGoToInput}
            className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors"
          >
            Unggah &amp; Proses Batch
          </button>
        </section>
      ) : (
        activeGroups.map(([classLabel, items]) => {
          const avgScore =
            items.length > 0
              ? (
                  items.reduce((acc, it) => acc + it.summary.nilaiSkala100, 0) /
                  items.length
                ).toFixed(1)
              : "0";
          const totalAmbiguousCount = items.reduce(
            (acc, it) => acc + it.ambiguousNumbers.length,
            0
          );
          const studentsWithAmbiguity = items.filter(
            (it) => it.ambiguousNumbers.length > 0
          );
          const classExportSlug = classLabel
            .replace(/[^a-zA-Z0-9_-]+/g, "-")
            .toLowerCase();

          return (
            <section
              key={classLabel}
              className="bg-white border border-slate-200 rounded-xl overflow-hidden"
            >
              <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
                <div>
                  {editingClassLabel === classLabel ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const next = normalizeClassName(editingClassValue) || editingClassValue.trim();
                        if (next && onRenameClassGroup) {
                          onRenameClassGroup(items, next);
                          if (selectedClass === classLabel) {
                            setSelectedClass(next);
                          }
                        }
                        setEditingClassLabel(null);
                      }}
                      className="flex flex-wrap items-center gap-2"
                    >
                      <input
                        type="text"
                        value={editingClassValue}
                        onChange={(e) => setEditingClassValue(e.target.value)}
                        placeholder="Nama kelas baru, mis. 8A"
                        aria-label="Ubah nama kelas kelompok"
                        autoFocus
                        className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                      <button
                        type="submit"
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md"
                      >
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        Simpan
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingClassLabel(null)}
                        className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-md"
                      >
                        <X className="w-3.5 h-3.5" aria-hidden="true" />
                        Batal
                      </button>
                    </form>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-semibold text-slate-900">
                        {classLabel === "Kelas Belum Terbaca"
                          ? classLabel
                          : `Kelas ${classLabel}`}
                      </h3>
                      {onRenameClassGroup && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingClassLabel(classLabel);
                            setEditingClassValue(
                              classLabel === "Kelas Belum Terbaca" ? "" : classLabel
                            );
                          }}
                          title="Ubah atau gabungkan ke nama kelas lain"
                          className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded transition-colors"
                        >
                          <Edit3 className="w-3 h-3" aria-hidden="true" />
                          Ubah / Gabung Kelas
                        </button>
                      )}
                    </div>
                  )}
                  <p className="text-xs text-slate-500 mt-0.5 font-mono">
                    {items.length} siswa · Rata-rata skala 100: {avgScore} · Total nomor ambigu: {totalAmbiguousCount}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onExportRecapCsv(items, `kelas-${classExportSlug}`)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
                  Ekspor CSV {classLabel}
                </button>
              </div>

              {/* Daftar Ambigu Ringkas per Kelas */}
              <div className="px-6 py-3.5 bg-slate-50/70 border-b border-slate-200">
                <div className="text-xs font-semibold text-slate-800 mb-1.5">
                  Daftar Nomor Ambigu ({classLabel})
                </div>
                {studentsWithAmbiguity.length === 0 ? (
                  <p className="text-xs text-emerald-700">
                    Tidak ada nomor ambigu pada kelas ini.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {studentsWithAmbiguity.map((student) => (
                      <div
                        key={student.id}
                        className="flex flex-wrap items-center gap-1.5 text-xs text-slate-700"
                      >
                        <span className="font-medium text-slate-900">
                          {student.identitas.nama !== "[Perlu Cek]"
                            ? student.identitas.nama
                            : student.fileName}
                          :
                        </span>
                        {student.ambiguousNumbers.map((no) => (
                          <button
                            key={no}
                            type="button"
                            onClick={() => onSelectResult(student, no)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono font-medium text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded transition-colors whitespace-nowrap"
                          >
                            <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                            No. {no}
                          </button>
                        ))}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                      <th className="py-3 px-4 w-12">No.</th>
                      <th className="py-3 px-4">Nama Siswa</th>
                      <th className="py-3 px-4">Nomor / Mapel</th>
                      <th className="py-3 px-3 text-right">Benar</th>
                      <th className="py-3 px-3 text-right">Salah</th>
                      <th className="py-3 px-3 text-right">Kosong</th>
                      <th className="py-3 px-4">Daftar Nomor Ambigu</th>
                      <th className="py-3 px-4 text-right">Skor</th>
                      <th className="py-3 px-5 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {items.map((item, idx) => (
                      <tr key={item.id} className="hover:bg-slate-50">
                        <td className="py-3 px-4 font-mono text-xs text-slate-500">
                          {idx + 1}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-900">
                            {item.identitas.nama}
                          </div>
                          <div className="text-xs text-slate-500">
                            {item.fileName}
                            {item.gradedAt ? ` · ${item.gradedAt}` : ""}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600">
                          <span className="font-mono">{item.identitas.nomor}</span>
                          <span className="mx-1.5" aria-hidden="true">·</span>
                          <span>{item.identitas.mataPelajaran}</span>
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-emerald-700">
                          {item.summary.benar}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-red-700">
                          {item.summary.salah}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-slate-600">
                          {item.summary.kosong}
                        </td>
                        <td className="py-3 px-4">
                          {item.ambiguousNumbers.length === 0 ? (
                            <span className="text-xs font-mono text-slate-400">
                              -
                            </span>
                          ) : (
                            <div className="flex flex-wrap items-center gap-1">
                              {item.ambiguousNumbers.map((no) => (
                                <button
                                  key={no}
                                  type="button"
                                  onClick={() => onSelectResult(item, no)}
                                  title={`Buka dan cek soal nomor ${no}`}
                                  className="px-1.5 py-0.5 text-[11px] font-mono font-medium text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded transition-colors whitespace-nowrap"
                                >
                                  {no}
                                </button>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-semibold text-slate-900">
                          {item.summary.totalSkor}/{item.summary.maxSkor}
                        </td>
                        <td className="py-3 px-5 text-right">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => onSelectResult(item)}
                              className="px-3 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded-md transition-colors whitespace-nowrap"
                            >
                              Buka Detail
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteResult(item)}
                              aria-label={`Hapus hasil ${item.identitas.nama}`}
                              className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          );
        })
      )}
    </div>
  );
};
