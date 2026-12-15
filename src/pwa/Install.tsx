import { useEffect, useRef, useState } from 'react';
import { DownloadSimple, X } from '@phosphor-icons/react';
import './install.css';

export type PwaLocale = 'en-CA' | 'es-MX' | 'fr-CA';

type InstallProps = {
  locale: PwaLocale;
  hasData: boolean;
};

type InstallChoice = { outcome: 'accepted' | 'dismissed'; platform?: string };
type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<InstallChoice>;
};

type OfflineState = 'checking' | 'ready' | 'unavailable';

const UPDATE_INTERVAL_MS = 60 * 60 * 1000;

const copy = {
  'en-CA': {
    button: 'Install SpendSift',
    install: 'Install',
    installed: 'Installed',
    close: 'Close',
    title: 'Install SpendSift',
    subtitle: 'Expense leak detector',
    ios: 'In Safari, tap Share, then Add to Home Screen.',
    browser: 'Open your browser menu and choose Install app or Add to Home Screen.',
    preparing: 'Preparing offline access…',
    ready: 'Offline access is ready.',
    unavailable: 'Offline access will be available after installation.',
    update: 'A new version of SpendSift is ready.',
    reload: 'Reload',
    later: 'Later',
    dataWarning: 'Reloading will clear this session’s data.',
  },
  'es-MX': {
    button: 'Instalar SpendSift',
    install: 'Instalar',
    installed: 'Instalada',
    close: 'Cerrar',
    title: 'Instalar SpendSift',
    subtitle: 'Detector de fugas de gastos',
    ios: 'En Safari, toca Compartir y luego Agregar a pantalla de inicio.',
    browser: 'Abre el menú del navegador y elige Instalar app o Agregar a pantalla de inicio.',
    preparing: 'Preparando el acceso sin conexión…',
    ready: 'El acceso sin conexión está listo.',
    unavailable: 'El acceso sin conexión estará disponible después de instalar.',
    update: 'Hay una nueva versión de SpendSift.',
    reload: 'Recargar',
    later: 'Después',
    dataWarning: 'Al recargar se borrarán los datos de esta sesión.',
  },
  'fr-CA': {
    button: 'Installer SpendSift',
    install: 'Installer',
    installed: 'Installée',
    close: 'Fermer',
    title: 'Installer SpendSift',
    subtitle: 'Détecteur de dépenses superflues',
    ios: 'Dans Safari, touchez Partager, puis Sur l’écran d’accueil.',
    browser: 'Ouvrez le menu du navigateur, puis choisissez Installer ou Ajouter à l’écran d’accueil.',
    preparing: 'Préparation de l’accès hors ligne…',
    ready: 'L’accès hors ligne est prêt.',
    unavailable: 'L’accès hors ligne sera disponible après l’installation.',
    update: 'Une nouvelle version de SpendSift est prête.',
    reload: 'Recharger',
    later: 'Plus tard',
    dataWarning: 'Le rechargement effacera les données de cette session.',
  },
} satisfies Record<PwaLocale, Record<string, string>>;

export default function Install({ locale, hasData }: InstallProps) {
  const words = copy[locale];
  const dialogRef = useRef<HTMLDialogElement>(null);
  const registrationRef = useRef<ServiceWorkerRegistration | null>(null);
  const waitingWorkerRef = useRef<ServiceWorker | null>(null);
  const controlledRef = useRef(false);
  const reloadRequestedRef = useRef(false);
  const dismissedUpdateRef = useRef(false);
  const [installPrompt, setInstallPrompt] = useState<InstallPromptEvent | null>(null);
  const [offlineState, setOfflineState] = useState<OfflineState>('checking');
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [dismissedUpdate, setDismissedUpdate] = useState(false);
  const [installed, setInstalled] = useState(false);

  useEffect(() => {
    const manifestLink = document.querySelector<HTMLLinkElement>('link[rel~="manifest"]');
    if (!manifestLink) return;

    const base = getAppBase(manifestLink.href);
    const manifestName = locale === 'en-CA' ? 'manifest.webmanifest' : `manifest.${locale}.webmanifest`;
    manifestLink.href = `${base}${manifestName}`;
  }, [locale]);

  useEffect(() => {
    if (!import.meta.env.PROD || !('serviceWorker' in navigator)) {
      setOfflineState('unavailable');
      return;
    }

    let disposed = false;
    let updateInterval = 0;
    let registration: ServiceWorkerRegistration | null = null;
    controlledRef.current = Boolean(navigator.serviceWorker.controller);

    const showUpdate = () => {
      if (disposed) return;
      setUpdateAvailable(true);
      dismissedUpdateRef.current = false;
      setDismissedUpdate(false);
    };

    const onControllerChange = () => {
      if (reloadRequestedRef.current) {
        reloadRequestedRef.current = false;
        window.location.reload();
        return;
      }

      if (controlledRef.current && !dismissedUpdateRef.current) setUpdateAvailable(true);
      controlledRef.current = true;
    };

    const onWorkerStateChange = (worker: ServiceWorker) => {
      if (worker.state === 'activated') setOfflineState('ready');
      if (worker.state === 'installed') {
        waitingWorkerRef.current = registration?.waiting ?? null;
        if (registration?.waiting && controlledRef.current) showUpdate();
      }
    };

    const onUpdateFound = () => {
      const worker = registration?.installing;
      if (worker) {
        worker.addEventListener('statechange', () => onWorkerStateChange(worker));
      }
    };

    const checkForUpdates = () => {
      if (!registration || document.visibilityState !== 'visible') return;
      void registration.update().catch(() => undefined);
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') checkForUpdates();
    };

    const initialize = async () => {
      try {
        const manifestLink = document.querySelector<HTMLLinkElement>('link[rel~="manifest"]');
        if (!manifestLink) throw new Error('Missing PWA manifest link');
        const base = getAppBase(manifestLink.href);
        registration = await navigator.serviceWorker.register(`${base}sw.js`, {
          scope: base,
          updateViaCache: 'none',
        });
        if (disposed) return;
        registrationRef.current = registration;
        registration.addEventListener('updatefound', onUpdateFound);
        if (registration.installing) onUpdateFound();
        navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);

        if (registration.active) setOfflineState('ready');
        if (registration.waiting && controlledRef.current) {
          waitingWorkerRef.current = registration.waiting;
          showUpdate();
        }

        void navigator.serviceWorker.ready.then((readyRegistration) => {
          if (!disposed && readyRegistration.active) setOfflineState('ready');
        });

        window.addEventListener('focus', checkForUpdates);
        window.addEventListener('online', checkForUpdates);
        document.addEventListener('visibilitychange', onVisibilityChange);
        // https://web.dev/articles/service-worker-lifecycle recommends periodic checks, such as hourly for long-lived pages.
        updateInterval = window.setInterval(checkForUpdates, UPDATE_INTERVAL_MS);
        checkForUpdates();
      } catch {
        if (!disposed) setOfflineState('unavailable');
      }
    };

    void initialize();
    return () => {
      disposed = true;
      if (updateInterval) window.clearInterval(updateInterval);
      window.removeEventListener('focus', checkForUpdates);
      window.removeEventListener('online', checkForUpdates);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
      registration?.removeEventListener('updatefound', onUpdateFound);
    };
  }, []);

  useEffect(() => {
    const onBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as InstallPromptEvent);
    };
    const onInstalled = () => setInstalled(true);

    window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const openGuide = () => {
    if (!dialogRef.current?.open) dialogRef.current?.showModal();
  };

  const onInstallClick = async () => {
    if (installPrompt) {
      const currentPrompt = installPrompt;
      setInstallPrompt(null);
      try {
        await currentPrompt.prompt();
        const choice = await currentPrompt.userChoice;
        if (choice.outcome === 'accepted') {
          setInstalled(true);
          return;
        }
      } catch {
        // Fall through to the browser-specific install guide.
      }
    }
    openGuide();
  };

  const onUpdateClick = () => {
    dismissUpdate();
    const waitingWorker = registrationRef.current?.waiting
      ?? (waitingWorkerRef.current?.state === 'installed' ? waitingWorkerRef.current : null);
    if (waitingWorker) {
      reloadRequestedRef.current = true;
      waitingWorker.postMessage('SKIP_WAITING');
      return;
    }
    window.location.reload();
  };

  const dismissUpdate = () => {
    dismissedUpdateRef.current = true;
    setDismissedUpdate(true);
  };

  const isIos = isIosDevice();
  const offlineMessage = offlineState === 'ready'
    ? words.ready
    : offlineState === 'checking'
      ? words.preparing
      : words.unavailable;

  return (
    <>
      <button
        type="button"
        className="secondary pwaInstall__button"
        data-testid="install"
        aria-label={installed ? words.installed : words.button}
        title={installed ? words.installed : words.button}
        onClick={onInstallClick}
      >
        <DownloadSimple size={18} weight="bold" aria-hidden="true" />
        <span className="pwaInstall__label">{installed ? words.installed : words.install}</span>
      </button>

      {updateAvailable && !dismissedUpdate && (
        <section className="pwaInstall__update" role="status" aria-live="polite" data-testid="pwa-update">
          <p className="pwaInstall__updateText">{words.update}</p>
          {hasData && <p className="pwaInstall__warning">{words.dataWarning}</p>}
          <div className="pwaInstall__actions">
            <button type="button" className="pwaInstall__reload" onClick={onUpdateClick}>
              {words.reload}
            </button>
            <button type="button" className="pwaInstall__later" onClick={dismissUpdate}>
              {words.later}
            </button>
          </div>
        </section>
      )}

      <dialog
        ref={dialogRef}
        className="pwaInstall__dialog"
        aria-labelledby="pwa-install-title"
        onClick={(event) => {
          if (event.target === event.currentTarget) dialogRef.current?.close();
        }}
      >
        <div className="pwaInstall__dialogContent">
          <button
            type="button"
            className="pwaInstall__close"
            aria-label={words.close}
            onClick={() => dialogRef.current?.close()}
          >
            <X size={20} aria-hidden="true" />
          </button>
          <p className="pwaInstall__brand">SpendSift</p>
          <h2 id="pwa-install-title">{words.title}</h2>
          <p className="pwaInstall__subtitle">{words.subtitle}</p>
          <p className="pwaInstall__guide">{isIos ? words.ios : words.browser}</p>
          <p className="pwaInstall__offline" data-testid="pwa-offline-status" role="status" aria-live="polite">
            {offlineMessage}
          </p>
        </div>
      </dialog>
    </>
  );
}

function getAppBase(manifestHref: string): string {
  const url = new URL(manifestHref, window.location.href);
  const pathname = url.pathname.replace(/manifest(?:\.[a-z]{2}-[A-Z]{2})?\.webmanifest$/i, '');
  return pathname.endsWith('/') ? pathname : `${pathname}/`;
}

function isIosDevice(): boolean {
  const agent = navigator.userAgent;
  return /iPad|iPhone|iPod/i.test(agent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}
