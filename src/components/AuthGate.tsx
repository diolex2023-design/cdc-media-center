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
  cloudMode?: boolean;
  onAuthenticated: (user: UserSessionInfo) => void;
}

export const AuthGate: React.FC<AuthGateProps> = ({
  needsBootstrap,
  churchName,
  backendUnavailable = false,
  standaloneMode = false,
  cloudMode = false,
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
  const [showDevPin, setShowDevPin] = useState(false);
  const [devPin, setDevPin] = useState('');

  const isRegistering = !needsBootstrap && mode === 'register';
  const showNameField = needsBootstrap || isRegistering;

  const switchMode = (nextMode: 'login' | 'register') => {
    setMode(nextMode);
    setError('');
  };

  const handleDevPinLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: UserSessionInfo }>('/api/auth/dev-pin', {
        method: 'POST',
        body: JSON.stringify({ pin: devPin }),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err: any) {
      setError(err?.message || 'PIN de soporte técnico inválido.');
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: UserSessionInfo }>('/api/auth/google', {
        method: 'POST',
      });
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err: any) {
      setError(err?.message || 'No se pudo iniciar sesión con Google.');
    } finally {
      setLoading(false);
    }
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

          {!cloudMode && !needsBootstrap && (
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
            {cloudMode
              ? 'Inicia sesión con tu cuenta de Google desde cualquier navegador o dispositivo. Todos tus eventos, canciones, presentaciones y proyección se sincronizan en la nube.'
              : needsBootstrap
              ? standaloneMode
                ? 'Configuración inicial en modo web autónomo. Crea la cuenta de Administrador para desbloquear la consola, bibliotecas y proyección en vivo en este navegador.'
                : 'Configuración inicial del servidor local. Registra la primera cuenta de Administrador total para proteger la consola y habilitar los controles en vivo.'
              : isRegistering
              ? 'Crea una cuenta nueva para ingresar a la consola. Se asignará el perfil inicial de Colaborador.'
              : 'Inicia sesión con tu cuenta individual para acceder según tus privilegios de ministerio.'}
          </p>
        </div>

        {cloudMode && !error && (
          <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200 leading-relaxed">
            Nube Compartida activa (Firebase): los usuarios, roles, biblioteca y proyección en vivo funcionan en cualquier navegador y equipo.
          </div>
        )}

        {standaloneMode && !cloudMode && !backendUnavailable && !error && (
          <div className="rounded-lg border border-cyan-500/35 bg-cyan-500/10 px-4 py-2.5 text-xs text-cyan-200 leading-relaxed">
            Modo Web Autónomo activo (Vercel): biblioteca y eventos guardados localmente en este navegador, con Proyección, OBS y Tarima sincronizadas entre ventanas.
          </div>
        )}

        {backendUnavailable && !cloudMode && !standaloneMode && !error && (
          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200 leading-relaxed">
            No se pudo conectar al servidor configurado en <span className="font-mono-tabular">VITE_API_BASE_URL</span>. Verifica que el servidor Node.js esté activo.
          </div>
        )}

        {error && (
          <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-2.5 text-xs text-red-200 leading-relaxed">
            {error}
          </div>
        )}

        {cloudMode ? (
          <div className="space-y-3">
            <button
              type="button"
              disabled={loading}
              onClick={handleGoogleSignIn}
              className="w-full inline-flex items-center justify-center gap-2.5 rounded-lg py-3 px-4 text-sm font-semibold bg-white text-slate-900 hover:bg-slate-100 disabled:opacity-60 transition-colors"
            >
              <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#EA4335"
                  d="M12 10.2v3.9h5.5c-.2 1.3-1.5 3.9-5.5 3.9-3.3 0-6-2.7-6-6s2.7-6 6-6c1.9 0 3.2.8 3.9 1.5l2.7-2.6C16.9 3.3 14.7 2.4 12 2.4 6.7 2.4 2.4 6.7 2.4 12s4.3 9.6 9.6 9.6c5.5 0 9.2-3.9 9.2-9.4 0-.6-.1-1.1-.2-1.6H12z"
                />
                <path
                  fill="#34A853"
                  d="M3.5 7.4l3.2 2.4C7.6 7.5 9.6 6 12 6c1.9 0 3.2.8 3.9 1.5l2.7-2.6C16.9 3.3 14.7 2.4 12 2.4c-3.7 0-6.9 2.1-8.5 5z"
                />
                <path
                  fill="#FBBC05"
                  d="M12 21.6c2.6 0 4.8-.9 6.4-2.4l-3-2.4c-.8.6-1.9 1-3.4 1-2.6 0-4.8-1.7-5.6-4.1l-3.2 2.5c1.6 3.2 4.9 5.4 8.8 5.4z"
                />
                <path
                  fill="#4285F4"
                  d="M21.2 12.2c0-.6-.1-1.1-.2-1.6H12v3.9h5.5c-.3 1.4-1.1 2.5-2.1 3.3l3 2.4c1.8-1.6 2.8-4.1 2.8-8z"
                />
              </svg>
              {loading ? 'Conectando con Google...' : 'Entrar con Google'}
            </button>
            <p className="text-[11px] text-slate-400 text-center leading-relaxed">
              Los nuevos integrantes entran como Colaborador y un Administrador puede asignarles permisos desde Configuración → Usuarios.
            </p>
          </div>
        ) : (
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
        )}

        <div className="border-t border-[#1E2942] pt-4">
          {!showDevPin ? (
            <button
              type="button"
              onClick={() => setShowDevPin(true)}
              className="w-full text-center text-xs text-cyan-400 hover:text-cyan-300 font-medium py-1 transition-colors"
            >
              🛠️ Acceso Rápido Desarrollador / Soporte (PIN)
            </button>
          ) : (
            <form onSubmit={handleDevPinLogin} className="space-y-3 bg-[#151D2E] p-3.5 rounded-lg border border-cyan-500/35">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-cyan-300">Soporte Técnico / Desarrollador (PIN)</span>
                <button
                  type="button"
                  onClick={() => setShowDevPin(false)}
                  className="text-xs text-slate-400 hover:text-white"
                >
                  Cancelar
                </button>
              </div>
              <p className="text-[11px] text-slate-400">
                Ingresa sin correo utilizando el PIN de administrador (ej. <span className="font-mono text-cyan-200">7777</span>).
              </p>
              <div className="flex gap-2">
                <input
                  type="password"
                  required
                  value={devPin}
                  onChange={(e) => setDevPin(e.target.value)}
                  placeholder="PIN (ej. 7777)"
                  className="flex-1 rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 text-sm text-white focus:border-cyan-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={loading}
                  className="rounded-lg px-3 py-2 text-xs font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-60 transition-colors shrink-0"
                >
                  {loading ? 'Entrando...' : 'Entrar'}
                </button>
              </div>
            </form>
          )}
        </div>

        <div className="border-t border-[#1E2942] pt-4 flex items-center justify-between text-xs text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            {cloudMode ? 'Sesión segura Firebase' : 'Sesión segura local'}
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
