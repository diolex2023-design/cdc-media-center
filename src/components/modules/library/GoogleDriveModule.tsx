import React, { useEffect, useState } from 'react';
import { CloudDownload, ExternalLink, FolderSync, Trash2 } from 'lucide-react';
import { apiFetch } from '../../../services/api';
import {
  DriveFileItem,
  deleteDriveFile,
  getDriveAccessToken,
  googleDriveSignIn,
  googleDriveSignOut,
  initDriveAuth,
  isGoogleDriveConfigured,
  listDriveFiles,
} from '../../../services/googleDrive';

export const GoogleDriveModule: React.FC = () => {
  const [driveUser, setDriveUser] = useState<string | null>(null);
  const [needsAuth, setNeedsAuth] = useState(true);
  const [files, setFiles] = useState<DriveFileItem[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [importingFileId, setImportingFileId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DriveFileItem | null>(null);

  useEffect(() => {
    const unsub = initDriveAuth(
      (user) => {
        setDriveUser(user.email || user.displayName || 'Google Drive');
        setNeedsAuth(false);
      },
      () => {
        setNeedsAuth(true);
      }
    );
    return () => unsub();
  }, []);

  const loadFiles = async (q = search) => {
    setLoading(true);
    setStatusMsg('');
    try {
      const list = await listDriveFiles(q);
      setFiles(list);
    } catch (err: any) {
      setStatusMsg(err.message || 'Error consultando Google Drive.');
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleLogin = async () => {
    setStatusMsg('');
    try {
      const res = await googleDriveSignIn();
      setDriveUser(res.user.email || res.user.displayName || 'Conectado');
      setNeedsAuth(false);
      await apiFetch('/api/drive/connections', {
        method: 'POST',
        body: JSON.stringify({ accountEmail: res.user.email || 'google-user' }),
      }).catch(() => {});
      await loadFiles('');
    } catch (err: any) {
      setStatusMsg(err.message || 'Inicio de sesión cancelado.');
    }
  };

  const importToLocal = async (file: DriveFileItem) => {
    const token = getDriveAccessToken();
    if (!token) {
      setNeedsAuth(true);
      return;
    }
    setImportingFileId(file.id);
    setStatusMsg(`Descargando y guardando "${file.name}"...`);
    try {
      const created = await apiFetch<{ cloud_fallback_mode?: string }>('/api/drive/cache', {
        method: 'POST',
        headers: { 'x-drive-token': token },
        body: JSON.stringify({
          fileId: file.id,
          name: file.name,
          mimeType: file.mimeType,
        }),
      });
      if (created?.cloud_fallback_mode === 'local_only') {
        setStatusMsg(`"${file.name}" supera 50 MB y quedó guardado listo en este navegador.`);
      } else {
        setStatusMsg(`"${file.name}" importado en la biblioteca y listo para usar sin conexión.`);
      }
    } catch (err: any) {
      if (err?.status === 401) {
        setNeedsAuth(true);
      }
      setStatusMsg(err.message || 'Error al importar archivo.');
    } finally {
      setImportingFileId(null);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await deleteDriveFile(deleteTarget.id);
      setFiles((prev) => prev.filter((f) => f.id !== deleteTarget.id));
      setStatusMsg(`"${deleteTarget.name}" eliminado de Google Drive.`);
    } catch (err: any) {
      setStatusMsg(err.message);
    } finally {
      setDeleteTarget(null);
    }
  };

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-[#1E2942] bg-[#0E1420] p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <FolderSync className="w-5 h-5 text-cyan-400" />
          <div>
            <h2 className="font-display text-base font-bold text-white">Google Drive — Sincronización de Medios</h2>
            <p className="text-xs text-slate-400">
              {driveUser && !needsAuth
                ? `Conectado como ${driveUser} · Importa imágenes, audios y videos para proyectar desde la nube y sin conexión.`
                : 'Conecta tu cuenta de Google Drive para explorar e importar archivos multimedia de Casa de Campeones.'}
            </p>
          </div>
        </div>

        {needsAuth ? (
          <button onClick={handleGoogleLogin} className="gsi-material-button">
            <div className="gsi-material-button-content-wrapper">
              <div className="gsi-material-button-icon">
                <svg viewBox="0 0 48 48" className="block w-full h-full">
                  <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                  <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                  <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                  <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                </svg>
              </div>
              <span className="gsi-material-button-contents">Iniciar sesión con Google</span>
            </div>
          </button>
        ) : (
          <button
            onClick={async () => {
              await googleDriveSignOut();
              setDriveUser(null);
              setNeedsAuth(true);
              setFiles([]);
            }}
            className="px-3.5 py-2 rounded-lg border border-[#1E2942] bg-[#151D2E] text-xs text-slate-200 hover:border-red-500/40"
          >
            Desconectar Drive
          </button>
        )}
      </div>

      {!isGoogleDriveConfigured() && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200 leading-relaxed">
          Google Drive no está configurado en este entorno. Define las variables{' '}
          <span className="font-mono-tabular">VITE_FIREBASE_API_KEY</span>,{' '}
          <span className="font-mono-tabular">VITE_FIREBASE_AUTH_DOMAIN</span>,{' '}
          <span className="font-mono-tabular">VITE_FIREBASE_PROJECT_ID</span> y{' '}
          <span className="font-mono-tabular">VITE_FIREBASE_APP_ID</span> en Vercel o en{' '}
          <span className="font-mono-tabular">firebase-applet-config.json</span>.
        </div>
      )}

      {statusMsg && (
        <div className="rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-4 py-2.5 text-xs text-cyan-200">
          {statusMsg}
        </div>
      )}

      {!needsAuth && (
        <div className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void loadFiles(search);
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar en Google Drive..."
              className="flex-1 rounded-lg border border-[#1E2942] bg-[#0E1420] px-3.5 py-2 text-xs text-white"
            />
            <button
              type="submit"
              disabled={loading}
              className="px-4 py-2 rounded-lg bg-cyan-500 text-slate-950 text-xs font-semibold hover:bg-cyan-400"
            >
              {loading ? 'Buscando...' : 'Buscar / Actualizar'}
            </button>
          </form>

          <div className="rounded-xl border border-[#1E2942] bg-[#0E1420] overflow-hidden">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#1E2942] text-slate-400">
                <tr>
                  <th className="py-3 px-4 font-medium">Archivo</th>
                  <th className="py-3 px-4 font-medium">Tipo</th>
                  <th className="py-3 px-4 font-medium text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E2942]">
                {files.map((f) => {
                  const isMedia =
                    f.mimeType.startsWith('image/') ||
                    f.mimeType.startsWith('audio/') ||
                    f.mimeType.startsWith('video/');
                  const isImportingThis = importingFileId === f.id;
                  return (
                    <tr key={f.id} className="hover:bg-[#151D2E]/50">
                      <td className="py-2.5 px-4 font-medium text-slate-100">{f.name}</td>
                      <td className="py-2.5 px-4 text-slate-400">{f.mimeType}</td>
                      <td className="py-2.5 px-4 text-right space-x-2">
                        {isMedia && (
                          <button
                            type="button"
                            disabled={importingFileId !== null}
                            onClick={() => void importToLocal(f)}
                            className="inline-flex items-center gap-1 rounded bg-cyan-500/15 border border-cyan-500/40 px-2.5 py-1 text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-50"
                          >
                            <CloudDownload className="w-3.5 h-3.5" />
                            {isImportingThis ? 'Importando...' : 'Guardar en Biblioteca'}
                          </button>
                        )}
                        {f.webViewLink && (
                          <a
                            href={f.webViewLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded border border-[#1E2942] px-2.5 py-1 text-slate-300 hover:text-white"
                          >
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                        <button
                          onClick={() => setDeleteTarget(f)}
                          className="inline-flex items-center rounded border border-red-500/30 p-1 text-red-300 hover:bg-red-500/15"
                          title="Eliminar de Google Drive"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {files.length === 0 && (
                  <tr>
                    <td colSpan={3} className="py-8 text-center text-slate-400">
                      Haz clic en "Buscar / Actualizar" para listar tus archivos de Google Drive.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-md rounded-xl border border-red-500/40 bg-[#0E1420] p-4 space-y-3">
            <h3 className="font-display text-lg font-bold text-white">Confirmar eliminación en Google Drive</h3>
            <p className="text-sm text-slate-300">
              ¿Estás seguro de que deseas eliminar permanentemente el archivo{' '}
              <strong className="text-white">{deleteTarget.name}</strong> de tu cuenta de Google Drive?
            </p>
            <div className="flex justify-end gap-3 pt-2">
              <button
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 rounded-lg border border-[#1E2942] text-xs font-medium text-slate-200 hover:bg-[#151D2E]"
              >
                Cancelar
              </button>
              <button
                onClick={() => void confirmDelete()}
                className="px-4 py-2 rounded-lg bg-red-600 text-xs font-semibold text-white hover:bg-red-500"
              >
                Confirmar y Eliminar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
