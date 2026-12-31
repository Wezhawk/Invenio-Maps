import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownRight,
  ArrowRight,
  Compass,
  Check,
  Download,
  ImagePlus,
  LoaderCircle,
  LogIn,
  LogOut,
  MapPin,
  Plus,
  ShieldCheck,
  X,
} from "lucide-react";
import type { Session } from "@supabase/supabase-js";
import {
  findDefaultPanorama,
  findNextPanorama,
  normalizeHeading,
} from "./lib/navigation";
import { errorMessage } from "./lib/errors";
import {
  hasOfflinePanoramas,
  loadOfflineContent,
  saveAppForOffline,
  saveOfflineContent,
} from "./lib/offline";
import { readPanoramaMetadata } from "./lib/metadata";
import { createPanoramaPreview, panoramaPreviewPath } from "./lib/panoramaPreview";
import {
  isSupabaseConfigured,
  panoramaUrl,
  supabase,
  type Area,
  type Panorama,
} from "./lib/supabase";
import packageInfo from "../package.json";

const PanoramaViewer = lazy(() => import("./components/PanoramaViewer"));

type DraftMetadata = {
  latitude: string;
  longitude: string;
  heading: string;
  cameraPitch: string;
  altitude: string;
};

type PendingUpload = {
  id: string;
  file: File;
  metadata: DraftMetadata;
  metadataLoading: boolean;
  metadataError: string;
};

const emptyMetadata: DraftMetadata = {
  latitude: "",
  longitude: "",
  heading: "0",
  cameraPitch: "",
  altitude: "",
};

function App() {
  const [areas, setAreas] = useState<Area[]>([]);
  const [panoramas, setPanoramas] = useState<Panorama[]>([]);
  const [session, setSession] = useState<Session | null>(null);
  const [selectedArea, setSelectedArea] = useState<string | null>(null);
  const [activePanorama, setActivePanorama] = useState<Panorama | null>(null);
  const [viewHeading, setViewHeading] = useState(0);
  const [adminOpen, setAdminOpen] = useState(false);
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [areaName, setAreaName] = useState("");
  const [areaDescription, setAreaDescription] = useState("");
  const [uploadArea, setUploadArea] = useState("");
  const [pendingUploads, setPendingUploads] = useState<PendingUpload[]>([]);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [previewBackfillStatus, setPreviewBackfillStatus] = useState("");
  const [savingOffline, setSavingOffline] = useState(false);
  const [offlineProgress, setOfflineProgress] = useState({ completed: 0, total: 0 });
  const [offlineSaved, setOfflineSaved] = useState(false);
  const previewBackfillSession = useRef<string | null>(null);
  const preloadedPreviewUrls = useRef(new Set<string>());
  const sessionUserId = session?.user.id;

  const loadContent = useCallback(async () => {
    if (!supabase) {
      setLoading(false);
      return;
    }
    setError("");
    if (!navigator.onLine) {
      const offlineContent = await loadOfflineContent();
      if (!offlineContent) {
        throw new Error("No saved area list is available. Reconnect and choose Save offline first.");
      }
      setAreas(offlineContent.areas);
      setPanoramas(offlineContent.panoramas);
      setMessage("Showing saved offline content.");
      setLoading(false);
      return;
    }

    let loadedAreas: Area[];
    let loadedPanoramas: Panorama[];
    try {
      const [areaResult, panoramaResult] = await Promise.all([
        supabase.from("areas").select("*").order("created_at", { ascending: false }),
        supabase.from("panoramas").select("*").order("created_at", { ascending: false }),
      ]);
      if (areaResult.error) throw areaResult.error;
      if (panoramaResult.error) throw panoramaResult.error;
      loadedAreas = (areaResult.data ?? []) as Area[];
      loadedPanoramas = (panoramaResult.data ?? []) as Panorama[];
    } catch (loadError) {
      let offlineContent;
      try {
        offlineContent = await loadOfflineContent();
      } catch (offlineError) {
        throw new Error(
          `${errorMessage(loadError)} Offline data could not be read: ${errorMessage(offlineError)}`,
        );
      }
      if (!offlineContent) throw loadError;
      setAreas(offlineContent.areas);
      setPanoramas(offlineContent.panoramas);
      setMessage("Showing saved offline content; the latest areas could not be loaded.");
      setLoading(false);
      return;
    }

    setAreas(loadedAreas);
    setPanoramas(loadedPanoramas);
    setLoading(false);
    try {
      await saveOfflineContent({ areas: loadedAreas, panoramas: loadedPanoramas });
    } catch (offlineError) {
      setMessage(`Content loaded, but offline area data could not be saved: ${errorMessage(offlineError)}`);
    }
  }, []);

  useEffect(() => {
    if (!supabase) {
      setLoading(false);
      return;
    }
    void supabase.auth.getSession().then(({ data, error: authError }) => {
      if (authError) {
        setError(authError.message);
        return;
      }
      setSession(data.session);
    });
    const { data } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
    });
    void loadContent().catch((loadError: Error) => {
      setError(loadError.message);
      setLoading(false);
    });
    return () => data.subscription.unsubscribe();
  }, [loadContent]);

  useEffect(() => {
    const client = supabase;
    if (!sessionUserId) {
      previewBackfillSession.current = null;
      return;
    }
    if (
      !client ||
      loading ||
      panoramas.length === 0 ||
      previewBackfillSession.current === sessionUserId
    ) {
      return;
    }

    previewBackfillSession.current = sessionUserId;
    let cancelled = false;
    const backfillPreviews = async () => {
      const { data: isAdmin, error: authorizationError } =
        await client.rpc("is_admin");
      if (cancelled) return;
      if (authorizationError) {
        setError(`Could not check admin access for panorama previews: ${authorizationError.message}`);
        return;
      }
      if (isAdmin !== true) return;

      setPreviewBackfillStatus("Checking previews for existing panoramas…");
      let completed = 0;
      let created = 0;
      const failures: string[] = [];

      for (const panorama of panoramas) {
        if (cancelled) return;
        try {
          const previewPath = panoramaPreviewPath(panorama.image_path);
          const previewPathParts = previewPath.split("/");
          const previewName = previewPathParts.pop();
          if (!previewName) throw new Error("Preview path has no filename.");
          const previewFolder = previewPathParts.join("/");
          const { data: existingPreviews, error: previewCheckError } =
            await client.storage.from("panoramas").list(
              previewFolder || undefined,
              { limit: 100, search: previewName },
            );
          if (previewCheckError) {
            throw new Error(`Preview check failed: ${previewCheckError.message}`);
          }
          const needsPreview = !existingPreviews.some(
            (file) => file.name === previewName,
          );
          const needsPitch = panorama.camera_pitch_degrees == null;
          let imageBlob: Blob | null = null;
          if (needsPreview || needsPitch) {
            const imageResponse = await fetch(panoramaUrl(panorama.image_path));
            if (!imageResponse.ok) {
              throw new Error(`Image download failed with HTTP ${imageResponse.status}.`);
            }
            imageBlob = await imageResponse.blob();
            if (cancelled) return;
          }

          if (needsPitch && imageBlob) {
            try {
              const metadata = await readPanoramaMetadata(imageBlob);
              if (cancelled) return;
              const cameraPitch = metadata.cameraPitchDegrees ?? 0;
              const { error: updateError } = await client
                .from("panoramas")
                .update({ camera_pitch_degrees: cameraPitch })
                .eq("id", panorama.id);
              if (updateError) throw updateError;
              setPanoramas((current) =>
                current.map((item) =>
                  item.id === panorama.id
                    ? { ...item, camera_pitch_degrees: cameraPitch }
                    : item,
                ),
              );
              setActivePanorama((current) =>
                current?.id === panorama.id
                  ? { ...current, camera_pitch_degrees: cameraPitch }
                  : current,
              );
            } catch (pitchError) {
              const detail = errorMessage(pitchError);
              failures.push(`${panorama.title}: could not save pitch metadata (${detail}).`);
            }
          }

          if (needsPreview && imageBlob) {
            try {
              const preview = await createPanoramaPreview(imageBlob);
              if (cancelled) return;
              const { error: uploadError } = await client.storage
                .from("panoramas")
                .upload(previewPath, preview, {
                  cacheControl: "3600",
                  contentType: "image/jpeg",
                  upsert: false,
                });
              if (uploadError) throw uploadError;
              created += 1;
            } catch (previewError) {
              const detail = errorMessage(previewError);
              failures.push(`${panorama.title}: preview creation failed (${detail}).`);
            }
          }
          completed += 1;
        } catch (backfillError) {
          const detail = errorMessage(backfillError);
          failures.push(`${panorama.title}: ${detail}`);
          completed += 1;
        }

        if (completed % 5 === 0 || completed === panoramas.length) {
          setPreviewBackfillStatus(
            `Checking panorama previews (${completed}/${panoramas.length})…`,
          );
        }
      }

      if (cancelled) return;
      if (failures.length) {
        const detail = failures.slice(0, 3).join(" ");
        const remaining =
          failures.length > 3 ? ` And ${failures.length - 3} more failed.` : "";
        setPreviewBackfillStatus("");
        setError(
          `Generated ${created} previews; ${failures.length} could not be processed. ${detail}${remaining}`,
        );
      } else {
        setPreviewBackfillStatus(
          created
            ? `Generated previews for ${created} existing panoramas.`
            : "",
        );
      }
    };

    void backfillPreviews();
    return () => {
      cancelled = true;
    };
  }, [loading, sessionUserId]);

  useEffect(() => {
    if (loading || panoramas.length === 0) return;
    void hasOfflinePanoramas(panoramas)
      .then(setOfflineSaved)
      .catch((offlineError: Error) => {
        setError(`Could not check the saved offline copy: ${errorMessage(offlineError)}`);
      });
  }, [loading, panoramas]);

  const visibleAreas = useMemo(
    () => areas.filter((area) => panoramas.some((pano) => pano.area_id === area.id)),
    [areas, panoramas],
  );
  const shownArea = areas.find((area) => area.id === selectedArea) ?? null;
  const areaPanoramas = useMemo(
    () => panoramas.filter((pano) => pano.area_id === selectedArea),
    [panoramas, selectedArea],
  );
  const activeAreaPanoramas = useMemo(
    () =>
      panoramas.filter(
        (panorama) => panorama.area_id === activePanorama?.area_id,
      ),
    [panoramas, activePanorama?.area_id],
  );

  useEffect(() => {
    if (!activePanorama) return;

    const timeout = window.setTimeout(() => {
      const directions = ["forward", "back", "left", "right"] as const;
      const candidates = new Map<string, Panorama>();

      for (const direction of directions) {
        const next = findNextPanorama(
          activePanorama,
          activeAreaPanoramas,
          viewHeading,
          direction,
        );
        if (next) candidates.set(next.id, next);
      }

      for (const candidate of candidates.values()) {
        const previewUrl = panoramaUrl(
          panoramaPreviewPath(candidate.image_path),
        );
        if (preloadedPreviewUrls.current.has(previewUrl)) continue;
        preloadedPreviewUrls.current.add(previewUrl);

        const previewImage = new Image();
        previewImage.decoding = "async";
        previewImage.fetchPriority = "low";
        previewImage.src = previewUrl;
      }
    }, 200);

    return () => window.clearTimeout(timeout);
  }, [activePanorama, activeAreaPanoramas, viewHeading]);

  const clearAlerts = () => {
    setError("");
    setMessage("");
    setPreviewBackfillStatus("");
  };

  const saveForOffline = async () => {
    if (savingOffline || panoramas.length === 0) return;
    clearAlerts();
    setOfflineSaved(false);
    setSavingOffline(true);
    setOfflineProgress({ completed: 0, total: 0 });
    try {
      const persistentStorage = await saveAppForOffline(
        areas,
        panoramas,
        setOfflineProgress,
      );
      setOfflineSaved(true);
      setMessage(
        `Saved the app and all ${panoramas.length} full-resolution panoramas for offline use.${persistentStorage ? " The browser marked this storage as persistent." : " The browser may clear saved data to free space."}`,
      );
    } catch (offlineError) {
      setError(errorMessage(offlineError));
    } finally {
      setSavingOffline(false);
    }
  };

  const signIn = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!supabase) return;
    clearAlerts();
    setWorking(true);
    const { error: authError } = await supabase.auth.signInWithPassword({
      email: loginEmail.trim(),
      password: loginPassword,
    });
    setWorking(false);
    if (authError) setError(authError.message);
    else {
      setLoginPassword("");
      setMessage("Signed in. Admin tools are available if this account is authorized.");
    }
  };

  const signOut = async () => {
    if (!supabase) return;
    const { error: authError } = await supabase.auth.signOut();
    if (authError) setError(authError.message);
    else setMessage("Signed out.");
  };

  const createArea = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!supabase || !areaName.trim()) return;
    clearAlerts();
    setWorking(true);
    const { error: insertError } = await supabase
      .from("areas")
      .insert({ name: areaName.trim(), description: areaDescription.trim() });
    setWorking(false);
    if (insertError) {
      setError(insertError.message);
      return;
    }
    setAreaName("");
    setAreaDescription("");
    setMessage("Area created.");
    try {
      await loadContent();
    } catch (loadError) {
      setError((loadError as Error).message);
    }
  };

  const setAreaDefaultPanorama = async (areaId: string, panoramaId: string) => {
    if (!supabase) return;
    if (
      panoramaId &&
      !panoramas.some(
        (panorama) => panorama.id === panoramaId && panorama.area_id === areaId,
      )
    ) {
      setError("Choose a panorama from this area.");
      return;
    }

    clearAlerts();
    setWorking(true);
    const { error: updateError } = await supabase
      .from("areas")
      .update({ default_panorama_id: panoramaId || null })
      .eq("id", areaId);
    setWorking(false);
    if (updateError) {
      setError(updateError.message);
      return;
    }

    setAreas((current) =>
      current.map((area) =>
        area.id === areaId
          ? { ...area, default_panorama_id: panoramaId || null }
          : area,
      ),
    );
    setMessage("Default panorama updated.");
  };

  const chooseFiles = async (files: File[]) => {
    clearAlerts();
    const newUploads = files.map((file) => ({
      id: crypto.randomUUID(),
      file,
      metadata: emptyMetadata,
      metadataLoading: true,
      metadataError: "",
    }));
    setPendingUploads((current) => [...current, ...newUploads]);
    for (const upload of newUploads) {
      try {
        const metadata = await readPanoramaMetadata(upload.file);
        setPendingUploads((current) =>
          current.map((item) =>
            item.id === upload.id
              ? {
                  ...item,
                  metadataLoading: false,
                  metadata: {
                    latitude: metadata.latitude?.toString() ?? "",
                    longitude: metadata.longitude?.toString() ?? "",
                    heading: metadata.headingDegrees.toString(),
                    cameraPitch: metadata.cameraPitchDegrees?.toString() ?? "",
                    altitude: metadata.altitudeMeters?.toString() ?? "",
                  },
                }
              : item,
          ),
        );
      } catch (metadataError) {
        setPendingUploads((current) =>
          current.map((item) =>
            item.id === upload.id
              ? {
                  ...item,
                  metadataLoading: false,
                  metadataError: `Could not read image metadata: ${(metadataError as Error).message}`,
                }
              : item,
          ),
        );
      }
    }
  };

  const uploadPanorama = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!supabase || pendingUploads.length === 0 || !uploadArea) return;
    const invalidUpload = pendingUploads.find(({ metadata }) => {
      const latitude = Number(metadata.latitude);
      const longitude = Number(metadata.longitude);
      const heading = Number(metadata.heading);
      const cameraPitch =
        metadata.cameraPitch.trim() === "" ? null : Number(metadata.cameraPitch);
      const altitude = metadata.altitude.trim() === "" ? null : Number(metadata.altitude);
      return (
        !Number.isFinite(latitude) ||
        latitude < -90 ||
        latitude > 90 ||
        !Number.isFinite(longitude) ||
        longitude < -180 ||
        longitude > 180 ||
        !Number.isFinite(heading) ||
        (cameraPitch !== null &&
          (!Number.isFinite(cameraPitch) || cameraPitch < -90 || cameraPitch > 90)) ||
        (altitude !== null && !Number.isFinite(altitude))
      );
    });
    if (invalidUpload) {
      setError(`Enter valid location and facing values for ${invalidUpload.file.name}.`);
      return;
    }

    clearAlerts();
    setWorking(true);
    const failures: string[] = [];
    const warnings: string[] = [];
    const failedUploadIds: string[] = [];
    let uploadedCount = 0;
    for (const upload of pendingUploads) {
      const { file, metadata } = upload;
      const latitude = Number(metadata.latitude);
      const longitude = Number(metadata.longitude);
      const heading = Number(metadata.heading);
      const cameraPitch =
        metadata.cameraPitch.trim() === "" ? null : Number(metadata.cameraPitch);
      const altitude = metadata.altitude.trim() === "" ? null : Number(metadata.altitude);
      const extension = file.name.split(".").pop()?.toLowerCase() || "jpg";
      const imagePath = `${uploadArea}/${crypto.randomUUID()}.${extension}`;
      const previewPath = panoramaPreviewPath(imagePath);
      let previewBlob: Blob | null = null;
      try {
        previewBlob = await createPanoramaPreview(file);
      } catch (previewError) {
        const detail = errorMessage(previewError);
        warnings.push(`${file.name}: preview could not be generated (${detail}).`);
      }

      const [imageResult, previewResult] = await Promise.all([
        supabase.storage.from("panoramas").upload(imagePath, file, {
          cacheControl: "3600",
          contentType: file.type || "image/jpeg",
          upsert: false,
        }),
        previewBlob
          ? supabase.storage.from("panoramas").upload(previewPath, previewBlob, {
              cacheControl: "3600",
              contentType: "image/jpeg",
              upsert: false,
            })
          : Promise.resolve({ error: null }),
      ]);
      const { error: storageError } = imageResult;
      if (storageError) {
        failedUploadIds.push(upload.id);
        const cleanupError =
          previewBlob && !previewResult.error
            ? (
                await supabase.storage
                  .from("panoramas")
                  .remove([previewPath])
              ).error
            : null;
        failures.push(
          cleanupError
            ? `${file.name}: image upload failed (${storageError.message}); preview cleanup failed (${cleanupError.message}).`
            : `${file.name}: ${storageError.message}`,
        );
        continue;
      }

      const uploadedPaths = [imagePath];
      if (previewBlob && !previewResult.error) uploadedPaths.push(previewPath);
      else if (previewResult.error) {
        warnings.push(`${file.name}: preview upload failed (${previewResult.error.message}).`);
      }

      const { error: recordError } = await supabase.from("panoramas").insert({
        area_id: uploadArea,
        title: file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " "),
        image_path: imagePath,
        latitude,
        longitude,
        heading_degrees: normalizeHeading(heading),
        camera_pitch_degrees: cameraPitch,
        altitude_m: altitude,
      });
      if (recordError) {
        failedUploadIds.push(upload.id);
        const { error: cleanupError } = await supabase.storage
          .from("panoramas")
          .remove(uploadedPaths);
        failures.push(
          cleanupError
            ? `${file.name}: metadata save failed (${recordError.message}); uploaded image cleanup failed (${cleanupError.message}).`
            : `${file.name}: metadata save failed (${recordError.message}).`,
        );
        continue;
      }
      uploadedCount += 1;
    }

    setWorking(false);
    setPendingUploads((current) =>
      current.filter((upload) => failedUploadIds.includes(upload.id)),
    );
    const summary = failures.length
      ? `${uploadedCount} of ${pendingUploads.length} panoramas uploaded. ${failures.join(" ")}`
      : `${uploadedCount} panoramas uploaded.`;
    setMessage([summary, ...warnings].join(" "));
    try {
      await loadContent();
    } catch (loadError) {
      setError((loadError as Error).message);
    }
  };

  const updateUploadMetadata = (
    id: string,
    field: keyof DraftMetadata,
    value: string,
  ) => {
    setPendingUploads((current) =>
      current.map((upload) =>
        upload.id === id
          ? { ...upload, metadata: { ...upload.metadata, [field]: value } }
          : upload,
      ),
    );
  };

  const removePanorama = async (panorama: Panorama) => {
    if (!supabase || !window.confirm(`Remove “${panorama.title}”?`)) return;
    clearAlerts();
    setWorking(true);
    const { error: storageError } = await supabase.storage
      .from("panoramas")
      .remove([panorama.image_path, panoramaPreviewPath(panorama.image_path)]);
    if (storageError) {
      setWorking(false);
      setError(storageError.message);
      return;
    }
    const { error: recordError } = await supabase
      .from("panoramas")
      .delete()
      .eq("id", panorama.id);
    setWorking(false);
    if (recordError) {
      setError(`Image removed, but its panorama record could not be deleted: ${recordError.message}`);
      return;
    }
    setMessage("Panorama removed.");
    if (activePanorama?.id === panorama.id) setActivePanorama(null);
    try {
      await loadContent();
    } catch (loadError) {
      setError((loadError as Error).message);
    }
  };

  const move = (direction: "forward" | "back" | "left" | "right") => {
    if (!activePanorama) return;
    const next = findNextPanorama(
      activePanorama,
      activeAreaPanoramas,
      viewHeading,
      direction,
    );
    if (!next) {
      const areaName =
        areas.find((area) => area.id === activePanorama.area_id)?.name ??
        "this area";
      setMessage(`No panorama in that direction in ${areaName}.`);
      return;
    }
    setActivePanorama(next);
    clearAlerts();
  };

  const openArea = (area: Area) => {
    const defaultPanorama = findDefaultPanorama(area, panoramas);
    if (!defaultPanorama) {
      setSelectedArea(area.id);
      return;
    }

    clearAlerts();
    setActivePanorama(defaultPanorama);
    setViewHeading(defaultPanorama.heading_degrees);
  };

  if (activePanorama) {
    return (
      <Suspense
        fallback={
          <div className="viewer-loading">
            <img src={panoramaUrl(activePanorama.image_path)} alt="" />
            <span>Opening panorama…</span>
          </div>
        }
      >
        <PanoramaViewer
          panorama={activePanorama}
          panoramas={activeAreaPanoramas}
          viewHeading={viewHeading}
          onExit={() => setActivePanorama(null)}
          onMove={move}
          onViewHeading={setViewHeading}
          notice={previewBackfillStatus || message}
        />
      </Suspense>
    );
  }

  return (
    <main className="site-shell">
      <header className="site-header">
        <a
          className="brand"
          href="#home"
          onClick={(event) => {
            event.preventDefault();
            setSelectedArea(null);
          }}
          aria-label="Invenio Maps home"
        >
          <span className="brand-mark"><Compass size={21} strokeWidth={1.7} /></span>
          <span>INVENIO <b>MAPS</b></span>
        </a>
        <nav className="header-actions">
          {isSupabaseConfigured && panoramas.length > 0 && (
            <button
              className="header-link offline-button"
              onClick={() => void saveForOffline()}
              disabled={savingOffline || loading || working}
              title="Downloads the app and all full-resolution panoramas. Uses browser storage."
              aria-label={savingOffline ? "Saving offline copy" : "Save app and panoramas for offline use"}
              aria-busy={savingOffline}
            >
              {savingOffline ? <LoaderCircle className="offline-spinner" size={16} /> : offlineSaved ? <Check size={16} /> : <Download size={16} />}
              <span>
                {savingOffline
                  ? `Saving ${offlineProgress.completed}/${offlineProgress.total}`
                  : offlineSaved
                    ? "Saved offline"
                    : "Save offline"}
              </span>
            </button>
          )}
          {session ? (
            <button className="header-link" onClick={() => setAdminOpen((open) => !open)}>
              <ShieldCheck size={16} /> Admin
            </button>
          ) : (
            <button className="header-link" onClick={() => setAdminOpen((open) => !open)}>
              <LogIn size={16} /> Admin sign in
            </button>
          )}
        </nav>
      </header>

      <section className={`hero ${shownArea ? "hero-compact" : ""}`}>
        <div className="hero-wash" />
        <div className="hero-content">
          <div className="eyebrow hero-eyebrow"><span /> FIELD NOTES, FROM ABOVE</div>
          <h1>{shownArea ? shownArea.name : <>A place is more<br />than a pin on a map.</>}</h1>
          <p>
            {shownArea
              ? shownArea.description || "Move through this place, one panorama at a time."
              : "Step inside a landscape. Explore it from the air, one connected panorama at a time."}
          </p>
          <div className="hero-meta">
            <span><MapPin size={14} /> {shownArea ? `${areaPanoramas.length} viewpoints` : `${visibleAreas.length} areas to explore`}</span>
            {!shownArea && <span className="hero-divider" />}
            {!shownArea && <span>Curated aerial perspectives</span>}
          </div>
          {shownArea && (
            <button className="text-button" onClick={() => setSelectedArea(null)}>
              ← Back to all areas
            </button>
          )}
        </div>
        <div className="hero-index"><span>01</span> / EXPLORE</div>
      </section>

      {(error || previewBackfillStatus || message || savingOffline) && (
        <div className={`alert ${error ? "alert-error" : "alert-success"}`} role="status">
          {error ||
            previewBackfillStatus ||
            (savingOffline
              ? `Saving offline copy (${offlineProgress.completed}/${offlineProgress.total})…`
              : message)}
          <button aria-label="Dismiss message" onClick={clearAlerts}><X size={15} /></button>
        </div>
      )}

      <section className="explore-section">
        <div className="section-heading">
          <div>
            <div className="eyebrow">{shownArea ? "THE VIEWPOINTS" : "PLACES TO EXPLORE"}</div>
            <h2>{shownArea ? "Around here" : "Open an area"}</h2>
          </div>
          {shownArea && <span className="section-count">{areaPanoramas.length} panoramas</span>}
        </div>

        {!isSupabaseConfigured ? (
          <div className="empty-state setup-state">
            <span className="empty-icon"><Compass size={23} /></span>
            <h3>Your map starts here.</h3>
            <p>Connect a Supabase project to publish areas and panorama spheres. Setup steps are in the project README.</p>
            <button className="outline-button" onClick={() => setAdminOpen(true)}>View admin setup</button>
          </div>
        ) : loading ? (
          <div className="loading-state"><span className="spinner" /> Loading places</div>
        ) : shownArea ? (
          areaPanoramas.length ? (
            <div className="panorama-grid">
              {areaPanoramas.map((panorama, index) => (
                <article className="panorama-card" key={panorama.id}>
                  <button className="panorama-image" onClick={() => {
                    clearAlerts();
                    setActivePanorama(panorama);
                    setViewHeading(panorama.heading_degrees);
                  }}>
                    <img src={panoramaUrl(panorama.image_path)} alt="" loading="lazy" />
                    <span className="image-number">{String(index + 1).padStart(2, "0")}</span>
                    <span className="image-open"><ArrowDownRight size={22} /></span>
                  </button>
                  <div className="card-caption">
                    <div><h3>{panorama.title}</h3><span>{panorama.latitude === null ? "Location not set" : `${panorama.latitude.toFixed(5)}, ${panorama.longitude?.toFixed(5)}`}</span></div>
                    {session && <button className="icon-button delete-button" onClick={() => void removePanorama(panorama)} aria-label={`Remove ${panorama.title}`} title="Remove panorama"><X size={16} /></button>}
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <div className="empty-state">
              <span className="empty-icon"><ImagePlus size={23} /></span>
              <h3>No panoramas here yet.</h3>
              <p>Admins can add the first viewpoint from the admin panel.</p>
              <button className="outline-button" onClick={() => setAdminOpen(true)}>Open admin tools</button>
            </div>
          )
        ) : visibleAreas.length ? (
          <div className="area-grid">
            {visibleAreas.map((area, index) => {
              const areaImages = panoramas.filter((pano) => pano.area_id === area.id);
              const cover = areaImages[0];
              return (
                <article className="area-card" key={area.id}>
                  <button className="area-card-open" onClick={() => openArea(area)}>
                    <div className="area-image">
                      {cover && <img src={panoramaUrl(cover.image_path)} alt="" loading="lazy" />}
                      <span className="image-number">{String(index + 1).padStart(2, "0")}</span>
                      <span className="area-arrow"><ArrowRight size={19} /></span>
                    </div>
                    <div className="area-caption">
                      <div><h3>{area.name}</h3><p>{area.description || `${areaImages.length} aerial viewpoints`}</p></div>
                      <span className="area-total">{String(areaImages.length).padStart(2, "0")} <small>VIEWS</small></span>
                    </div>
                  </button>
                  <div className="area-card-actions">
                    <button
                      className="area-list-button"
                      onClick={() => setSelectedArea(area.id)}
                    >
                      List all <ArrowRight size={14} />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="empty-state">
            <span className="empty-icon"><MapPin size={23} /></span>
            <h3>No areas published yet.</h3>
            <p>Check back soon for the first place to explore.</p>
          </div>
        )}
      </section>

      {adminOpen && (
        <div className="modal-backdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setAdminOpen(false);
        }}>
          <section className="admin-panel" role="dialog" aria-modal="true" aria-labelledby="admin-title">
            <div className="admin-heading">
              <div><div className="eyebrow">INVENIO MAPS</div><h2 id="admin-title">Admin workspace</h2></div>
              <button className="icon-button" onClick={() => setAdminOpen(false)} aria-label="Close admin workspace"><X size={19} /></button>
            </div>
            {!isSupabaseConfigured ? (
              <div className="setup-instructions">
                <h3>Connect Supabase to get started</h3>
                <ol>
                  <li>Create a Supabase project and run <code>supabase/schema.sql</code> in its SQL Editor.</li>
                  <li>Create an admin user in Authentication → Users, then add its user ID to <code>public.admin_users</code> as shown in the README.</li>
                  <li>Copy the project URL and publishable/anon key into <code>.env</code> for local development and GitHub Actions secrets for deployment.</li>
                </ol>
              </div>
            ) : !session ? (
              <form className="admin-form" onSubmit={(event) => void signIn(event)}>
                <p className="form-intro">Sign in with an account already added to the admin allowlist.</p>
                <label>Email<input type="email" autoComplete="username" value={loginEmail} onChange={(event) => setLoginEmail(event.target.value)} required /></label>
                <label>Password<input type="password" autoComplete="current-password" value={loginPassword} onChange={(event) => setLoginPassword(event.target.value)} required /></label>
                <button className="primary-button" disabled={working}>{working ? "Signing in…" : "Sign in"}</button>
              </form>
            ) : (
              <div className="admin-body">
                <div className="signed-in"><span><ShieldCheck size={16} /> Signed in as {session.user.email}</span><button className="quiet-button" onClick={() => void signOut()}><LogOut size={14} /> Sign out</button></div>
                <form className="admin-form admin-section" onSubmit={(event) => void createArea(event)}>
                  <div className="admin-section-heading"><h3>Create an area</h3><span>01</span></div>
                  <label>Area name<input value={areaName} onChange={(event) => setAreaName(event.target.value)} placeholder="e.g. North Ridge" required maxLength={100} /></label>
                  <label>Description <span className="optional">optional</span><textarea value={areaDescription} onChange={(event) => setAreaDescription(event.target.value)} placeholder="A short introduction to this place" rows={2} maxLength={500} /></label>
                  <button className="primary-button" disabled={working}><Plus size={16} /> Create area</button>
                </form>
                <form className="admin-form admin-section" onSubmit={(event) => void uploadPanorama(event)}>
                  <div className="admin-section-heading"><h3>Add a panorama</h3><span>02</span></div>
                  {areas.length === 0 ? <p className="form-note">Create an area before uploading a panorama.</p> : (
                    <>
                      <label>Area<select value={uploadArea} onChange={(event) => setUploadArea(event.target.value)} disabled={working} required>
                        <option value="">Choose an area</option>
                        {areas.map((area) => <option value={area.id} key={area.id}>{area.name}</option>)}
                      </select></label>
                      <label className="file-picker">
                        Panorama images
                        <span className="file-drop">
                          <ImagePlus size={20} />
                          <strong>
                            {pendingUploads.length
                              ? `${pendingUploads.length} image${pendingUploads.length === 1 ? "" : "s"} selected`
                              : "Choose equirectangular images"}
                          </strong>
                          <small>Choose multiple JPEG or PNG files · GPS metadata is read when available</small>
                        </span>
                        <input
                          type="file"
                          accept="image/jpeg,image/png,.jpg,.jpeg,.png"
                          multiple
                          disabled={working || pendingUploads.some((upload) => upload.metadataLoading)}
                          onChange={(event) => {
                            const files = Array.from(event.currentTarget.files ?? []);
                            event.currentTarget.value = "";
                            void chooseFiles(files);
                          }}
                        />
                      </label>
                      {pendingUploads.map((upload) => (
                        <div className="metadata-fields" key={upload.id}>
                          <div className="upload-file-heading">
                            <p>
                              {upload.file.name}
                              <span>
                                {upload.metadataError ||
                                  (upload.metadataLoading
                                    ? "Reading image metadata…"
                                    : "Review or edit the position, facing, and image-center pitch.")}
                              </span>
                            </p>
                            <button
                              type="button"
                              className="icon-button"
                              aria-label={`Remove ${upload.file.name} from upload`}
                              disabled={working}
                              onClick={() =>
                                setPendingUploads((current) =>
                                  current.filter((item) => item.id !== upload.id),
                                )
                              }
                            >
                              <X size={15} />
                            </button>
                          </div>
                          <div className="field-pair">
                            <label>Latitude<input type="number" step="any" min="-90" max="90" value={upload.metadata.latitude} onChange={(event) => updateUploadMetadata(upload.id, "latitude", event.target.value)} disabled={working || upload.metadataLoading} required /></label>
                            <label>Longitude<input type="number" step="any" min="-180" max="180" value={upload.metadata.longitude} onChange={(event) => updateUploadMetadata(upload.id, "longitude", event.target.value)} disabled={working || upload.metadataLoading} required /></label>
                          </div>
                          <div className="field-pair">
                            <label>Facing (° from north)<input type="number" step="any" value={upload.metadata.heading} onChange={(event) => updateUploadMetadata(upload.id, "heading", event.target.value)} disabled={working || upload.metadataLoading} required /></label>
                            <label>Image-center pitch (°)<span className="optional">optional</span><input type="number" step="any" min="-90" max="90" value={upload.metadata.cameraPitch} onChange={(event) => updateUploadMetadata(upload.id, "cameraPitch", event.target.value)} disabled={working || upload.metadataLoading} /></label>
                            <label>Altitude (m) <span className="optional">optional</span><input type="number" step="any" value={upload.metadata.altitude} onChange={(event) => updateUploadMetadata(upload.id, "altitude", event.target.value)} disabled={working || upload.metadataLoading} /></label>
                          </div>
                        </div>
                      ))}
                      <button className="primary-button" disabled={working || !pendingUploads.length || pendingUploads.some((upload) => upload.metadataLoading) || !uploadArea}><ImagePlus size={16} /> {working ? "Uploading…" : pendingUploads.length ? `Upload ${pendingUploads.length} panorama${pendingUploads.length === 1 ? "" : "s"}` : "Upload panoramas"}</button>
                    </>
                  )}
                </form>
                <section className="admin-form admin-section">
                  <div className="admin-section-heading"><h3>Default panoramas</h3><span>03</span></div>
                  <p className="form-note">Choose what opens when a visitor clicks an area. Leave it on the list to show all panoramas first.</p>
                  {areas.map((area) => {
                    const areaImages = panoramas.filter(
                      (panorama) => panorama.area_id === area.id,
                    );
                    return (
                      <label key={area.id}>
                        {area.name}
                        <select
                          value={area.default_panorama_id ?? ""}
                          onChange={(event) =>
                            void setAreaDefaultPanorama(area.id, event.target.value)
                          }
                          disabled={working || areaImages.length === 0}
                        >
                          <option value="">Show panorama list</option>
                          {areaImages.map((panorama) => (
                            <option value={panorama.id} key={panorama.id}>
                              {panorama.title}
                            </option>
                          ))}
                        </select>
                      </label>
                    );
                  })}
                </section>
              </div>
            )}
          </section>
        </div>
      )}
      <footer className="site-footer">
        <a className="brand footer-brand" href="#home"><span className="brand-mark"><Compass size={18} /></span><span>INVENIO <b>MAPS</b></span></a>
        <span>Grounded in place. Open to explore.</span>
        <span>v{packageInfo.version}</span>
        <span>© {new Date().getFullYear()} Invenio Maps</span>
      </footer>
    </main>
  );
}

export default App;
