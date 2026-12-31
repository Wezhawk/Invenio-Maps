import type { Area, Panorama } from "./supabase";
import { panoramaUrl } from "./supabase";
import packageInfo from "../../package.json";

const DATABASE_NAME = "invenio-maps";
const DATABASE_VERSION = 1;
const CONTENT_STORE = "offline-content";
export const APP_CACHE_NAME = `invenio-app-${packageInfo.version}`;
export const PANORAMA_CACHE_NAME = "invenio-panoramas-v1";

type OfflineContent = {
  areas: Area[];
  panoramas: Panorama[];
};

type OfflineProgress = {
  completed: number;
  total: number;
};

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(CONTENT_STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open offline storage."));
  });
}

export async function saveOfflineContent(content: OfflineContent): Promise<void> {
  const database = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(CONTENT_STORE, "readwrite");
      transaction.objectStore(CONTENT_STORE).put(content, "content");
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("Could not save offline content."));
      transaction.onabort = () => reject(transaction.error ?? new Error("Offline content save was interrupted."));
    });
  } finally {
    database.close();
  }
}

export async function loadOfflineContent(): Promise<OfflineContent | null> {
  const database = await openDatabase();
  try {
    return await new Promise<OfflineContent | null>((resolve, reject) => {
      const request = database
        .transaction(CONTENT_STORE, "readonly")
        .objectStore(CONTENT_STORE)
        .get("content");
      request.onsuccess = () => resolve((request.result as OfflineContent | undefined) ?? null);
      request.onerror = () => reject(request.error ?? new Error("Could not read offline content."));
    });
  } finally {
    database.close();
  }
}

function appBaseUrl(): URL {
  return new URL(import.meta.env.BASE_URL, document.baseURI);
}

async function cacheAppFiles(
  cache: Cache,
  assets: string[],
  onProgress: () => void,
): Promise<void> {
  const baseUrl = appBaseUrl();
  const appFiles = [
    baseUrl.href,
    ...assets.map((asset) => new URL(asset, baseUrl).href),
    new URL("offline-assets.json", baseUrl).href,
    new URL("sw.js", baseUrl).href,
    new URL("manifest.webmanifest", baseUrl).href,
    new URL("invenio-icon.svg", baseUrl).href,
  ];

  for (const assetUrl of [...new Set(appFiles)]) {
    const request = new Request(assetUrl);
    if (!await cache.match(request)) {
      const response = await fetch(request);
      if (!response.ok) {
        throw new Error(`Could not save an app file for offline use (HTTP ${response.status}): ${assetUrl}`);
      }
      await cache.put(request, response);
    }
    onProgress();
  }
}

async function cachePanorama(
  cache: Cache,
  panorama: Panorama,
): Promise<void> {
  const imageRequest = new Request(panoramaUrl(panorama.image_path));
  if (await cache.match(imageRequest)) return;

  const response = await fetch(imageRequest);
  if (!response.ok) {
    throw new Error(`Could not download “${panorama.title}” (HTTP ${response.status}).`);
  }
  await cache.put(imageRequest, response);
}

export async function saveAppForOffline(
  areas: Area[],
  panoramas: Panorama[],
  onProgress: (progress: OfflineProgress) => void,
): Promise<boolean> {
  if (!("serviceWorker" in navigator) || !window.isSecureContext) {
    throw new Error("Offline saving requires a secure browser that supports service workers.");
  }
  if (!("caches" in window) || !("indexedDB" in window)) {
    throw new Error("This browser does not support the storage needed for offline use.");
  }

  const baseUrl = appBaseUrl();
  const workerUrl = new URL("sw.js", baseUrl);
  workerUrl.searchParams.set("v", packageInfo.version);
  const registration = await navigator.serviceWorker.register(workerUrl, {
    scope: baseUrl.pathname,
  });
  await navigator.serviceWorker.ready;
  if (!registration.active) {
    throw new Error("The offline service worker did not become active.");
  }

  await saveOfflineContent({ areas, panoramas });
  let persistentStorage = false;
  try {
    persistentStorage = await navigator.storage?.persist?.() ?? false;
  } catch {
    persistentStorage = false;
  }

  const [appCache, panoramaCache] = await Promise.all([
    caches.open(APP_CACHE_NAME),
    caches.open(PANORAMA_CACHE_NAME),
  ]);
  const baseManifestResponse = await fetch(new URL("offline-assets.json", baseUrl));
  if (!baseManifestResponse.ok) {
    throw new Error(`Could not load the offline app file list (HTTP ${baseManifestResponse.status}).`);
  }
  const assets = (await baseManifestResponse.json()) as string[];
  const appFileCount = new Set([
    baseUrl.href,
    ...assets.map((asset) => new URL(asset, baseUrl).href),
    new URL("offline-assets.json", baseUrl).href,
    new URL("sw.js", baseUrl).href,
    new URL("manifest.webmanifest", baseUrl).href,
    new URL("invenio-icon.svg", baseUrl).href,
  ]).size;
  const total = appFileCount + panoramas.length;
  let completed = 0;
  const updateProgress = () => {
    completed += 1;
    onProgress({ completed, total });
  };

  await cacheAppFiles(appCache, assets, updateProgress);
  for (const panorama of panoramas) {
    await cachePanorama(panoramaCache, panorama);
    updateProgress();
  }

  onProgress({ completed: total, total });
  return persistentStorage;
}

export async function hasOfflinePanoramas(panoramas: Panorama[]): Promise<boolean> {
  if (!("caches" in window)) return false;
  if (!("serviceWorker" in navigator) || !navigator.serviceWorker.controller) return false;
  const appCache = await caches.open(APP_CACHE_NAME);
  if (!await appCache.match(appBaseUrl().href)) return false;
  const cache = await caches.open(PANORAMA_CACHE_NAME);
  for (const panorama of panoramas) {
    if (!await cache.match(panoramaUrl(panorama.image_path))) return false;
  }
  return true;
}
