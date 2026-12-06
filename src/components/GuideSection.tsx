import React from "react";
import { AlertTriangle, CheckCircle2, Columns3, MinusCircle, ShieldCheck } from "lucide-react";

export const GuideSection: React.FC = () => {
  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <h2 className="text-xl font-semibold text-slate-900">
          Standar Koreksi Anti-Halusinasi
        </h2>
        <p className="text-sm text-slate-600 mt-1.5 leading-relaxed max-w-2xl">
          Sistem ini dirancang khusus untuk membaca lembar jawaban pilihan ganda 50 soal (A, B, C, D) tanpa menebak ketika tanda siswa meragukan.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-6 mt-6 border-t border-slate-100">
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Columns3 className="w-4 h-4 text-blue-700" aria-hidden="true" />
              01. Pembacaan Multi-Kolom Berdasarkan Nomor
            </div>
            <p className="text-sm text-slate-600 leading-relaxed">
              Lembar LJK sering terbagi menjadi 2 kolom (1–25 dan 26–50) atau 5 blok (@ 10 soal). Pemeriksaan menelusuri nomor tercetak secara berurutan 1 sampai 50, bukan sekadar baris kiri-ke-kanan.
            </p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <CheckCircle2 className="w-4 h-4 text-emerald-700" aria-hidden="true" />
              02. Tanda Silang (X), Centang (✓), & Coretan
            </div>
            <p className="text-sm text-slate-600 leading-relaxed">
              Jika hanya satu huruf A/B/C/D ditandai dengan jelas, jawaban dicatat dan dicocokkan dengan kunci jawaban untuk menentukan status BENAR atau SALAH.
            </p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <AlertTriangle className="w-4 h-4 text-amber-700" aria-hidden="true" />
              03. Status AMBIGU Tanpa Tebakan
            </div>
            <p className="text-sm text-slate-600 leading-relaxed">
              Bila tanda sangat pudar, berada di batas dua huruf/kolom, atau terdapat tanda ganda/coretan tanpa kejelasan akhir, soal diberi status AMBIGU (skor 0) dan masuk daftar cek manual guru.
            </p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <MinusCircle className="w-4 h-4 text-slate-600" aria-hidden="true" />
              04. Status KOSONG & Verifikasi Guru
            </div>
            <p className="text-sm text-slate-600 leading-relaxed">
              Nomor tanpa tanda sama sekali otomatis tercatat KOSONG (skor 0). Di halaman hasil, Anda dapat memperbesar foto lembar di panel kiri lalu menetapkan keputusan manual langsung pada tabel.
            </p>
          </div>
        </div>
      </section>

      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex items-start gap-3">
          <ShieldCheck className="w-5 h-5 text-blue-700 mt-0.5 shrink-0" aria-hidden="true" />
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              Tips Agar Hasil Pembacaan Maksimal
            </h3>
            <ul className="mt-2 space-y-1.5 text-sm text-slate-600 list-disc pl-4">
              <li>Pastikan seluruh 50 nomor soal dan kotak identitas siswa masuk ke dalam frame foto tanpa terpotong.</li>
              <li>Gunakan pencahayaan merata agar tanda pensil tipis atau pulpen pudar tidak tertutup bayangan tangan.</li>
              <li>Simpan atau impor kunci jawaban satu kali; kunci jawaban tersimpan otomatis di browser Anda selama sesi penilaian kelas berlangsung.</li>
            </ul>
          </div>
        </div>
      </section>
    </div>
  );
};
