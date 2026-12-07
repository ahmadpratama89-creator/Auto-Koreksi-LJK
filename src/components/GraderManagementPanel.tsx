import React, { useMemo, useState } from "react";
import {
  AlertCircle,
  Check,
  KeyRound,
  Plus,
  Trash2,
  UserCheck,
  UserX,
  Users,
} from "lucide-react";
import type { AppUser, GradeResult, SchoolLevel } from "../types/grading";

interface GraderManagementPanelProps {
  authToken: string;
  currentUser: AppUser;
  users: AppUser[];
  history: GradeResult[];
  onUsersChanged: () => Promise<void>;
  onFilterRecapByGrader: (graderKey: string) => void;
}

export const GraderManagementPanel: React.FC<GraderManagementPanelProps> = ({
  authToken,
  currentUser,
  users,
  history,
  onUsersChanged,
  onFilterRecapByGrader,
}) => {
  const [fullName, setFullName] = useState("");
  const [username, setUsername] = useState("");
  const [role, setRole] = useState<"guru_korektor" | "admin">("guru_korektor");
  const [schoolLevel, setSchoolLevel] = useState<SchoolLevel | "BOTH">("BOTH");
  const [subjectArea, setSubjectArea] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(
    null
  );
  const [resetUserId, setResetUserId] = useState<string | null>(null);
  const [resetPasswordVal, setResetPasswordVal] = useState("");

  const statsByGrader = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        name: string;
        totalSheets: number;
        sdCount: number;
        smpCount: number;
        totalAmbigu: number;
        avgScore100: string;
      }
    >();

    for (const item of history) {
      const key = item.graderId || item.graderName || "UNASSIGNED";
      const label = item.graderName || "Admin / Tidak Tercatat";
      const current = map.get(key) ?? {
        key,
        name: label,
        totalSheets: 0,
        sdCount: 0,
        smpCount: 0,
        totalAmbigu: 0,
        avgScore100: "0",
      };
      current.totalSheets += 1;
      if (item.schoolLevel === "SD") current.sdCount += 1;
      else current.smpCount += 1;
      current.totalAmbigu += item.summary.ambigu;
      map.set(key, current);
    }

    for (const [key, entry] of map.entries()) {
      const matching = history.filter(
        (h) => (h.graderId || h.graderName || "UNASSIGNED") === key
      );
      entry.avgScore100 =
        matching.length > 0
          ? (
              matching.reduce((acc, m) => acc + m.summary.nilaiSkala100, 0) /
              matching.length
            ).toFixed(1)
          : "0";
    }

    return map;
  }, [history]);

  const handleCreateGrader = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/graders", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          fullName,
          username,
          role,
          schoolLevel,
          subjectArea,
          password,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(data.error || "Gagal menambahkan pengguna.");
      }
      setFullName("");
      setUsername("");
      setRole("guru_korektor");
      setSubjectArea("");
      setPassword("");
      setSchoolLevel("BOTH");
      setFeedback({
        type: "success",
        text: "Akun pengguna berhasil disimpan ke database Supabase.",
      });
      await onUsersChanged();
    } catch (err) {
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : "Gagal menambahkan akun.",
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleActive = async (user: AppUser) => {
    setFeedback(null);
    try {
      const res = await fetch(`/api/graders/${encodeURIComponent(user.id)}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ isActive: !user.isActive }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(data.error || "Gagal mengubah status akun.");
      }
      await onUsersChanged();
    } catch (err) {
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : "Gagal memperbarui status.",
      });
    }
  };

  const handleResetPassword = async (userId: string) => {
    if (resetPasswordVal.length < 6) {
      setFeedback({ type: "error", text: "Kata sandi baru minimal 6 karakter." });
      return;
    }
    setFeedback(null);
    try {
      const res = await fetch(`/api/graders/${encodeURIComponent(userId)}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ password: resetPasswordVal }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(data.error || "Gagal mengatur ulang kata sandi.");
      }
      setResetUserId(null);
      setResetPasswordVal("");
      setFeedback({ type: "success", text: "Kata sandi berhasil diperbarui." });
    } catch (err) {
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : "Gagal mengatur ulang kata sandi.",
      });
    }
  };

  const handleDeleteUser = async (user: AppUser) => {
    setFeedback(null);
    try {
      const res = await fetch(`/api/graders/${encodeURIComponent(user.id)}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(data.error || "Gagal menghapus akun guru.");
      }
      await onUsersChanged();
    } catch (err) {
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : "Gagal menghapus akun guru.",
      });
    }
  };

  const teachersOnly = users.filter((u) => u.role === "guru_korektor");

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 flex items-center gap-2">
              <Users className="w-4 h-4 text-slate-500" aria-hidden="true" />
              Panel Admin · Guru Korektor SD &amp; SMP
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Kelola akun guru korektor dan pantau hasil koreksi masing-masing guru untuk jenjang SD maupun SMP.
            </p>
          </div>
          <div className="flex items-center gap-6 text-xs font-mono text-slate-600">
            <div>
              Guru Aktif:{" "}
              <span className="font-semibold text-slate-900">
                {teachersOnly.filter((t) => t.isActive).length}/{teachersOnly.length}
              </span>
            </div>
            <div>
              Total Lembar:{" "}
              <span className="font-semibold text-slate-900">{history.length}</span>
            </div>
          </div>
        </div>
      </section>

      {feedback && (
        <div
          className={`rounded-xl border px-5 py-3 text-xs flex items-center gap-2 ${
            feedback.type === "success"
              ? "bg-emerald-50 border-emerald-200 text-emerald-900"
              : "bg-red-50 border-red-200 text-red-900"
          }`}
        >
          {feedback.type === "success" ? (
            <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Form Tambah Pengguna (Guru Korektor / Admin) */}
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="pb-3 border-b border-slate-100">
            <h3 className="text-base font-semibold text-slate-900">
              Tambah Pengguna Baru
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Akun baru (Guru Korektor atau Admin) langsung tersimpan ke database Supabase (<code className="font-mono text-[11px]">app_users</code>).
            </p>
          </div>

          <form onSubmit={(e) => void handleCreateGrader(e)} className="space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label
                  htmlFor="grader-fullname"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Nama Lengkap
                </label>
                <input
                  id="grader-fullname"
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Mis. Siti Aminah, S.Pd."
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div>
                <label
                  htmlFor="grader-role"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Peran
                </label>
                <select
                  id="grader-role"
                  value={role}
                  onChange={(e) =>
                    setRole(e.target.value as "guru_korektor" | "admin")
                  }
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                >
                  <option value="guru_korektor">Guru Korektor</option>
                  <option value="admin">Admin</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="grader-username"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Username / Email
                </label>
                <input
                  id="grader-username"
                  type="text"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="siti.aminah"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div>
                <label
                  htmlFor="grader-level"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Jenjang Tugas
                </label>
                <select
                  id="grader-level"
                  value={schoolLevel}
                  onChange={(e) =>
                    setSchoolLevel(e.target.value as SchoolLevel | "BOTH")
                  }
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                >
                  <option value="BOTH">SD &amp; SMP</option>
                  <option value="SD">Khusus SD</option>
                  <option value="SMP">Khusus SMP</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="grader-subject"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Mata Pelajaran / Kelas (Opsional)
                </label>
                <input
                  id="grader-subject"
                  type="text"
                  value={subjectArea}
                  onChange={(e) => setSubjectArea(e.target.value)}
                  placeholder="Mis. Matematika / Kelas 5"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div>
                <label
                  htmlFor="grader-password"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Kata Sandi Awal
                </label>
                <input
                  id="grader-password"
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Min. 6 karakter"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors disabled:opacity-50"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              {submitting
                ? "Menyimpan ke Database..."
                : role === "admin"
                  ? "Simpan Akun Admin ke Database"
                  : "Simpan Akun Guru ke Database"}
            </button>
          </form>
        </section>

        {/* Daftar Akun & Ringkasan Kinerja Koreksi */}
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                Daftar Akun &amp; Progres Koreksi per Guru
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Klik &ldquo;Lihat Hasil&rdquo; untuk membuka rekap koreksi milik guru tersebut.
              </p>
            </div>
          </div>

          <div className="divide-y divide-slate-100">
            {users.map((user) => {
              const stat = statsByGrader.get(user.id);
              const isSelf = user.id === currentUser.id;
              const isResetting = resetUserId === user.id;

              return (
                <div key={user.id} className="p-4 space-y-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900">
                          {user.fullName}
                        </span>
                        <span className="text-xs font-mono text-slate-500">
                          @{user.username}
                        </span>
                        <span className="text-xs font-medium text-blue-700">
                          {user.role === "admin" ? "Admin" : "Guru Korektor"}
                        </span>
                        <span className="text-xs font-mono text-slate-600">
                          {user.schoolLevel === "BOTH" ? "SD & SMP" : user.schoolLevel}
                        </span>
                        {!user.isActive && (
                          <span className="text-xs font-medium text-red-700">
                            Nonaktif
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5 font-mono">
                        {user.subjectArea ? `${user.subjectArea} · ` : ""}
                        {stat ? (
                          <>
                            {stat.totalSheets} lembar (SD: {stat.sdCount}, SMP: {stat.smpCount}) · Rata-rata: {stat.avgScore100} · Ambigu: {stat.totalAmbigu}
                          </>
                        ) : (
                          "Belum ada lembar dikoreksi"
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {stat && stat.totalSheets > 0 && (
                        <button
                          type="button"
                          onClick={() => onFilterRecapByGrader(user.id)}
                          className="px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md transition-colors whitespace-nowrap"
                        >
                          Lihat Hasil ({stat.totalSheets})
                        </button>
                      )}
                      {!isSelf && user.role === "guru_korektor" && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setResetUserId(isResetting ? null : user.id);
                              setResetPasswordVal("");
                            }}
                            title="Ubah kata sandi guru"
                            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors"
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleToggleActive(user)}
                            title={user.isActive ? "Nonaktifkan akun" : "Aktifkan akun"}
                            className="p-1.5 text-slate-500 hover:text-amber-700 hover:bg-amber-50 rounded-md transition-colors"
                          >
                            {user.isActive ? (
                              <UserX className="w-3.5 h-3.5" />
                            ) : (
                              <UserCheck className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteUser(user)}
                            aria-label={`Hapus akun ${user.fullName}`}
                            className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {isResetting && (
                    <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
                      <input
                        type="password"
                        value={resetPasswordVal}
                        onChange={(e) => setResetPasswordVal(e.target.value)}
                        placeholder="Kata sandi baru (min. 6 karakter)"
                        className="flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                      <button
                        type="button"
                        onClick={() => void handleResetPassword(user.id)}
                        className="px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
                      >
                        Simpan Sandi
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
};
