import React, { useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  FileText,
  Image as ImageIcon,
  Loader2,
  Plus,
  RotateCcw,
  RotateCw,
  Trash2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type { BatchQueueItem, GradeResult } from "../types/grading";

interface SheetInspectorProps {
  queue: BatchQueueItem[];
  selectedItemId: string | null;
  resultsById: Map<string, GradeResult>;
  onAddFiles: (files: FileList | File[]) => void;
  onSelectQueueItem: (id: string) => void;
  onRemoveQueueItem: (id: string) => void;
  onClearQueue: () => void;
  onLoadSampleSheet?: () => void;
  isBatchRunning: boolean;
  readOnlyQueue?: boolean;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const SheetInspector: React.FC<SheetInspectorProps> = ({
  queue,
  selectedItemId,
  resultsById,
  onAddFiles,
  onSelectQueueItem,
  onRemoveQueueItem,
  onClearQueue,
  onLoadSampleSheet,
  isBatchRunning,
  readOnlyQueue = false,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [imgError, setImgError] = useState(false);

  const selectedItem =
    queue.find((q) => q.id === selectedItemId) ?? queue[0] ?? null;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      setZoom(1);
      setRotation(0);
      setImgError(false);
      onAddFiles(e.target.files);
    }
    e.target.value = "";
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (isBatchRunning) return;
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      setZoom(1);
      setRotation(0);
      setImgError(false);
      onAddFiles(e.dataTransfer.files);
    }
  };

  const isPdf = selectedItem?.file.type === "application/pdf";
  const doneCount = queue.filter((q) => q.status === "done").length;

  return (
    <div className="space-y-4">
      <section className="bg-white border border-slate-200 rounded-xl flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900 truncate">
              Lembar Jawaban Siswa
            </h2>
            <p className="text-xs text-slate-500 truncate mt-0.5">
              {selectedItem
                ? `${selectedItem.fileName} · ${formatBytes(selectedItem.fileSize)}`
                : "Pilih 1 atau banyak gambar hasil scan Epson (JPG, PNG, WEBP, PDF)"}
            </p>
          </div>

          <input
            ref={inputRef}
            type="file"
            multiple
            accept="image/png,image/jpeg,image/webp,image/heic,application/pdf"
            onChange={handleFileChange}
            className="hidden"
            aria-label="Pilih satu atau beberapa file lembar jawaban"
          />

          {queue.length > 0 && !readOnlyQueue && (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={isBatchRunning}
                onClick={() => inputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                Tambah File
              </button>
              <button
                type="button"
                disabled={isBatchRunning}
                onClick={onClearQueue}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-500 hover:text-red-700 hover:bg-red-50 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                Kosongkan
              </button>
            </div>
          )}
        </div>

        {!selectedItem ? (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              if (!isBatchRunning) setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            className={`m-5 border-2 border-dashed rounded-xl p-8 text-center transition-colors flex flex-col items-center justify-center min-h-[340px] ${
              isDragging
                ? "border-blue-600 bg-blue-50/50"
                : "border-slate-300 bg-slate-50/60 hover:border-slate-400"
            }`}
          >
            <div className="w-12 h-12 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-blue-700 mb-4">
              <Upload className="w-5 h-5" aria-hidden="true" />
            </div>
            <h3 className="text-base font-semibold text-slate-900 mb-1.5">
              Unggah Batch Lembar Jawaban (1 File = 1 Siswa)
            </h3>
            <p className="text-sm text-slate-600 max-w-sm leading-relaxed mb-6">
              Pilih banyak gambar output scan Epson sekaligus atau tarik langsung ke sini. Sistem akan mengantrekan dan mengoreksi secara berurutan 1 per 1.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                className="px-4 py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
              >
                Pilih Banyak File Scan
              </button>
              {onLoadSampleSheet && (
                <button
                  type="button"
                  onClick={onLoadSampleSheet}
                  className="px-3.5 py-2.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  Muat Lembar Template SMP
                </button>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-4">
              File diurutkan otomatis sesuai nomor urut nama file (contoh: scan001.jpg, scan002.jpg)
            </p>
          </div>
        ) : (
          <div className="flex flex-col flex-1">
            {!isPdf && (
              <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3">
                <div className="flex items-center gap-1.5 text-xs text-slate-600">
                  <ImageIcon className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                  <span>Inspeksi Visual</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-slate-800">{Math.round(zoom * 100)}%</span>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))
                    }
                    aria-label="Perkecil gambar"
                    className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-200/70 rounded-md transition-colors"
                  >
                    <ZoomOut className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))
                    }
                    aria-label="Perbesar gambar"
                    className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-200/70 rounded-md transition-colors"
                  >
                    <ZoomIn className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setRotation((r) => (r + 90) % 360)}
                    aria-label="Putar gambar 90 derajat"
                    className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-200/70 rounded-md transition-colors"
                  >
                    <RotateCw className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setZoom(1);
                      setRotation(0);
                    }}
                    aria-label="Reset tampilan gambar"
                    className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-200/70 rounded-md transition-colors"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            <div
              onDragOver={(e) => {
                e.preventDefault();
                if (!isBatchRunning && !readOnlyQueue) setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={readOnlyQueue ? undefined : handleDrop}
              className={`bg-slate-100/80 overflow-auto h-[420px] flex items-center justify-center p-4 ${
                isDragging ? "ring-2 ring-inset ring-blue-600 bg-blue-50/40" : ""
              }`}
            >
              {isPdf ? (
                <div className="w-full h-full flex flex-col">
                  <div className="flex items-center gap-2 text-xs text-slate-600 mb-2">
                    <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Pratinjau Dokumen PDF</span>
                  </div>
                  <iframe
                    src={selectedItem.previewUrl}
                    title={`Pratinjau ${selectedItem.fileName}`}
                    className="w-full flex-1 rounded-lg border border-slate-200 bg-white"
                  />
                </div>
              ) : imgError ? (
                <div className="text-center p-8 bg-white border border-slate-200 rounded-lg max-w-xs">
                  <ImageIcon className="w-8 h-8 text-slate-400 mx-auto mb-2" aria-hidden="true" />
                  <p className="text-sm font-medium text-slate-800">
                    Pratinjau gambar tidak dapat ditampilkan
                  </p>
                  <p className="text-xs text-slate-500 mt-1">
                    File tetap siap diproses oleh sistem koreksi.
                  </p>
                </div>
              ) : (
                <div className="overflow-auto w-full h-full flex items-center justify-center">
                  <img
                    src={selectedItem.previewUrl}
                    alt={`Lembar jawaban siswa: ${selectedItem.fileName}`}
                    referrerPolicy="no-referrer"
                    onError={() => setImgError(true)}
                    style={{
                      transform: `scale(${zoom}) rotate(${rotation}deg)`,
                      transformOrigin: "center center",
                    }}
                    className="max-w-full max-h-full object-contain transition-transform duration-150 select-none rounded shadow-sm bg-white"
                  />
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Batch Queue List */}
      {queue.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-3">
            <div className="text-xs font-semibold text-slate-900">
              Antrean Lembar ({queue.length} file)
            </div>
            <div className="text-xs font-mono text-slate-500">
              {doneCount}/{queue.length} selesai
            </div>
          </div>
          <div className="max-h-64 overflow-y-auto divide-y divide-slate-100">
            {queue.map((item, idx) => {
              const isSelected = selectedItem?.id === item.id;
              const linkedResult = item.resultId
                ? resultsById.get(item.resultId)
                : undefined;

              return (
                <div
                  key={item.id}
                  className={`flex items-center justify-between gap-2 px-4 py-2.5 text-xs transition-colors ${
                    isSelected ? "bg-blue-50/70" : "hover:bg-slate-50"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setZoom(1);
                      setRotation(0);
                      setImgError(false);
                      onSelectQueueItem(item.id);
                    }}
                    className="flex items-center gap-2.5 min-w-0 flex-1 text-left"
                  >
                    <span className="font-mono text-slate-400 w-5 shrink-0">
                      {idx + 1}.
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="font-medium text-slate-800 truncate">
                        {linkedResult && linkedResult.identitas.nama !== "[Perlu Cek]"
                          ? `${linkedResult.identitas.nama} (${item.fileName})`
                          : item.fileName}
                      </div>
                      <div className="text-[11px] text-slate-500 flex items-center gap-1.5 mt-0.5">
                        {item.status === "queued" && (
                          <>
                            <Clock className="w-3 h-3 text-slate-400 shrink-0" aria-hidden="true" />
                            <span>Menunggu antrean</span>
                          </>
                        )}
                        {item.status === "processing" && (
                          <>
                            <Loader2 className="w-3 h-3 text-blue-700 animate-spin shrink-0" aria-hidden="true" />
                            <span className="text-blue-700 font-medium">
                              Sedang dikoreksi...
                            </span>
                          </>
                        )}
                        {item.status === "done" && linkedResult && (
                          <>
                            <CheckCircle2 className="w-3 h-3 text-emerald-700 shrink-0" aria-hidden="true" />
                            <span className="text-emerald-700 font-medium">
                              Selesai · Skor{" "}
                              <span className="font-mono">
                                {linkedResult.summary.totalSkor}/{linkedResult.summary.maxSkor}
                              </span>
                              {linkedResult.summary.ambigu > 0 && (
                                <span className="text-amber-700">
                                  {" "}
                                  · {linkedResult.summary.ambigu} ambigu
                                </span>
                              )}
                            </span>
                          </>
                        )}
                        {item.status === "error" && (
                          <>
                            <AlertCircle className="w-3 h-3 text-red-700 shrink-0" aria-hidden="true" />
                            <span className="text-red-700 truncate">
                              {item.errorMsg || "Gagal diproses"}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </button>

                  {!readOnlyQueue && (
                    <button
                      type="button"
                      disabled={item.status === "processing"}
                      onClick={() => onRemoveQueueItem(item.id)}
                      aria-label={`Hapus ${item.fileName} dari antrean`}
                      className="p-1 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded transition-colors shrink-0 disabled:opacity-30"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};
