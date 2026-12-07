import React from "react";
import { AlertTriangle, CheckCircle2, Columns3, MinusCircle, ShieldCheck } from "lucide-react";

export const GuideSection: React.FC = () => {
  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <h2 className="text-xl font-semibold text-slate-900">
          Standar Koreksi Anti-Halusinasi (SD &amp; SMP)
        </h2>
        <p className="text-sm text-slate-600 mt-1.5 leading-relaxed max-w-2xl">
          Sistem ini mendukung lembar jawaban jenjang SD (format SAS 5 bagian: Benar/Salah, PG Tunggal, PG Kompleks multi-silang, Menjodohkan, Jawaban Singkat, dan Uraian; atau format PG 25–50 soal) serta jenjang SMP (50 soal, A–D) tanpa menebak ketika tanda siswa meragukan.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-6 mt-6 border-t border-slate-100">
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Columns3 className="w-4 h-4 text-blue-700" aria-hidden="true" />
              01. Template Khusus SD SAS &amp; SMP
            </div>
            <p className="text-sm text-slate-600 leading-relaxed">
              Pilih jenjang SMP (3 kolom: 1–17, 18–34, 35–50) atau jenjang SD (Template SAS 5 Bagian otomatis menyesuaikan Benar/Salah, PG Tunggal, PG Kompleks, Menjodohkan, Isian, &amp; Uraian, atau template PG 2/3 kolom).
            </p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <CheckCircle2 className="w-4 h-4 text-emerald-700" aria-hidden="true" />
              02. Tanda Silang (X), Multi-Silang &amp; Tulisan Tangan
            </div>
            <p className="text-sm text-slate-600 leading-relaxed">
              PG Tunggal membaca satu tanda silang/centang jelas, PG Kompleks membaca lebih dari satu pilihan (mis. A, C), sedangkan Benar/Salah, Menjodohkan, Isian, dan Uraian mentranskripsikan tulisan tangan siswa sesuai kunci template.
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
              04. Peran Admin &amp; Guru Korektor
            </div>
            <p className="text-sm text-slate-600 leading-relaxed">
              Setiap hasil koreksi tercatat atas nama Guru Korektor yang memindai. Admin dapat mengelola akun guru korektor serta melihat rekap nilai gabungan maupun per masing-masing guru.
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
              <li>Pastikan seluruh nomor soal dan kotak identitas siswa masuk ke dalam frame scan tanpa terpotong.</li>
              <li>Sesuaikan jumlah soal, opsi (A–C atau A–D), dan template jenjang SD/SMP sebelum memulai antrean batch.</li>
              <li>Pisahkan file per folder kelas (mis. 5A/, 8A/) atau isi kolom kelas sebelum mengunggah agar rekap langsung terkelompok rapi.</li>
            </ul>
          </div>
        </div>
      </section>
    </div>
  );
};
