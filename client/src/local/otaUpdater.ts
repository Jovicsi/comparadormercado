import { Capacitor } from '@capacitor/core';
import { CapacitorUpdater } from '@capgo/capacitor-updater';

export const BUILTIN_APP_VERSION = '1.0.0';
const OTA_URL_STORAGE_KEY = 'cm_ota_manifest_url';

export interface OtaManifest {
  version: string;
  url: string;
  notes?: string;
}

export function getOtaManifestUrl(): string {
  const saved = localStorage.getItem(OTA_URL_STORAGE_KEY);
  if (saved !== null) return saved.trim();
  return (import.meta.env.VITE_OTA_MANIFEST_URL || '').trim();
}

export function setOtaManifestUrl(url: string): void {
  localStorage.setItem(OTA_URL_STORAGE_KEY, url.trim());
}

export async function initOtaUpdater(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await CapacitorUpdater.notifyAppReady();
  } catch {
    // Ignore if not running inside native shell
  }
}

export async function getCurrentBundleVersion(): Promise<string> {
  if (!Capacitor.isNativePlatform()) return BUILTIN_APP_VERSION;
  try {
    const info = await CapacitorUpdater.current();
    return info.bundle?.version && info.bundle.version !== 'builtin'
      ? info.bundle.version
      : BUILTIN_APP_VERSION;
  } catch {
    return BUILTIN_APP_VERSION;
  }
}

export async function checkForOtaUpdate(): Promise<{
  hasUpdate: boolean;
  currentVersion: string;
  manifest?: OtaManifest;
}> {
  const manifestUrl = getOtaManifestUrl();
  const currentVersion = await getCurrentBundleVersion();

  if (!manifestUrl) {
    return { hasUpdate: false, currentVersion };
  }

  const cacheBustUrl = manifestUrl.includes('?')
    ? `${manifestUrl}&t=${Date.now()}`
    : `${manifestUrl}?t=${Date.now()}`;

  const res = await fetch(cacheBustUrl);
  if (!res.ok) {
    throw new Error(`Erro ao consultar atualização (${res.status}).`);
  }

  const manifest = (await res.json()) as OtaManifest;
  if (!manifest?.version || !manifest?.url) {
    throw new Error('Manifesto version.json inválido.');
  }

  return {
    hasUpdate: manifest.version !== currentVersion,
    currentVersion,
    manifest,
  };
}

export async function downloadAndApplyOtaUpdate(manifest: OtaManifest): Promise<void> {
  if (!Capacitor.isNativePlatform()) {
    throw new Error('Atualização OTA automática só funciona no aplicativo Android instalado.');
  }

  const bundle = await CapacitorUpdater.download({
    url: manifest.url,
    version: manifest.version,
  });
  await CapacitorUpdater.set(bundle);
}
