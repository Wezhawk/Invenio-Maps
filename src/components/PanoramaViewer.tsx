import { lazy, Suspense, useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { angleDifference, normalizeHeading } from "../lib/navigation";
import { panoramaPreviewPath } from "../lib/panoramaPreview";
import type { Panorama } from "../lib/supabase";
import { panoramaUrl } from "../lib/supabase";

const PanoramaMiniMap = lazy(() => import("./PanoramaMiniMap"));

type Props = {
  panorama: Panorama;
  panoramas: Panorama[];
  viewHeading: number;
  onExit: () => void;
  onMove: (direction: "forward" | "back" | "left" | "right") => void;
  onViewHeading: (heading: number) => void;
  notice: string;
};

export default function PanoramaViewer({
  panorama,
  viewHeading,
  onExit,
  onMove,
  onViewHeading,
  notice,
  panoramas,
}: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const yawRef = useRef(0);
  const pitchRef = useRef(0);
  const imagePitchRef = useRef(panorama.camera_pitch_degrees ?? 0);
  imagePitchRef.current = panorama.camera_pitch_degrees ?? 0;
  const viewHeadingRef = useRef(viewHeading);
  viewHeadingRef.current = viewHeading;
  const pointerRef = useRef({ active: false, x: 0, y: 0 });
  const [imageLoaded, setImageLoaded] = useState(false);
  const [imageError, setImageError] = useState("");
  const [fallbackImageUrl, setFallbackImageUrl] = useState(() =>
    panoramaUrl(panorama.image_path),
  );

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    host.focus();
    yawRef.current = angleDifference(
      viewHeadingRef.current,
      panorama.heading_degrees,
    );
    setImageLoaded(false);
    setImageError("");

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(72, 1, 0.1, 1100);
    camera.rotation.order = "YXZ";
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.domElement.classList.add("viewer-canvas-hidden");
    host.appendChild(renderer.domElement);

    const geometry = new THREE.SphereGeometry(500, 72, 48);
    const material = new THREE.MeshBasicMaterial({
      color: 0x101714,
      side: THREE.BackSide,
    });
    const sphere = new THREE.Mesh(geometry, material);
    scene.add(sphere);

    let disposed = false;
    let animationFrame = 0;
    let texture: THREE.Texture | null = null;
    let previewTexture: THREE.Texture | null = null;
    let fullImageStarted = false;
    const textureLoader = new THREE.TextureLoader();
    const loadFullImage = () => {
      if (disposed || fullImageStarted) return;
      fullImageStarted = true;
      textureLoader.load(
        panoramaUrl(panorama.image_path),
        (loadedTexture) => {
          if (disposed) {
            loadedTexture.dispose();
            return;
          }
          texture = loadedTexture;
          texture.colorSpace = THREE.SRGBColorSpace;
          texture.repeat.x = -1;
          texture.offset.x = 1;
          material.color.set(0xffffff);
          material.map = texture;
          material.needsUpdate = true;
          setFallbackImageUrl(panoramaUrl(panorama.image_path));
          renderer.domElement.classList.remove("viewer-canvas-hidden");
          previewTexture?.dispose();
          previewTexture = null;
          setImageLoaded(true);
        },
        undefined,
        (error) => {
          console.error("Could not load panorama image.", error);
          setImageError("This panorama could not be loaded. Check the image storage connection and try again.");
        },
      );
    };
    textureLoader.load(
      panoramaUrl(panoramaPreviewPath(panorama.image_path)),
      (loadedTexture) => {
        if (disposed) {
          loadedTexture.dispose();
          return;
        }
        previewTexture = loadedTexture;
        previewTexture.colorSpace = THREE.SRGBColorSpace;
        previewTexture.repeat.x = -1;
        previewTexture.offset.x = 1;
        material.color.set(0xffffff);
        material.map = previewTexture;
        material.needsUpdate = true;
        setFallbackImageUrl(
          panoramaUrl(panoramaPreviewPath(panorama.image_path)),
        );
        renderer.domElement.classList.remove("viewer-canvas-hidden");
        setImageLoaded(true);
        loadFullImage();
      },
      undefined,
      loadFullImage,
    );

    const resize = () => {
      const width = host.clientWidth;
      const height = host.clientHeight;
      if (!width || !height) return;
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height);
    };
    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(host);
    resize();

    const render = () => {
      animationFrame = window.requestAnimationFrame(render);
      camera.rotation.y = -Math.PI / 2 - (yawRef.current * Math.PI) / 180;
      camera.rotation.x =
        ((pitchRef.current - imagePitchRef.current) * Math.PI) / 180;
      renderer.render(scene, camera);
    };
    render();

    return () => {
      disposed = true;
      window.cancelAnimationFrame(animationFrame);
      resizeObserver.disconnect();
      texture?.dispose();
      previewTexture?.dispose();
      geometry.dispose();
      material.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      cameraRef.current = null;
    };
  }, [panorama.heading_degrees, panorama.id, panorama.image_path]);

  const updateHeading = () => {
    onViewHeading(normalizeHeading(panorama.heading_degrees + yawRef.current));
  };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("button, .viewer-topbar, .viewer-footer, .viewer-minimap")) return;
    pointerRef.current = { active: true, x: event.clientX, y: event.clientY };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!pointerRef.current.active) return;
    const dx = event.clientX - pointerRef.current.x;
    const dy = event.clientY - pointerRef.current.y;
    pointerRef.current.x = event.clientX;
    pointerRef.current.y = event.clientY;
    yawRef.current -= dx * 0.18;
    pitchRef.current = Math.max(-90, Math.min(90, pitchRef.current + dy * 0.14));
    updateHeading();
  };

  const stopPointer = () => {
    pointerRef.current.active = false;
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const directions: Record<string, "forward" | "back" | "left" | "right"> = {
      ArrowUp: "forward",
      ArrowDown: "back",
      ArrowLeft: "left",
      ArrowRight: "right",
    };
    const direction = directions[event.key];
    if (direction) {
      event.preventDefault();
      onMove(direction);
    } else if (event.key === "Escape") {
      onExit();
    }
  };

  return (
    <div
      className="viewer"
      ref={hostRef}
      role="application"
      aria-label={`Panorama viewer: ${panorama.title}`}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={stopPointer}
      onPointerCancel={stopPointer}
      onKeyDown={onKeyDown}
      onWheel={(event) => {
        if ((event.target as HTMLElement).closest(".viewer-minimap")) return;
        const camera = cameraRef.current;
        if (!camera) return;
        camera.fov = Math.max(42, Math.min(92, camera.fov + event.deltaY * 0.025));
        camera.updateProjectionMatrix();
      }}
    >
      <Suspense
        fallback={
          <div className="viewer-minimap viewer-minimap-empty">
            Loading map…
          </div>
        }
      >
        <PanoramaMiniMap
          panoramas={panoramas}
          currentPanoramaId={panorama.id}
        />
      </Suspense>
      <img
        className="viewer-fallback"
        src={fallbackImageUrl}
        alt=""
        aria-hidden="true"
        draggable={false}
      />
      {!imageLoaded && !imageError && <div className="viewer-status">Loading panorama…</div>}
      {imageError && <div className="viewer-status viewer-status-error">{imageError}</div>}
      {notice && <div className="viewer-notice" role="status">{notice}</div>}
      <div className="viewer-topbar">
        <button className="viewer-back" onClick={onExit}>
          <span aria-hidden="true">←</span> All areas
        </button>
        <div className="viewer-location">
          <span className="eyebrow">INVENIO MAPS</span>
          <strong>{panorama.title}</strong>
        </div>
        <span className="viewer-hint">Drag to pull · Scroll to zoom</span>
      </div>
      <div className="viewer-controls" aria-label="Move to a nearby panorama">
        <button
          className="direction-button direction-up"
          onClick={() => onMove("forward")}
          aria-label="Move forward"
          title="Move forward (↑)"
        >
          ↑
        </button>
        <button
          className="direction-button direction-left"
          onClick={() => onMove("left")}
          aria-label="Move left"
          title="Move left (←)"
        >
          ←
        </button>
        <button
          className="direction-button direction-down"
          onClick={() => onMove("back")}
          aria-label="Move backward"
          title="Move backward (↓)"
        >
          ↓
        </button>
        <button
          className="direction-button direction-right"
          onClick={() => onMove("right")}
          aria-label="Move right"
          title="Move right (→)"
        >
          →
        </button>
      </div>
      <div className="viewer-footer">
        <span>↑ ↓ ← → to move</span>
        <span>ESC to leave</span>
      </div>
    </div>
  );
}
