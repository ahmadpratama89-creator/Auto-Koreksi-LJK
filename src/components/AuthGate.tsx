import React, { useState } from "react";
import {
  AlertCircle,
  Check,
  Copy,
  Database,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldCheck,
  UserCheck,
  UserPlus,
} from "lucide-react";
import type { AppUser, SchoolLevel } from "../types/grading";

interface AuthGateProps {
  hasAdmin: boolean;
  passcodeConfigured: boolean;
  supabaseConfigured: boolean;
  schemaReady: boolean;
  setupSql: string | null;
  onRefreshStatus: () => Promise<void>;
  onAuthenticated: (token: string, user: AppUser) => void;
}

export const AuthGate: React.FC<AuthGateProps> = ({
  hasAdmin,
  passcodeConfigured,
  supabaseConfigured,
  schemaReady,
  setupSql,
  onRefreshStatus,
  onAuthenticated,
}) => {
  const isFirstRunSetup =
    supabaseConfigured && schemaReady && !hasAdmin && !passcodeConfigured;

  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [fullName, setFullName] = useState("");
  const [username, setUsername] = useState("");
  const [schoolLevel, setSchoolLevel] = useState<SchoolLevel | "BOTH">("BOTH");
  const [subjectArea, setSubjectArea] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedSql, setCopiedSql] = useState(false);

  const isRegisteringTeacher = !isFirstRunSetup && authMode === "register";

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (isFirstRunSetup || isRegisteringTeacher) {
      if (password !== confirmPassword) {
        setError("Konfirmasi kata sandi tidak cocok.");
        return;
      }
    }

    setSubmitting(true);
    try {
      const endpoint = isFirstRunSetup
        ? "/api/auth/setup-admin"
        : isRegisteringTeacher
          ? "/api/auth/register"
          : "/api/auth/login";

      const payload = isFirstRunSetup
        ? { fullName, username, password }
        : isRegisteringTeacher
          ? { fullName, username, schoolLevel, subjectArea, password }
          : { username, password };

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const raw = await res.text();
      let data: { token?: string; user?: AppUser; error?: string } = {};
      try {
        data = JSON.parse(raw) as { token?: string; user?: AppUser; error?: string };
      } catch {
        throw new Error(`Respons server tidak valid (HTTP ${res.status}).`);
      }

      if (!res.ok || !data.token || !data.user) {
        throw new Error(data.error || "Gagal memproses autentikasi.");
      }

      onAuthenticated(data.token, data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal masuk ke sistem.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center px-6 py-12">
      <div className="max-w-md w-full mx-auto space-y-6">
        <div className="text-center">
          <div className="text-xl font-bold tracking-tight text-slate-900 font-display">
            Korektor LJK · SD &amp; SMP
          </div>
          <p className="text-sm text-slate-600 mt-1.5">
            Sistem koreksi lembar jawaban multi-peran untuk Admin dan Guru Korektor
          </p>
        </div>

        {!supabaseConfigured ? (
          <section className="bg-white border border-amber-200 rounded-xl p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
                <Database className="w-4 h-4" aria-hidden="true" />
              </div>
              <div>
                <h1 className="text-base font-semibold text-amber-950">
                  Koneksi Database Supabase Belum Diatur
                </h1>
                <p className="text-xs text-amber-800 mt-1 leading-relaxed">
                  Agar seluruh akun pengguna (Admin dan Guru Korektor) serta hasil koreksi tersimpan permanen di database, atur variabel{" "}
                  <code className="font-mono bg-amber-100 px-1 py-0.5 rounded">
                    SUPABASE_URL
                  </code>{" "}
                  dan{" "}
                  <code className="font-mono bg-amber-100 px-1 py-0.5 rounded">
                    SUPABASE_SERVICE_ROLE_KEY
                  </code>{" "}
                  di pengaturan server/Vercel, lalu klik <strong>Cek Ulang Database</strong>.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void onRefreshStatus()}
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-amber-800 hover:bg-amber-900 rounded-lg transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Cek Ulang Database
            </button>
          </section>
        ) : !schemaReady && setupSql ? (
          <section className="bg-white border border-amber-200 rounded-xl p-6 space-y-4">
            <div>
              <h1 className="text-base font-semibold text-amber-950">
                Pembaruan Skema Database Supabase Diperlukan
              </h1>
              <p className="text-xs text-amber-800 mt-1 leading-relaxed">
                Jalankan skrip SQL berikut di <strong>Supabase SQL Editor</strong> untuk menyiapkan tabel akun Admin, Guru Korektor, serta kolom jenjang SD/SMP, lalu klik <strong>Cek Ulang Database</strong>.
              </p>
            </div>
            <pre className="p-3 bg-slate-950 text-slate-100 rounded-lg text-[11px] font-mono overflow-x-auto max-h-56 leading-relaxed">
              {setupSql}
            </pre>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(setupSql).then(() => {
                    setCopiedSql(true);
                    setTimeout(() => setCopiedSql(false), 2000);
                  });
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
              >
                {copiedSql ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
                    SQL Tersalin
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    Salin Skrip SQL
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => void onRefreshStatus()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                Cek Ulang Database
              </button>
            </div>
          </section>
        ) : (
          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            {!isFirstRunSetup && (
              <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode("login");
                    setError(null);
                  }}
                  className={`py-2 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    authMode === "login"
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  Masuk Akun
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode("register");
                    setError(null);
                  }}
                  className={`py-2 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    authMode === "register"
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  Daftar Guru Korektor
                </button>
              </div>
            )}

            <div className="pb-4 border-b border-slate-100 flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
                {isFirstRunSetup ? (
                  <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                ) : isRegisteringTeacher ? (
                  <UserPlus className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <KeyRound className="w-4 h-4" aria-hidden="true" />
                )}
              </div>
              <div>
                <h1 className="text-base font-semibold text-slate-900">
                  {isFirstRunSetup
                    ? "Aktivasi Akun Admin Pertama"
                    : isRegisteringTeacher
                      ? "Daftar Akun Guru Korektor"
                      : "Masuk Akun Korektor"}
                </h1>
                <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                  {isFirstRunSetup
                    ? "Buat akun Admin utama sekali saja untuk disimpan ke database Supabase dan mengelola guru korektor SD/SMP."
                    : isRegisteringTeacher
                      ? "Daftarkan akun Guru Korektor agar otomatis tersimpan di database Supabase dan tercatat pada setiap hasil koreksi."
                      : "Masuk sebagai Admin atau Guru Korektor menggunakan username/email dan kata sandi yang tersimpan di database."}
                </p>
              </div>
            </div>

            {error && (
              <div
                role="alert"
                className="bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5 text-xs text-red-900 flex items-start gap-2"
              >
                <AlertCircle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{error}</span>
              </div>
            )}

            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
              {(isFirstRunSetup || isRegisteringTeacher) && (
                <div>
                  <label
                    htmlFor="auth-fullname"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    {isFirstRunSetup ? "Nama Lengkap Admin" : "Nama Lengkap Guru"}
                  </label>
                  <input
                    id="auth-fullname"
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder={
                      isFirstRunSetup
                        ? "Contoh: Ahmad Pratama, S.Pd."
                        : "Contoh: Siti Aminah, S.Pd."
                    }
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              )}

              <div>
                <label
                  htmlFor="auth-username"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Username atau Email
                </label>
                <input
                  id="auth-username"
                  type="text"
                  required
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder={isFirstRunSetup ? "admin" : "Username atau email akun"}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              {isRegisteringTeacher && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="auth-school-level"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Jenjang Tugas
                    </label>
                    <select
                      id="auth-school-level"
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
                  <div>
                    <label
                      htmlFor="auth-subject"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Mapel / Kelas (Opsional)
                    </label>
                    <input
                      id="auth-subject"
                      type="text"
                      value={subjectArea}
                      onChange={(e) => setSubjectArea(e.target.value)}
                      placeholder="Mis. IPA / 8A"
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                </div>
              )}

              <div>
                <label
                  htmlFor="auth-password"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Kata Sandi
                </label>
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={6}
                  autoComplete={
                    isFirstRunSetup || isRegisteringTeacher
                      ? "new-password"
                      : "current-password"
                  }
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimal 6 karakter"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              {(isFirstRunSetup || isRegisteringTeacher) && (
                <div>
                  <label
                    htmlFor="auth-confirm-password"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Ulangi Kata Sandi
                  </label>
                  <input
                    id="auth-confirm-password"
                    type="password"
                    required
                    minLength={6}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Ketik ulang kata sandi"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors disabled:opacity-50"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    Memproses...
                  </>
                ) : isFirstRunSetup ? (
                  <>
                    <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                    Aktifkan Admin &amp; Masuk
                  </>
                ) : isRegisteringTeacher ? (
                  <>
                    <UserPlus className="w-4 h-4" aria-hidden="true" />
                    Simpan Akun Guru &amp; Masuk
                  </>
                ) : (
                  <>
                    <UserCheck className="w-4 h-4" aria-hidden="true" />
                    Masuk ke Aplikasi
                  </>
                )}
              </button>
            </form>
          </section>
        )}
      </div>
    </div>
  );
};
