import React, { useRef, useState } from 'react';
import { FileUp, Loader2, Upload, X } from 'lucide-react';
import { apiFetch, resolveRuntimeDataMode } from '../../services/api';
import { importPresentationInBrowser } from '../../services/browserPresentationImporter';

interface ImportDeckModalProps {
  open: boolean;
  targetPresentationId?: string;
  targetPresentationTitle?: string;
  onClose: () => void;
  onImported: (presentation: any) => void;
}

export const ImportDeckModal: React.FC<ImportDeckModalProps> = ({
  open,
  targetPresentationId,
  targetPresentationTitle,
  onClose,
  onImported,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [customTitle, setCustomTitle] = useState('');
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [error, setError] = useState('');

  if (!open) return null;

  const pickFile = (file: File | null) => {
    setError('');
    if (!file) return;
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    if (!['pdf', 'pptx', 'ppt'].includes(ext)) {
      setError('Formato no admitido. Selecciona un archivo .pdf, .pptx o .ppt.');
      return;
    }
    setSelectedFile(file);
    if (!customTitle.trim() && !targetPresentationId) {
      setCustomTitle(file.name.replace(/\.[^.]+$/, ''));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile) {
      setError('Selecciona un archivo PDF o PowerPoint primero.');
      return;
    }
    const ext = selectedFile.name.split('.').pop()?.toLowerCase() || '';
    setUploading(true);
    setError('');
    setProgressText('Preparando archivo de presentación...');
    try {
      const mode = await resolveRuntimeDataMode();
      let res: any;

      if (mode === 'server') {
        setProgressText('Convirtiendo diapositivas en imágenes de alta resolución para proyección...');
        const fd = new FormData();
        fd.append('file', selectedFile);
        if (customTitle.trim() && !targetPresentationId) {
          fd.append('title', customTitle.trim());
        }
        if (targetPresentationId) {
          fd.append('presentationId', targetPresentationId);
        }
        res = await apiFetch('/api/presentations/import', {
          method: 'POST',
          body: fd,
        });
      } else {
        if (ext === 'pdf') {
          throw new Error(
            'En modo Nube o Offline importa archivos .pptx o .ppt directamente (PDF requiere servidor local).'
          );
        }
        const imported = await importPresentationInBrowser(selectedFile, {
          title: customTitle.trim() && !targetPresentationId ? customTitle.trim() : undefined,
          onProgress: ({ stage, current, total }) => {
            if (stage === 'parsing') {
              setProgressText(`Leyendo diseño fiel · lámina ${current} de ${total}...`);
            } else {
              setProgressText(`Renderizando diapositiva ${current} de ${total} para proyección...`);
            }
          },
        });
        setProgressText(`Guardando ${imported.slides.length} diapositivas...`);
        res = await apiFetch('/api/presentations/import', {
          method: 'POST',
          body: JSON.stringify({
            title: customTitle.trim() && !targetPresentationId ? customTitle.trim() : imported.title,
            presentationId: targetPresentationId || undefined,
            description: imported.description,
            aspectRatio: imported.aspectRatio,
            sourceFormat: imported.sourceFormat,
            slides: imported.slides,
          }),
        });
      }

      setSelectedFile(null);
      setCustomTitle('');
      setProgressText('');
      await Promise.resolve(onImported(res));
      onClose();
    } catch (err: any) {
      setError(err?.message || 'No se pudo convertir el archivo. Verifica el formato e intenta de nuevo.');
    } finally {
      setUploading(false);
      setProgressText('');
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-xl border border-[#1E2942] bg-[#0E1420] p-6 space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="font-display text-lg font-bold text-white">
              {targetPresentationId
                ? `Agregar láminas a "${targetPresentationTitle || 'Presentación'}"`
                : 'Importar Presentación (PowerPoint / PDF)'}
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Conserva fondos, imágenes, colores y textos exactos listos para proyectar.
            </p>
          </div>
          <button
            type="button"
            disabled={uploading}
            onClick={onClose}
            className="p-1.5 rounded-lg border border-[#1E2942] text-slate-400 hover:text-white disabled:opacity-50"
            aria-label="Cerrar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {!targetPresentationId && (
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Nombre de la presentación
              </label>
              <input
                type="text"
                value={customTitle}
                onChange={(e) => setCustomTitle(e.target.value)}
                placeholder="Ej: Serie La Fe · Domingo"
                disabled={uploading}
                className="w-full rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
              />
            </div>
          )}

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              pickFile(e.dataTransfer.files?.[0] || null);
            }}
            onClick={() => !uploading && inputRef.current?.click()}
            className={`cursor-pointer rounded-xl border-2 border-dashed p-6 text-center transition-colors ${
              dragging
                ? 'border-cyan-400 bg-cyan-500/10'
                : selectedFile
                ? 'border-cyan-500/60 bg-[#070B12]'
                : 'border-[#1E2942] bg-[#070B12] hover:border-cyan-500/40'
            }`}
          >
            <input
              ref={inputRef}
              type="file"
              accept=".pdf,.pptx,.ppt,application/pdf,application/vnd.openxmlformats-officedocument.presentationml.presentation,application/vnd.ms-powerpoint"
              className="hidden"
              onChange={(e) => pickFile(e.target.files?.[0] || null)}
            />
            <div className="flex flex-col items-center gap-2">
              {uploading ? (
                <Loader2 className="w-8 h-8 text-cyan-400 animate-spin" />
              ) : (
                <FileUp className="w-8 h-8 text-cyan-400" />
              )}
              {selectedFile ? (
                <>
                  <div className="text-sm font-semibold text-white truncate max-w-full">
                    {selectedFile.name}
                  </div>
                  <div className="text-xs text-slate-400 font-mono tabular-nums">
                    {(selectedFile.size / (1024 * 1024)).toFixed(2)} MB · Haz clic para cambiar archivo
                  </div>
                </>
              ) : (
                <>
                  <div className="text-sm font-semibold text-white">
                    Arrastra tu archivo aquí o haz clic para examinar
                  </div>
                  <div className="text-xs text-slate-400">
                    Formatos compatibles: PowerPoint (.pptx / .ppt) y PDF (.pdf)
                  </div>
                </>
              )}
            </div>
          </div>

          {uploading && (
            <div className="rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3.5 py-2.5 text-xs text-cyan-200 flex items-center gap-2.5 tabular-nums">
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              <span>{progressText || 'Convirtiendo diapositivas en imágenes de alta resolución...'}</span>
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-red-500/50 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={uploading}
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-[#1E2942] text-xs font-semibold text-slate-300 hover:text-white disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={uploading || !selectedFile}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-cyan-500 text-slate-950 text-xs font-semibold hover:bg-cyan-400 disabled:opacity-50"
            >
              {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
              {uploading ? 'Importando...' : 'Importar Diapositivas'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
