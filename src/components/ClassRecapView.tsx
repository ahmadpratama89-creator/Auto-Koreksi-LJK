import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  Edit3,
  FileSpreadsheet,
  History,
  Trash2,
  UserCheck,
  X,
} from "lucide-react";
import {
  normalizeClassName,
  type AppUser,
  type GradeResult,
  type SchoolLevel,
} from "../types/grading";

interface ClassRecapViewProps {
  history: GradeResult[];
  currentUser: AppUser;
  graders: AppUser[];
  initialGraderFilter?: string;
  onSelectResult: (result: GradeResult, focusQuestionNo?: number) => void;
  onDeleteResult: (item: GradeResult) => void;
  onRenameClassGroup?: (items: GradeResult[], nextClass: string) => void;
  onExportRecapCsv: (items: GradeResult[], label: string) => void;
  onExportCombinedDetailsCsv: (items: GradeResult[], label: string) => void;
  onGoToInput: () => void;
}

type GroupByMode = "class" | "grader";
type LevelFilter = "ALL" | SchoolLevel;

function normalizeClassLabel(raw: string | undefined): string {
  const normalized = normalizeClassName(raw);
  return normalized || "Kelas Belum Terbaca";
}

function getGraderKey(item: GradeResult): string {
  return item.graderId || item.graderName || "UNASSIGNED";
}

function getGraderDisplayName(item: GradeResult): string {
  return item.graderName?.trim() || "Admin / Tidak Tercatat";
}

export const ClassRecapView: React.FC<ClassRecapViewProps> = ({
  history,
  currentUser,
  graders,
  initialGraderFilter = "ALL",
  onSelectResult,
  onDeleteResult,
  onRenameClassGroup,
  onExportRecapCsv,
  onExportCombinedDetailsCsv,
  onGoToInput,
}) => {
  const isAdmin = currentUser.role === "admin";
  const [groupBy, setGroupBy] = useState<GroupByMode>(isAdmin ? "grader" : "class");
  const [levelFilter, setLevelFilter] = useState<LevelFilter>("ALL");
  const [selectedGrader, setSelectedGrader] = useState<string>(initialGraderFilter);
  const [selectedClass, setSelectedClass] = useState<string>("ALL");
  const [editingGroupKey, setEditingGroupKey] = useState<string | null>(null);
  const [editingClassValue, setEditingClassValue] = useState("");

  useEffect(() => {
    setSelectedGrader(initialGraderFilter);
  }, [initialGraderFilter]);

  const graderOptions = useMemo(() => {
    const map = new Map<string, { key: string; name: string; count: number }>();
    for (const g of graders) {
      map.set(g.id, { key: g.id, name: g.fullName, count: 0 });
    }
    for (const item of history) {
      const key = getGraderKey(item);
      const existing = map.get(key) ?? {
        key,
        name: getGraderDisplayName(item),
        count: 0,
      };
      existing.count += 1;
      map.set(key, existing);
    }
    return Array.from(map.values())
      .filter((entry) => entry.count > 0)
      .sort((a, b) => a.name.localeCompare(b.name, "id"));
  }, [graders, history]);

  const filteredHistory = useMemo(() => {
    return history.filter((item) => {
      if (levelFilter !== "ALL" && item.schoolLevel !== levelFilter) return false;
      if (selectedGrader !== "ALL" && getGraderKey(item) !== selectedGrader) {
        return false;
      }
      return true;
    });
  }, [history, levelFilter, selectedGrader]);

  const classOptions = useMemo(() => {
    const set = new Set<string>();
    for (const item of filteredHistory) {
      set.add(normalizeClassLabel(item.identitas.kelas));
    }
    return Array.from(set).sort((a, b) => {
      if (a === "Kelas Belum Terbaca") return 1;
      if (b === "Kelas Belum Terbaca") return -1;
      return a.localeCompare(b, "id", { numeric: true, sensitivity: "base" });
    });
  }, [filteredHistory]);

  const groupedSections = useMemo(() => {
    const groups = new Map<
      string,
      { key: string; title: string; subtitlePrefix: string; items: GradeResult[]; isClassGroup: boolean }
    >();

    for (const item of filteredHistory) {
      const clsLabel = normalizeClassLabel(item.identitas.kelas);
      if (selectedClass !== "ALL" && clsLabel !== selectedClass) continue;

      if (groupBy === "grader") {
        const gKey = getGraderKey(item);
        const gName = getGraderDisplayName(item);
        const existing = groups.get(gKey) ?? {
          key: gKey,
          title: `Guru Korektor: ${gName}`,
          subtitlePrefix: "Korektor",
          items: [],
          isClassGroup: false,
        };
        existing.items.push(item);
        groups.set(gKey, existing);
      } else {
        const existing = groups.get(clsLabel) ?? {
          key: clsLabel,
          title:
            clsLabel === "Kelas Belum Terbaca" ? clsLabel : `Kelas ${clsLabel}`,
          subtitlePrefix: "Kelas",
          items: [],
          isClassGroup: true,
        };
        existing.items.push(item);
        groups.set(clsLabel, existing);
      }
    }

    return Array.from(groups.values()).sort((a, b) => {
      if (a.key === "Kelas Belum Terbaca") return 1;
      if (b.key === "Kelas Belum Terbaca") return -1;
      return a.title.localeCompare(b.title, "id", {
        numeric: true,
        sensitivity: "base",
      });
    });
  }, [filteredHistory, groupBy, selectedClass]);

  const visibleItems = useMemo(
    () => groupedSections.flatMap((s) => s.items),
    [groupedSections]
  );

  const exportLabel = [
    levelFilter === "ALL" ? "sd-smp" : levelFilter.toLowerCase(),
    selectedGrader === "ALL" ? "semua-korektor" : "per-korektor",
    selectedClass === "ALL"
      ? `${visibleItems.length}-siswa`
      : selectedClass.replace(/[^a-zA-Z0-9_-]+/g, "-").toLowerCase(),
  ].join("-");

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 flex items-center gap-2">
              <History className="w-4 h-4 text-slate-500" aria-hidden="true" />
              {isAdmin
                ? `Rekap Koreksi Semua Guru (${visibleItems.length} Siswa)`
                : `Rekap Koreksi Saya · ${currentUser.fullName} (${visibleItems.length} Siswa)`}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {isAdmin
                ? "Tampilkan hasil koreksi per masing-masing guru korektor atau per kelas untuk jenjang SD dan SMP, lengkap dengan daftar soal ambigu."
                : "Seluruh lembar jenjang SD/SMP yang Anda koreksi tersimpan berdasarkan kelas dan daftar nomor soal ambigu."}
            </p>
          </div>

          {visibleItems.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onExportCombinedDetailsCsv(visibleItems, exportLabel)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
                Unduh Detail Soal (.CSV)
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

        {/* Filter Bar: Group Mode, Jenjang SD/SMP, Guru Korektor, Kelas */}
        {history.length > 0 && (
          <div className="pt-4 border-t border-slate-100 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              {/* Group Mode Toggle */}
              {isAdmin && (
                <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setGroupBy("grader")}
                    className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      groupBy === "grader"
                        ? "bg-white text-slate-900 shadow-xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    Kelompok per Guru Korektor
                  </button>
                  <button
                    type="button"
                    onClick={() => setGroupBy("class")}
                    className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      groupBy === "class"
                        ? "bg-white text-slate-900 shadow-xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    Kelompok per Kelas
                  </button>
                </div>
              )}

              {/* School Level Filter */}
              <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {(
                  [
                    { id: "ALL", label: "Semua Jenjang" },
                    { id: "SMP", label: "Jenjang SMP" },
                    { id: "SD", label: "Jenjang SD" },
                  ] as const
                ).map((lvl) => (
                  <button
                    key={lvl.id}
                    type="button"
                    onClick={() => setLevelFilter(lvl.id)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      levelFilter === lvl.id
                        ? "bg-white text-slate-900 shadow-xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    {lvl.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Filter by Guru Korektor */}
            {isAdmin && graderOptions.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-slate-500 mr-1 inline-flex items-center gap-1">
                  <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
                  Korektor:
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedGrader("ALL")}
                  className={`px-2.5 py-1 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                    selectedGrader === "ALL"
                      ? "bg-blue-700 text-white"
                      : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                  }`}
                >
                  Semua Guru ({history.length})
                </button>
                {graderOptions.map((g) => (
                  <button
                    key={g.key}
                    type="button"
                    onClick={() => setSelectedGrader(g.key)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                      selectedGrader === g.key
                        ? "bg-blue-700 text-white"
                        : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                    }`}
                  >
                    {g.name} ({g.count})
                  </button>
                ))}
              </div>
            )}

            {/* Filter by Class */}
            {classOptions.length > 1 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-slate-500 mr-1">Kelas:</span>
                <button
                  type="button"
                  onClick={() => setSelectedClass("ALL")}
                  className={`px-2.5 py-1 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                    selectedClass === "ALL"
                      ? "bg-slate-900 text-white"
                      : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                  }`}
                >
                  Semua Kelas ({filteredHistory.length})
                </button>
                {classOptions.map((cls) => (
                  <button
                    key={cls}
                    type="button"
                    onClick={() => setSelectedClass(cls)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                      selectedClass === cls
                        ? "bg-slate-900 text-white"
                        : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                    }`}
                  >
                    {cls}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {visibleItems.length === 0 ? (
        <section className="bg-white border border-slate-200 rounded-xl p-12 text-center">
          <p className="text-sm text-slate-600 mb-4">
            {history.length === 0
              ? "Belum ada lembar jawaban yang diperiksa pada sesi ini."
              : "Tidak ada hasil koreksi yang cocok dengan filter jenjang/korektor/kelas saat ini."}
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
        groupedSections.map((section) => {
          const items = section.items;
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
          const sdCount = items.filter((it) => it.schoolLevel === "SD").length;
          const smpCount = items.filter((it) => it.schoolLevel !== "SD").length;
          const studentsWithAmbiguity = items.filter(
            (it) => it.ambiguousNumbers.length > 0
          );
          const exportSlug = section.key
            .replace(/[^a-zA-Z0-9_-]+/g, "-")
            .toLowerCase();

          return (
            <section
              key={section.key}
              className="bg-white border border-slate-200 rounded-xl overflow-hidden"
            >
              <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
                <div>
                  {section.isClassGroup && editingGroupKey === section.key ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const next =
                          normalizeClassName(editingClassValue) ||
                          editingClassValue.trim();
                        if (next && onRenameClassGroup) {
                          onRenameClassGroup(items, next);
                          if (selectedClass === section.key) {
                            setSelectedClass(next);
                          }
                        }
                        setEditingGroupKey(null);
                      }}
                      className="flex flex-wrap items-center gap-2"
                    >
                      <input
                        type="text"
                        value={editingClassValue}
                        onChange={(e) => setEditingClassValue(e.target.value)}
                        placeholder="Nama kelas baru, mis. 8A atau 5B"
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
                        onClick={() => setEditingGroupKey(null)}
                        className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-md"
                      >
                        <X className="w-3.5 h-3.5" aria-hidden="true" />
                        Batal
                      </button>
                    </form>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-semibold text-slate-900">
                        {section.title}
                      </h3>
                      {section.isClassGroup && onRenameClassGroup && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingGroupKey(section.key);
                            setEditingClassValue(
                              section.key === "Kelas Belum Terbaca" ? "" : section.key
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
                    {items.length} siswa (SMP: {smpCount}, SD: {sdCount}) · Rata-rata skala 100: {avgScore} · Total nomor ambigu: {totalAmbiguousCount}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onExportRecapCsv(items, `rekap-${exportSlug}`)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
                  Ekspor CSV Kelompok
                </button>
              </div>

              {/* Daftar Ambigu Ringkas */}
              <div className="px-6 py-3.5 bg-slate-50/70 border-b border-slate-200">
                <div className="text-xs font-semibold text-slate-800 mb-1.5">
                  Daftar Nomor Ambigu ({section.title})
                </div>
                {studentsWithAmbiguity.length === 0 ? (
                  <p className="text-xs text-emerald-700">
                    Tidak ada nomor ambigu pada kelompok ini.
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
                            : student.fileName}{" "}
                          <span className="font-mono text-slate-500 font-normal">
                            ({student.schoolLevel} · {student.identitas.kelas})
                          </span>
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
                      <th className="py-3 px-4">Jenjang / Kelas / Mapel</th>
                      <th className="py-3 px-4">Guru Korektor</th>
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
                          <span className="font-mono font-semibold text-slate-800">
                            {item.schoolLevel || "SMP"} ({item.questionCount || 50} soal)
                          </span>
                          <span className="mx-1.5" aria-hidden="true">·</span>
                          <span>{item.identitas.kelas}</span>
                          <span className="mx-1.5" aria-hidden="true">·</span>
                          <span>{item.identitas.mataPelajaran}</span>
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-700">
                          {getGraderDisplayName(item)}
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
