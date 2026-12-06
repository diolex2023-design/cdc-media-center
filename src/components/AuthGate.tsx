import React, { useState } from 'react';
import { Lock, ShieldCheck, UserPlus } from 'lucide-react';
import cdcLogo from '../assets/images/cdc_logo.png';
import { useAppTheme } from '../context/ThemeContext';
import { apiFetch, setAuthToken } from '../services/api';
import { getSurfaceHref } from '../utils/surfaceRoute';
import type { UserSessionInfo } from '../../shared/types';

interface AuthGateProps {
  needsBootstrap: boolean;
  churchName: string;
  backendUnavailable?: boolean;
  standaloneMode?: boolean;
  onAuthenticated: (user: UserSessionInfo) => void;
}

export const AuthGate: React.FC<AuthGateProps> = ({
  needsBootstrap,
  churchName,
  backendUnavailable = false,
  standaloneMode = false,
  onAuthenticated,
}) => {
  const { isMinimalist, isColorful } = useAppTheme();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const isRegistering = !needsBootstrap && mode === 'register';
  const showNameField = needsBootstrap || isRegistering;

  const switchMode = (nextMode: 'login' | 'register') => {
    setMode(nextMode);
    setError('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (isRegistering && password !== confirmPassword) {
      setError('Las contraseñas no coinciden.');
      return;
    }

    setLoading(true);
    try {
      const endpoint = needsBootstrap
        ? '/api/auth/bootstrap'
        : isRegistering
        ? '/api/auth/register'
        : '/api/auth/login';
      const payload = showNameField ? { email, displayName, password } : { email, password };
      const res = await apiFetch<{ token: string; user: UserSessionInfo }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err: any) {
      if (err?.status === 404) {
        setError(
          'No se encontró el servidor backend (/api/auth 404). Verifica que el servidor Node.js esté activo o revisa VITE_API_BASE_URL.'
        );
      } else {
        setError(
          err.message ||
            (isRegistering ? 'No se pudo registrar el nuevo usuario.' : 'No se pudo iniciar sesión.')
        );
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#070B12] text-slate-100 flex items-center justify-center p-6">
      <div className="w-full max-w-md rounded-xl border border-[#1E2942] bg-[#0E1420] p-8 space-y-6">
        <div className="space-y-2">
          <div className="flex items-center gap-3">
            <div
              className={`w-12 h-11 rounded-lg border bg-[#F4F6FA] p-1 flex items-center justify-center shrink-0 overflow-hidden ${
                isMinimalist
                  ? 'border-[#323A4A]'
                  : isColorful
                  ? 'border-[#3B4D8C]'
                  : 'border-[#1A4F8B]'
              }`}
            >
              <img src={cdcLogo} alt={`Logo ${churchName}`} className="w-full h-full object-contain" />
            </div>
            <div>
              <h1 className="font-display text-xl font-bold text-white">CDC Media Center</h1>
              <p className="text-xs text-slate-400">{churchName} · Consola Audiovisual</p>
            </div>
          </div>

          {!needsBootstrap && (
            <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-[#1E2942] bg-[#070B12] p-1 mt-3">
              <button
                type="button"
                onClick={() => switchMode('login')}
                className={`inline-flex items-center justify-center gap-1.5 rounded-md py-2 text-xs font-semibold transition-colors ${
                  mode === 'login'
                    ? 'bg-cyan-500 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Lock className="w-3.5 h-3.5" />
                Iniciar sesión
              </button>
              <button
                type="button"
                onClick={() => switchMode('register')}
                className={`inline-flex items-center justify-center gap-1.5 rounded-md py-2 text-xs font-semibold transition-colors ${
                  mode === 'register'
                    ? 'bg-cyan-500 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <UserPlus className="w-3.5 h-3.5" />
                Nuevo usuario
              </button>
            </div>
          )}

          <p className="text-sm text-slate-300 pt-2 leading-relaxed">
            {needsBootstrap
              ? standaloneMode
                ? 'Configuración inicial en modo web autónomo. Crea la cuenta de Administrador para desbloquear la consola, bibliotecas y proyección en vivo en este navegador.'
                : 'Configuración inicial del servidor local. Registra la primera cuenta de Administrador total para proteger la consola y habilitar los controles en vivo.'
              : isRegistering
              ? 'Crea una cuenta nueva para ingresar a la consola. Se asignará el perfil inicial de Colaborador.'
              : 'Inicia sesión con tu cuenta individual para acceder según tus privilegios de ministerio.'}
          </p>
        </div>

        {standaloneMode && !backendUnavailable && !error && (
          <div className="rounded-lg border border-cyan-500/35 bg-cyan-500/10 px-4 py-2.5 text-xs text-cyan-200 leading-relaxed">
            Modo Web Autónomo activo (Vercel): biblioteca y eventos guardados localmente en este navegador, con Proyección, OBS y Tarima sincronizadas entre ventanas.
          </div>
        )}

        {backendUnavailable && !error && (
          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200 leading-relaxed">
            No se pudo conectar al servidor configurado en <span className="font-mono-tabular">VITE_API_BASE_URL</span>. Verifica que el servidor Node.js esté activo.
          </div>
        )}

        {error && (
          <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-2.5 text-xs text-red-200 leading-relaxed">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {showNameField && (
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-300">Nombre completo</label>
              <input
                type="text"
                required
                minLength={2}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder={needsBootstrap ? 'Ej. Director Multimedia' : 'Ej. Juan Pérez'}
                className="w-full rounded-lg border border-[#1E2942] bg-[#070B12] px-3.5 py-2.5 text-sm text-white focus:border-cyan-500 focus:outline-none"
              />
            </div>
          )}

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-300">Correo electrónico</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="operador@casadecampeones.org"
              className="w-full rounded-lg border border-[#1E2942] bg-[#070B12] px-3.5 py-2.5 text-sm text-white focus:border-cyan-500 focus:outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-300">Contraseña</label>
            <input
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Mínimo 6 caracteres"
              className="w-full rounded-lg border border-[#1E2942] bg-[#070B12] px-3.5 py-2.5 text-sm text-white focus:border-cyan-500 focus:outline-none"
            />
          </div>

          {isRegistering && (
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-300">Confirmar contraseña</label>
              <input
                type="password"
                required
                minLength={6}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Repite tu contraseña"
                className="w-full rounded-lg border border-[#1E2942] bg-[#070B12] px-3.5 py-2.5 text-sm text-white focus:border-cyan-500 focus:outline-none"
              />
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-lg py-2.5 text-sm font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-60 transition-colors"
          >
            {loading
              ? isRegistering
                ? 'Creando cuenta...'
                : 'Verificando...'
              : needsBootstrap
              ? 'Crear Administrador y Entrar'
              : isRegistering
              ? 'Crear Nuevo Usuario y Entrar'
              : 'Iniciar Sesión'}
          </button>
        </form>

        <div className="border-t border-[#1E2942] pt-4 flex items-center justify-between text-xs text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            Sesión segura local
          </span>
          <div className="flex items-center gap-3">
            <a href={getSurfaceHref('projection')} target="_blank" rel="noopener noreferrer" className="hover:text-cyan-300">
              Proyección
            </a>
            <a href={getSurfaceHref('stage')} target="_blank" rel="noopener noreferrer" className="hover:text-cyan-300">
              Tarima
            </a>
          </div>
        </div>
      </div>
    </div>
  );
};
