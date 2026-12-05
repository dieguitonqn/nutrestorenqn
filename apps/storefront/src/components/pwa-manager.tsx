"use client";

import { useEffect, useRef, useState } from "react";

interface InstallPrompt extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const INSTALL_DISMISSED = "nutre-store.install-dismissed";

export default function PwaManager() {
  const [online, setOnline] = useState(true);
  const [installed, setInstalled] = useState(false);
  const [ios, setIos] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<InstallPrompt | null>(null);
  const [showInstall, setShowInstall] = useState(false);
  const [installHelp, setInstallHelp] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null);
  const [controllerChanged, setControllerChanged] = useState(false);
  const [updateDismissed, setUpdateDismissed] = useState(false);
  const [updating, setUpdating] = useState(false);
  const reloadRequested = useRef(false);

  useEffect(() => {
    const standalone = window.matchMedia("(display-mode: standalone)").matches || Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
    setInstalled(standalone);
    const isIos = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    setIos(isIos);
    let dismissed = false;
    try { dismissed = sessionStorage.getItem(INSTALL_DISMISSED) === "1"; } catch { /* Installation works without browser storage. */ }
    setShowInstall(!dismissed && !standalone);
    setOnline(navigator.onLine);

    const beforeInstall = (event: Event) => { event.preventDefault(); setInstallPrompt(event as InstallPrompt); };
    const appInstalled = () => { setInstalled(true); setInstallPrompt(null); };
    const refreshOnline = () => setOnline(navigator.onLine);
    window.addEventListener("beforeinstallprompt", beforeInstall);
    window.addEventListener("appinstalled", appInstalled);
    window.addEventListener("online", refreshOnline);
    window.addEventListener("offline", refreshOnline);
    return () => {
      window.removeEventListener("beforeinstallprompt", beforeInstall);
      window.removeEventListener("appinstalled", appInstalled);
      window.removeEventListener("online", refreshOnline);
      window.removeEventListener("offline", refreshOnline);
    };
  }, []);

  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator) || !window.isSecureContext) return;
    let disposed = false;
    let registration: ServiceWorkerRegistration | undefined;
    let installingWorker: ServiceWorker | null = null;
    let controlled = Boolean(navigator.serviceWorker.controller);
    const inspectWaiting = () => {
      if (!disposed && registration?.waiting && navigator.serviceWorker.controller) {
        setWaiting(registration.waiting); setUpdateDismissed(false);
      }
    };
    const updateFound = () => {
      installingWorker?.removeEventListener("statechange", inspectWaiting);
      installingWorker = registration?.installing ?? null;
      installingWorker?.addEventListener("statechange", inspectWaiting);
      inspectWaiting();
    };
    const controllerChange = () => {
      if (reloadRequested.current) { window.location.reload(); return; }
      // Another open tab may have accepted the update. Keep this tab's form intact.
      if (controlled) { setControllerChanged(true); setUpdateDismissed(false); }
      controlled = true;
    };
    const checkForUpdate = () => {
      if (!document.hidden && navigator.onLine) void registration?.update().catch(() => {});
    };
    navigator.serviceWorker.addEventListener("controllerchange", controllerChange);
    window.addEventListener("focus", checkForUpdate);
    window.addEventListener("online", checkForUpdate);
    document.addEventListener("visibilitychange", checkForUpdate);
    const interval = window.setInterval(checkForUpdate, 60 * 60 * 1000);
    void navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).then((result) => {
      if (disposed) return;
      registration = result;
      registration.addEventListener("updatefound", updateFound);
      updateFound();
    }).catch(() => { /* A failed registration leaves the online storefront usable. */ });
    return () => {
      disposed = true;
      clearInterval(interval);
      installingWorker?.removeEventListener("statechange", inspectWaiting);
      registration?.removeEventListener("updatefound", updateFound);
      navigator.serviceWorker.removeEventListener("controllerchange", controllerChange);
      window.removeEventListener("focus", checkForUpdate);
      window.removeEventListener("online", checkForUpdate);
      document.removeEventListener("visibilitychange", checkForUpdate);
    };
  }, []);

  function dismissInstall() {
    setShowInstall(false);
    try { sessionStorage.setItem(INSTALL_DISMISSED, "1"); } catch { /* Dismiss for this page even without storage. */ }
  }

  async function install() {
    if (!installPrompt) { setInstallHelp(true); return; }
    setInstalling(true);
    try {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      if (choice.outcome === "accepted") setInstalled(true);
      dismissInstall(); setInstallPrompt(null);
    } catch { setInstallHelp(true); }
    finally { setInstalling(false); }
  }

  function update() {
    setUpdating(true); reloadRequested.current = true;
    if (waiting && !["activated", "redundant"].includes(waiting.state)) {
      try { waiting.postMessage({ type: "SKIP_WAITING" }); }
      catch { window.location.reload(); }
    } else { window.location.reload(); }
  }

  if (!online) return <aside className="pwa-banner" role="status"><strong>Estás sin conexión</strong><p>Conectate a Internet para enviar pedidos, consultar disponibilidad o actualizar el panel.</p></aside>;
  if ((waiting || controllerChanged) && !updateDismissed) return <aside className="pwa-banner" role="status" aria-label="Actualización disponible">
    <strong>Hay una nueva versión</strong><p>Terminá y guardá lo que estés haciendo antes de actualizar. Esta pantalla se recargará.</p>
    <div><button className="pwa-primary" disabled={updating} onClick={update}>{updating ? "Actualizando…" : "Actualizar"}</button><button className="pwa-secondary" disabled={updating} onClick={() => setUpdateDismissed(true)}>Más tarde</button></div>
  </aside>;
  if (!installed && showInstall && (installPrompt || ios)) return <aside className="pwa-banner" aria-label="Instalar Nutre Store">
    <button className="pwa-close" onClick={dismissInstall} aria-label="Cerrar sugerencia de instalación">×</button>
    <strong>Instalá Nutre Store</strong><p>{installHelp ? (ios ? "En Safari, abrí esta tienda, tocá Compartir y elegí Agregar a inicio." : "Usá la opción Instalar aplicación del menú de tu navegador.") : "Accedé a la tienda desde el inicio de tu dispositivo."}</p>
    {!installHelp && <button className="pwa-primary" disabled={installing} onClick={() => void install()}>{installing ? "Abriendo instalación…" : "Instalar app"}</button>}
  </aside>;
  return null;
}
