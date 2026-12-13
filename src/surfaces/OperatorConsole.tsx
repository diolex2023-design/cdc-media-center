import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Calendar,
  Cloud,
  FileSliders,
  FolderOpen,
  FolderSync,
  Home,
  Image as ImageIcon,
  LogOut,
  Maximize2,
  Menu,
  Minimize2,
  Monitor,
  Music,
  Pin,
  PinOff,
  Radio,
  Settings,
  Shield,
  Sliders,
  Tv,
  Users,
  Video,
  Wifi,
  WifiOff,
  X,
  Youtube,
} from 'lucide-react';
import { apiFetch, isCloudModeEnabled, setAuthToken } from '../services/api';
import { isCloudFirestoreConfigured } from '../services/firebaseClient';
import { maybeRunLightweightOfflineSyncOnStartup } from '../services/offlineSyncManager';
import { useAppTheme } from '../context/ThemeContext';
import { useMediaSocket } from '../hooks/useMediaSocket';
import { useConsoleAudio } from '../hooks/useConsoleAudio';
import { AuthGate } from '../components/AuthGate';
import { DualAudioMixer } from '../components/DualAudioMixer';
import { PWAInstallButton } from '../components/PWAInstallButton';
import { HomeSurface } from './HomeSurface';
import { loadSidebarPinnedPreference, saveSidebarPinnedPreference } from './sidebarPreferences';
import { userHasPermission } from '../../shared/permissions';
import type { AppModule, UserSessionInfo } from '../../shared/types';

const DashboardModule = lazy(() =>
  import('../components/modules/live/DashboardModule').then((m) => ({ default: m.DashboardModule }))
);
const ProjectionControlModule = lazy(() =>
  import('../components/modules/live/ProjectionControlModule').then((m) => ({
    default: m.ProjectionControlModule,
  }))
);
const ObsStudioModule = lazy(() =>
  import('../components/modules/live/ObsStudioModule').then((m) => ({ default: m.ObsStudioModule }))
);
const StageControlModule = lazy(() =>
  import('../components/modules/live/StageControlModule').then((m) => ({ default: m.StageControlModule }))
);
const SongsModule = lazy(() =>
  import('../components/modules/library/SongsModule').then((m) => ({ default: m.SongsModule }))
);
const BiblesModule = lazy(() =>
  import('../components/modules/library/BiblesModule').then((m) => ({ default: m.BiblesModule }))
);
const PresentationsModule = lazy(() =>
  import('../components/modules/library/PresentationsModule').then((m) => ({
    default: m.PresentationsModule,
  }))
);
const MediaGalleryModule = lazy(() =>
  import('../components/modules/library/MediaGalleryModule').then((m) => ({ default: m.MediaGalleryModule }))
);
const YouTubeModule = lazy(() =>
  import('../components/modules/library/YouTubeModule').then((m) => ({ default: m.YouTubeModule }))
);
const GoogleDriveModule = lazy(() =>
  import('../components/modules/library/GoogleDriveModule').then((m) => ({ default: m.GoogleDriveModule }))
);
const EventsModule = lazy(() =>
  import('../components/modules/AdminModules').then((m) => ({ default: m.EventsModule }))
);
const MinistriesModule = lazy(() =>
  import('../components/modules/AdminModules').then((m) => ({ default: m.MinistriesModule }))
);
const UsersModule = lazy(() =>
  import('../components/modules/AdminModules').then((m) => ({ default: m.UsersModule }))
);
const RolesModule = lazy(() =>
  import('../components/modules/AdminModules').then((m) => ({ default: m.RolesModule }))
);
const SyncModule = lazy(() =>
  import('../components/modules/AdminModules').then((m) => ({ default: m.SyncModule }))
);
const SettingsAuditModule = lazy(() =>
  import('../components/modules/AdminModules').then((m) => ({ default: m.SettingsAuditModule }))
);

type SidebarSectionKey =
  | 'dashboard'
  | 'control'
  | 'songs'
  | 'presentations'
  | 'multimedia'
  | 'planning'
  | 'stage'
  | 'obs'
  | 'settings';

interface SubTabDef {
  id: string;
  label: string;
  permModule: AppModule;
  section: SidebarSectionKey;
  icon: React.FC<{ className?: string }>;
}

const SUB_TABS: SubTabDef[] = [
  { id: 'dashboard', label: 'Resumen', permModule: 'dashboard', section: 'dashboard', icon: Home },
  { id: 'projection', label: 'Control en vivo', permModule: 'projection', section: 'control', icon: Radio },
  { id: 'songs', label: 'Canciones', permModule: 'songs', section: 'songs', icon: Music },
  { id: 'presentations', label: 'Presentaciones', permModule: 'presentations', section: 'presentations', icon: FileSliders },
  { id: 'bibles', label: 'Biblias', permModule: 'bibles', section: 'multimedia', icon: BookOpen },
  { id: 'images', label: 'Imágenes y Fondos', permModule: 'images', section: 'multimedia', icon: ImageIcon },
  { id: 'videos', label: 'Videos', permModule: 'videos', section: 'multimedia', icon: Video },
  { id: 'youtube', label: 'YouTube', permModule: 'youtube', section: 'multimedia', icon: Youtube },
  { id: 'drive', label: 'Google Drive', permModule: 'drive', section: 'multimedia', icon: FolderSync },
  { id: 'events', label: 'Eventos y Servicios', permModule: 'events', section: 'planning', icon: Calendar },
  { id: 'ministries', label: 'Ministerios', permModule: 'ministries', section: 'planning', icon: Sliders },
  { id: 'stage', label: 'Tarima', permModule: 'stage', section: 'stage', icon: Monitor },
  { id: 'obs', label: 'Transmisión OBS', permModule: 'obs', section: 'obs', icon: Tv },
  { id: 'settings', label: 'General y Auditoría', permModule: 'settings', section: 'settings', icon: Settings },
  { id: 'users', label: 'Usuarios', permModule: 'users', section: 'settings', icon: Users },
  { id: 'roles', label: 'Roles y Privilegios', permModule: 'roles', section: 'settings', icon: Shield },
  { id: 'sync', label: 'Sincronización y Respaldo', permModule: 'sync', section: 'settings', icon: Cloud },
];

const SIDEBAR_ITEMS: Array<{
  key: SidebarSectionKey;
  label: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { key: 'dashboard', label: 'Resumen', icon: Home },
  { key: 'control', label: 'Control en vivo', icon: Radio },
  { key: 'songs', label: 'Canciones', icon: Music },
  { key: 'presentations', label: 'Presentaciones', icon: FileSliders },
  { key: 'multimedia', label: 'Biblioteca multimedia', icon: FolderOpen },
  { key: 'planning', label: 'Planificación', icon: Calendar },
  { key: 'stage', label: 'Tarima', icon: Monitor },
  { key: 'obs', label: 'Transmisión OBS', icon: Tv },
  { key: 'settings', label: 'Configuración', icon: Settings },
];

export const OperatorConsole: React.FC = () => {
  const [bootstrapInfo, setBootstrapInfo] = useState<{
    loaded: boolean;
    needsBootstrap: boolean;
    churchName: string;
    backendUnavailable: boolean;
    standaloneMode: boolean;
    cloudMode: boolean;
  }>({
    loaded: false,
    needsBootstrap: false,
    churchName: 'Casa de Campeones',
    backendUnavailable: false,
    standaloneMode: false,
    cloudMode: false,
  });

  const [user, setUser] = useState<UserSessionInfo | null>(null);
  const [activeNav, setActiveNav] = useState<string>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const { setUiThemeLocal } = useAppTheme();

  useEffect(() => {
    apiFetch('/api/auth/bootstrap-status')
      .then((res) => {
        if (!res || typeof res !== 'object' || !('needsBootstrap' in res)) {
          setBootstrapInfo({
            loaded: true,
            needsBootstrap: false,
            churchName: 'Casa de Campeones',
            backendUnavailable: true,
            standaloneMode: false,
            cloudMode: false,
          });
          return;
        }
        if (res?.uiTheme === 'minimalist' || res?.uiTheme === 'colorful' || res?.uiTheme === 'original') {
          setUiThemeLocal(res.uiTheme);
        }
        if (res?.currentUser) {
          setUser(res.currentUser as UserSessionInfo);
        }
        setBootstrapInfo({
          loaded: true,
          needsBootstrap: Boolean(res.needsBootstrap),
          churchName: res.churchName || 'Casa de Campeones',
          backendUnavailable: false,
          standaloneMode: Boolean(res.standaloneMode),
          cloudMode: Boolean(res.cloudMode || isCloudModeEnabled()),
        });
      })
      .catch(() => {
        const useCloud = isCloudModeEnabled() || isCloudFirestoreConfigured();
        setBootstrapInfo({
          loaded: true,
          needsBootstrap: false,
          churchName: 'Casa de Campeones',
          backendUnavailable: !useCloud,
          standaloneMode: false,
          cloudMode: useCloud,
        });
      });
  }, [setUiThemeLocal]);

  useEffect(() => {
    const onChurchName = (ev: Event) => {
      const nextName = (ev as CustomEvent<string>).detail;
      if (typeof nextName === 'string' && nextName.trim()) {
        setBootstrapInfo((prev) => ({ ...prev, churchName: nextName.trim() }));
      }
    };
    window.addEventListener('cdc-church-name', onChurchName);
    return () => window.removeEventListener('cdc-church-name', onChurchName);
  }, []);

  if (!bootstrapInfo.loaded) {
    return (
      <div className="min-h-screen bg-[#070B12] flex items-center justify-center text-slate-400 text-sm">
        Iniciando CDC Media Center...
      </div>
    );
  }

  if (!user) {
    return (
      <AuthGate
        needsBootstrap={bootstrapInfo.needsBootstrap}
        churchName={bootstrapInfo.churchName}
        backendUnavailable={bootstrapInfo.backendUnavailable}
        standaloneMode={bootstrapInfo.standaloneMode}
        cloudMode={bootstrapInfo.cloudMode}
        onAuthenticated={(u) => {
          setBootstrapInfo((prev) => ({ ...prev, needsBootstrap: false, backendUnavailable: false }));
          setUser(u);
        }}
      />
    );
  }

  return (
    <AuthenticatedConsole
      user={user}
      churchName={bootstrapInfo.churchName}
      standaloneMode={bootstrapInfo.standaloneMode}
      cloudMode={bootstrapInfo.cloudMode}
      activeNav={activeNav}
      setActiveNav={setActiveNav}
      mobileMenuOpen={mobileMenuOpen}
      setMobileMenuOpen={setMobileMenuOpen}
      onLogout={async () => {
        await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
        setAuthToken(null);
        setUser(null);
      }}
    />
  );
};

const AuthenticatedConsole: React.FC<{
  user: UserSessionInfo;
  churchName: string;
  standaloneMode: boolean;
  cloudMode: boolean;
  activeNav: string;
  setActiveNav: (id: string) => void;
  mobileMenuOpen: boolean;
  setMobileMenuOpen: (v: boolean) => void;
  onLogout: () => void;
}> = ({
  user,
  churchName,
  standaloneMode,
  cloudMode,
  activeNav,
  setActiveNav,
  mobileMenuOpen,
  setMobileMenuOpen,
  onLogout,
}) => {
  const {
    liveState,
    connected,
    sendProjection,
    setProjectionMode,
    updateObs,
    setStageProfile,
    sendStageMessage,
    clearStageMessage,
    sendTimerAction,
    sendAudioCommand,
    sendVideoCommand,
  } = useMediaSocket('operator');

  const { isMinimalist, isColorful } = useAppTheme();
  const consoleAudio = useConsoleAudio(liveState?.audio?.primary ?? null, sendAudioCommand);

  const [showHome, setShowHome] = useState<boolean>(true);
  const [selectedEventId, setSelectedEventId] = useState<string>('');
  const [events, setEvents] = useState<any[]>([]);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [uiScale, setUiScale] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('cdc_console_ui_scale'));
      if (Number.isFinite(saved) && saved >= 0.7 && saved <= 1.5) return saved;
    } catch {
      // ignore
    }
    return 1.0;
  });

  const handleScaleChange = (scale: number) => {
    setUiScale(scale);
    try {
      localStorage.setItem('cdc_console_ui_scale', String(scale));
    } catch {
      // ignore
    }
  };
  const [presentationStudioActive, setPresentationStudioActive] = useState(false);
  const [sidebarPinned, setSidebarPinned] = useState<boolean>(() => loadSidebarPinnedPreference());
  const [sidebarHovered, setSidebarHovered] = useState<boolean>(false);
  const [sidebarFocused, setSidebarFocused] = useState<boolean>(false);
  const sidebarCloseTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (sidebarCloseTimerRef.current !== null) {
        window.clearTimeout(sidebarCloseTimerRef.current);
      }
    };
  }, []);

  const isDesktopExpanded = sidebarPinned || sidebarHovered || sidebarFocused;
  const isCollapsedDesktopRail = !isDesktopExpanded;

  const handleSidebarMouseEnter = () => {
    if (sidebarCloseTimerRef.current !== null) {
      window.clearTimeout(sidebarCloseTimerRef.current);
      sidebarCloseTimerRef.current = null;
    }
    setSidebarHovered(true);
  };

  const handleSidebarMouseLeave = () => {
    if (sidebarCloseTimerRef.current !== null) {
      window.clearTimeout(sidebarCloseTimerRef.current);
    }
    sidebarCloseTimerRef.current = window.setTimeout(() => {
      sidebarCloseTimerRef.current = null;
      setSidebarHovered(false);
    }, 150);
  };

  const handleSidebarFocusCapture = (e: React.FocusEvent<HTMLElement>) => {
    try {
      if (e.target instanceof HTMLElement && e.target.matches(':focus-visible')) {
        setSidebarFocused(true);
      }
    } catch {
      // ignore selector errors on unsupported environments
    }
  };

  const handleSidebarBlurCapture = (e: React.FocusEvent<HTMLElement>) => {
    const nextTarget = e.relatedTarget as Node | null;
    if (nextTarget && e.currentTarget.contains(nextTarget)) return;
    setSidebarFocused(false);
  };

  const toggleSidebarPin = () => {
    setSidebarPinned((prev) => {
      const next = saveSidebarPinnedPreference(!prev);
      if (!next) {
        setSidebarFocused(false);
      }
      return next;
    });
  };

  const isAdmin = user.roles.some((r) => r.slug === 'admin_total');
  const hasPerm = (mod: AppModule) => isAdmin || (user.permissions[mod] || []).includes('view');

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void maybeRunLightweightOfflineSyncOnStartup();
    }, 1500);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (activeNav !== 'presentations') {
      setPresentationStudioActive(false);
    }
  }, [activeNav]);

  useEffect(() => {
    if (!hasPerm('events')) return;
    apiFetch('/api/events')
      .then((rows) => {
        if (Array.isArray(rows)) setEvents(rows);
      })
      .catch(() => {});
  }, [activeNav, showHome]);

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      // ignore if blocked by iframe policy
    }
  };

  const visibleTabs = SUB_TABS.filter((tab) => hasPerm(tab.permModule));
  const normalizedNav = activeNav === 'audit' ? 'settings' : activeNav === 'audio' ? 'projection' : activeNav;
  const activeTabMeta = visibleTabs.find((t) => t.id === normalizedNav) || visibleTabs[0] || SUB_TABS[0];
  const activeSection = activeTabMeta.section;
  const sectionMeta = SIDEBAR_ITEMS.find((w) => w.key === activeSection) || SIDEBAR_ITEMS[0];
  const sectionTabs = visibleTabs.filter((t) => t.section === activeSection);

  const navigateTo = (mod: string, evId?: string) => {
    if (evId) setSelectedEventId(evId);
    if (mod === 'audio') {
      setActiveNav('projection');
      return;
    }
    if (mod === 'audit') {
      setActiveNav('settings');
      return;
    }
    setActiveNav(mod);
  };

  const renderContent = () => {
    switch (activeTabMeta.id) {
      case 'dashboard':
        return (
          <DashboardModule
            liveState={liveState}
            onNavigate={navigateTo}
            onSendProjection={sendProjection}
            onSetMode={setProjectionMode}
            onTimerAction={sendTimerAction}
            audio={consoleAudio}
            events={events}
            selectedEventId={selectedEventId}
          />
        );
      case 'projection':
        return (
          <ProjectionControlModule
            liveState={liveState}
            initialEventId={selectedEventId}
            onSendProjection={sendProjection}
            onSetMode={setProjectionMode}
            onVideoCommand={sendVideoCommand}
            onAudioCommand={sendAudioCommand}
            onUpdateObs={updateObs}
            onSendStageMessage={sendStageMessage}
            onClearStageMessage={clearStageMessage}
            onTimerAction={sendTimerAction}
            onNavigate={navigateTo}
            canViewAnnouncements={userHasPermission(user, 'announcements', 'view')}
            canCreateAnnouncements={userHasPermission(user, 'announcements', 'create')}
            canDeleteAnnouncements={userHasPermission(user, 'announcements', 'delete')}
          />
        );
      case 'obs':
        return <ObsStudioModule liveState={liveState} onUpdateObs={updateObs} />;
      case 'stage':
        return (
          <StageControlModule
            liveState={liveState}
            onSetProfile={setStageProfile}
            onSendMessage={sendStageMessage}
            onClearMessage={clearStageMessage}
            onTimerAction={sendTimerAction}
          />
        );
      case 'songs':
        return <SongsModule onProject={sendProjection} />;
      case 'bibles':
        return <BiblesModule onProject={sendProjection} />;
      case 'presentations':
        return (
          <PresentationsModule
            onProject={sendProjection}
            onStudioModeChange={setPresentationStudioActive}
          />
        );
      case 'images':
        return <MediaGalleryModule mediaType="image" onProject={sendProjection} />;
      case 'videos':
        return <MediaGalleryModule mediaType="video" onProject={sendProjection} />;
      case 'youtube':
        return <YouTubeModule onProject={sendProjection} />;
      case 'drive':
        return <GoogleDriveModule />;
      case 'events':
        return (
          <EventsModule
            onOperateEvent={(evId) => {
              if (evId) setSelectedEventId(evId);
              setActiveNav('projection');
            }}
          />
        );
      case 'ministries':
        return <MinistriesModule />;
      case 'users':
        return <UsersModule />;
      case 'roles':
        return <RolesModule />;
      case 'sync':
        return <SyncModule />;
      case 'settings':
        return <SettingsAuditModule />;
      default:
        return (
          <DashboardModule
            liveState={liveState}
            onNavigate={navigateTo}
            onSendProjection={sendProjection}
            onSetMode={setProjectionMode}
            onTimerAction={sendTimerAction}
            audio={consoleAudio}
            events={events}
            selectedEventId={selectedEventId}
          />
        );
    }
  };

  if (showHome) {
    return (
      <HomeSurface
        user={user}
        churchName={churchName}
        onSelectEvent={(eventId) => {
          setSelectedEventId(eventId);
          setActiveNav('projection');
          setShowHome(false);
        }}
        onOpenConsole={() => {
          setActiveNav('projection');
          setShowHome(false);
        }}
        onLogout={onLogout}
      />
    );
  }

  const projMode = liveState?.projection?.mode || 'idle';
  const systemStateLabel =
    projMode === 'live'
      ? 'Al Aire'
      : projMode === 'blackout'
      ? 'Pantalla Negra'
      : projMode === 'freeze'
      ? 'Congelado'
      : projMode === 'logo'
      ? 'Logo CDC'
      : projMode === 'clear_text'
      ? 'Solo Fondo'
      : 'En Espera';

  const expandedWidthClass = isColorful ? 'w-60' : isMinimalist ? 'w-56' : 'w-52';
  const lgExpandedWidthClass = isColorful ? 'lg:w-60' : isMinimalist ? 'lg:w-56' : 'lg:w-52';

  return (
    <div className="min-h-screen bg-[#070B12] text-slate-100 flex flex-col lg:flex-row" style={{ zoom: uiScale }}>
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/75 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Desktop layout spacer in auto-hide mode so hover expansion overlays without shifting content */}
      {!sidebarPinned && <div aria-hidden="true" className="hidden lg:block w-14 shrink-0" />}

      {/* Left Sidebar (240px Colorida, 224px Minimalista, 208px Original; 56px rail when auto-hidden) */}
      <aside
        onMouseEnter={handleSidebarMouseEnter}
        onMouseLeave={handleSidebarMouseLeave}
        onFocusCapture={handleSidebarFocusCapture}
        onBlurCapture={handleSidebarBlurCapture}
        aria-label="Navegación principal"
        className={`${
          sidebarPinned ? 'fixed lg:sticky' : 'fixed'
        } top-0 left-0 z-50 h-screen shrink-0 border-r border-[#1E2942] bg-[#0E1420] flex flex-col transition-transform duration-200 lg:translate-x-0 ${expandedWidthClass} ${
          isDesktopExpanded ? lgExpandedWidthClass : 'lg:w-14'
        } ${
          !sidebarPinned && isDesktopExpanded && !isMinimalist ? 'lg:shadow-2xl lg:shadow-black/70' : ''
        } ${mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'}`}
      >
        <div
          className={`h-12 border-b border-[#1E2942] flex items-center justify-between gap-2 ${
            isCollapsedDesktopRail ? 'px-3 lg:px-2 lg:justify-center' : 'px-3'
          }`}
        >
          <div
            className={`w-8 h-8 rounded-lg border border-[#1E2942] bg-[#151D2E] items-center justify-center font-display text-[11px] font-bold text-cyan-300 shrink-0 ${
              isCollapsedDesktopRail ? 'hidden lg:flex' : 'hidden'
            }`}
            title="CDC Media Center"
          >
            CDC
          </div>
          <div className={`min-w-0 ${isCollapsedDesktopRail ? 'lg:hidden' : ''}`}>
            <div className="font-display text-sm font-bold text-white whitespace-nowrap truncate">
              CDC Media Center
            </div>
            <div className="text-[11px] text-slate-400 truncate">{churchName}</div>
          </div>
          <div className={`flex items-center gap-1 shrink-0 ${isCollapsedDesktopRail ? 'lg:hidden' : ''}`}>
            <button
              type="button"
              onClick={toggleSidebarPin}
              aria-pressed={sidebarPinned}
              aria-label={
                sidebarPinned
                  ? 'Cambiar menú lateral a modo automático'
                  : 'Fijar menú lateral permanentemente'
              }
              title={
                sidebarPinned
                  ? 'Modo automático: ocultar al quitar el mouse'
                  : 'Fijar menú lateral permanentemente'
              }
              className={`hidden lg:inline-flex items-center justify-center p-1.5 rounded-md border transition-colors ${
                sidebarPinned
                  ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-300 hover:bg-cyan-500/25'
                  : 'border-[#1E2942] bg-[#151D2E] text-slate-300 hover:text-white hover:border-cyan-500/40'
              }`}
            >
              {sidebarPinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="lg:hidden p-1.5 text-slate-400 hover:text-white"
              aria-label="Cerrar menú"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto overflow-x-hidden px-2 py-2 space-y-0.5">
          <button
            type="button"
            onClick={() => {
              setShowHome(true);
              setMobileMenuOpen(false);
            }}
            title="Inicio · Eventos"
            aria-label="Inicio · Eventos"
            className={`w-full flex items-center gap-2 py-1.5 mb-1.5 rounded-lg text-xs font-medium text-slate-300 hover:bg-[#151D2E] hover:text-white border border-[#1E2942]/80 transition-colors whitespace-nowrap ${
              isCollapsedDesktopRail ? 'px-2.5 lg:px-0 lg:justify-center' : 'px-2.5'
            }`}
          >
            <ArrowLeft className="w-3.5 h-3.5 shrink-0 text-cyan-400" />
            <span className={`truncate ${isCollapsedDesktopRail ? 'lg:hidden' : ''}`}>Inicio · Eventos</span>
          </button>

          {SIDEBAR_ITEMS.map((item) => {
            const firstAllowedTab = visibleTabs.find((t) => t.section === item.key);
            if (!firstAllowedTab) return null;
            const Icon = item.icon;
            const active = activeSection === item.key;

            const colorfulActiveClass =
              item.key === 'obs' || item.key === 'multimedia'
                ? 'bg-[#281B4D] text-[#EDE9FE] border border-[#A78BFA]/70 font-semibold'
                : item.key === 'stage'
                ? 'bg-[#093829] text-[#A7F3D0] border border-[#10B981]/70 font-semibold'
                : item.key === 'planning' || item.key === 'presentations'
                ? 'bg-[#382506] text-[#FDE68A] border border-[#F59E0B]/70 font-semibold'
                : item.key === 'settings'
                ? 'bg-[#1A244D] text-[#F8FAFC] border border-[#3B4D8C] font-semibold'
                : 'bg-[#0C3547] text-[#CFFAFE] border border-[#06B6D4]/70 font-semibold';

            const colorfulIconClass =
              item.key === 'obs' || item.key === 'multimedia'
                ? 'text-[#A78BFA]'
                : item.key === 'stage'
                ? 'text-[#10B981]'
                : item.key === 'planning' || item.key === 'presentations'
                ? 'text-[#F59E0B]'
                : item.key === 'settings'
                ? 'text-[#9AA8D6]'
                : 'text-[#06B6D4]';

            return (
              <button
                type="button"
                key={item.key}
                onClick={() => {
                  setActiveNav(firstAllowedTab.id);
                  setMobileMenuOpen(false);
                }}
                title={item.label}
                aria-label={item.label}
                className={`w-full flex items-center gap-2 py-2 lg:py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  isCollapsedDesktopRail ? 'px-2.5 lg:px-0 lg:justify-center' : 'px-2.5'
                } ${
                  active
                    ? isMinimalist
                      ? 'bg-[#181C24] text-[#F4F6FA] border border-[#323A4A] font-semibold'
                      : isColorful
                      ? colorfulActiveClass
                      : 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/40 font-semibold'
                    : 'text-slate-300 hover:bg-[#151D2E] hover:text-white border border-transparent'
                }`}
              >
                <Icon
                  className={`w-4 h-4 shrink-0 ${
                    isColorful
                      ? colorfulIconClass
                      : active
                      ? isMinimalist
                        ? 'text-[#F4F6FA]'
                        : 'text-cyan-400'
                      : 'text-slate-400'
                  }`}
                />
                <span className={`truncate ${isCollapsedDesktopRail ? 'lg:hidden' : ''}`}>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="px-3 py-2 border-t border-[#1E2942] text-[11px] text-slate-500 flex items-center justify-between">
          <span className={`truncate ${isCollapsedDesktopRail ? 'lg:hidden' : ''}`}>{churchName}</span>
          <span className={`font-mono-tabular shrink-0 ${isCollapsedDesktopRail ? 'lg:mx-auto' : ''}`}>v2.2</span>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Clean Single-Row Top Header */}
        <header className="sticky top-0 z-30 h-12 border-b border-[#1E2942] bg-[#0E1420] px-3 md:px-4 flex items-center justify-between gap-2.5">
          {/* Left: Mobile Menu + Brand / Section Breadcrumb */}
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-lg border border-[#1E2942] bg-[#151D2E] text-slate-200"
              aria-label="Abrir menú"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-2 text-sm truncate">
              <span className="font-display font-semibold text-white truncate lg:hidden">
                CDC Media Center
              </span>
              <span className="text-slate-600 lg:hidden">/</span>
              <span className="font-display font-bold text-base md:text-lg text-white truncate">{sectionMeta.label}</span>
              {sectionTabs.length > 1 && (
                <>
                  <span className="text-slate-600 hidden sm:inline">/</span>
                  <span className="text-xs font-medium text-cyan-300 hidden sm:inline truncate">
                    {activeTabMeta.label}
                  </span>
                </>
              )}
            </div>
          </div>

          {/* Right: System Status + Connection + User & Account */}
          <div className="flex items-center gap-2.5 shrink-0">
            <div className="hidden md:flex items-center gap-2 text-xs text-slate-300 border-r border-[#1E2942] pr-3">
              <span
                className={`w-2 h-2 rounded-full ${
                  projMode === 'live'
                    ? 'bg-emerald-400'
                    : projMode === 'blackout'
                    ? 'bg-red-500'
                    : 'bg-slate-400'
                }`}
              />
              <span className="font-medium text-slate-200 whitespace-nowrap">
                Sistema: {systemStateLabel}
              </span>
            </div>

            <div
              className={`hidden sm:inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${
                connected ? 'text-emerald-400' : 'text-red-400'
              }`}
              title={
                connected
                  ? cloudMode
                    ? 'Modo Nube (Firebase): sincronizado entre todos los navegadores y dispositivos'
                    : standaloneMode
                    ? 'Modo Web Autónomo: sincronizado entre pestañas y ventanas del navegador'
                    : 'Conectado al servidor en tiempo real'
                  : 'Reconectando...'
              }
            >
              {connected ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
              <span className="hidden xl:inline">
                {connected
                  ? cloudMode
                    ? 'Nube en Vivo'
                    : standaloneMode
                    ? 'Web Local'
                    : 'Conectado'
                  : 'Reconectando'}
              </span>
            </div>

            <PWAInstallButton />

            <button
              type="button"
              onClick={() => {
                if (hasPerm('settings')) setActiveNav('settings');
              }}
              className={`hidden sm:flex items-center gap-2 rounded-lg border border-[#1E2942] bg-[#151D2E] px-2.5 py-1 text-left ${
                hasPerm('settings') ? 'hover:border-cyan-500/40 cursor-pointer' : 'cursor-default'
              }`}
              title={hasPerm('settings') ? 'Cuenta y configuración del sistema' : user.displayName}
            >
              <div className="w-6 h-6 rounded-full bg-cyan-500/15 border border-cyan-500/35 flex items-center justify-center text-[11px] font-bold text-cyan-300 shrink-0">
                {user.displayName.charAt(0).toUpperCase()}
              </div>
              <div className="leading-tight">
                <div className="text-xs font-medium text-slate-100 max-w-[120px] truncate">{user.displayName}</div>
                <div className="text-[10px] text-slate-400 truncate">{user.roles[0]?.name || 'Equipo'}</div>
              </div>
            </button>

            <div className="hidden xl:flex items-center gap-1.5 text-xs">
              <span className="text-slate-400 font-medium whitespace-nowrap">Escala:</span>
              <select
                value={uiScale}
                onChange={(e) => handleScaleChange(Number(e.target.value))}
                className="rounded-lg border border-[#1E2942] bg-[#151D2E] px-2 py-1 text-xs text-white font-mono-tabular focus:border-cyan-500 focus:outline-none"
              >
                <option value={1.0}>100% (1920×1080)</option>
                <option value={0.9}>90%</option>
                <option value={0.8}>80%</option>
                <option value={1.1}>110%</option>
              </select>
            </div>

            <button
              type="button"
              onClick={toggleFullscreen}
              className="hidden md:inline-flex p-2 rounded-lg border border-[#1E2942] bg-[#151D2E] text-slate-300 hover:text-white hover:border-cyan-500/40"
              title={isFullscreen ? 'Salir de pantalla completa' : 'Pantalla completa'}
            >
              {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            </button>

            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E2942] bg-[#151D2E] px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:border-red-500/50 hover:text-red-200 whitespace-nowrap"
              title="Cerrar sesión"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Salir</span>
            </button>
          </div>
        </header>

        {/* Sub-Navigation Tabs (Biblioteca multimedia, Planificación, Configuración) */}
        {sectionTabs.length > 1 && (
          <div className="border-b border-[#1E2942] bg-[#0E1420]/70 px-3 md:px-4">
            <div className="max-w-[1600px] mx-auto flex items-center gap-1 overflow-x-auto py-1.5">
              {sectionTabs.map((tab) => {
                const Icon = tab.icon;
                const active = tab.id === activeTabMeta.id;
                return (
                  <button
                    type="button"
                    key={tab.id}
                    onClick={() => setActiveNav(tab.id)}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-cyan-500 text-slate-950'
                        : 'text-slate-300 hover:bg-[#151D2E] hover:text-white'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Active Module Viewport */}
        <main
          className={
            activeTabMeta.id === 'presentations' && presentationStudioActive
              ? 'flex-1 p-0 w-full overflow-hidden'
              : 'flex-1 p-2.5 md:p-3.5 max-w-[1600px] w-full mx-auto'
          }
        >
          <Suspense
            fallback={
              <div className="flex items-center justify-center py-16 text-xs text-slate-400">
                Cargando módulo...
              </div>
            }
          >
            {renderContent()}
          </Suspense>
        </main>

        {/* Slim Fixed Audio Bar */}
        {liveState?.audio && (
          <div className="sticky bottom-0 z-30">
            <DualAudioMixer
              primary={liveState.audio.primary}
              onCommand={sendAudioCommand}
              audio={hasPerm('audio') ? consoleAudio : undefined}
              onOpenSettings={hasPerm('settings') ? () => setActiveNav('settings') : undefined}
            />
          </div>
        )}
      </div>
    </div>
  );
};
