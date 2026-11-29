"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import {
  Box,
  Flame,
  Pause,
  Play,
  RotateCcw,
  Ruler,
  Sparkles,
  Sun,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Garment3DSlotId, Product } from "@/lib/types";
import {
  BodyScanDimensions,
  formatHeightFeetInches,
} from "@/lib/three/body-scan-analyzer";
import {
  Render3DVisualMode,
  Worn3DPieceSpec,
} from "@/lib/three/parametric-3d-engine";
import {
  analyzeExactAvatarFit,
  AvatarExactFitReport,
} from "@/lib/catalog/fit-intelligence";
import {
  ImmersiveLightingPresetId,
  MASTER_IMMERSIVE_LIGHTING_PRESETS,
  MASTER_LIGHTING_PRESET_ORDER,
  enforceRealisticAvatarAnatomy,
} from "@/lib/realism/master-avatar-clothing-realism";
import {
  hydrateProduct3DReconstructionSpec,
  resolveGarment3DSlot,
} from "@/lib/three/garment-3d-spec-builder";
import {
  applyAuthenticFabricPbrToMesh,
  applyStudioLightingMood,
  buildAnatomicalMeasurementRings,
  buildParametricAvatarMesh,
  calibrateAndMountGarmentMeshOnAvatar,
  computeAvatarLandmarksM,
  createSoftGroundShadowMesh,
  getAvatarGlbUrl,
  loadGlbTemplateCached,
  loadHtmlImageSafe,
  resolveProduct3DMeshTemplate,
  summarizeEquippedSlots,
} from "@/lib/three/true-glb-stage-engine";
import { loadStoredCustomerAvatar } from "@/lib/avatar/customer-avatar";

export interface Interactive3DAvatarStageProps {
  mode?: "avatar" | "product";
  dimensions: BodyScanDimensions;
  wornPieces?: Worn3DPieceSpec[];
  singleProduct?: Product;
  selectedSize?: string;
  visualMode?: Render3DVisualMode;
  onVisualModeChange?: (mode: Render3DVisualMode) => void;
  showMeasurementRings?: boolean;
  faceOvalDataUrl?: string | null;
  customAvatarTurntableMp4Url?: string | null;
  customAvatarTurntablePosterUrl?: string | null;
  autoSpinDefault?: boolean;
  externalSpinActive?: boolean;
  onAutoSpinChange?: (spinning: boolean) => void;
  initialYawDeg?: number;
  externalYawDeg?: number;
  externalYawSeq?: number;
  seamlessStage?: boolean;
  centerXFrac?: number;
  bottomReservePx?: number;
  ignoreLeftFraction?: number;
  inertiaSpin?: boolean;
  onYawChange?: (deg: number) => void;
  showHud?: boolean;
  compactHud?: boolean;
  focusProductId?: string | null;
  selectedProductId?: string | null;
  onSelectProduct?: (product: Product, fit?: AvatarExactFitReport) => void;
  /** Enforces strict per-slot isolation (always enabled in our true 3D GLB slot engine) */
  strictSlotIsolation?: boolean;
  className?: string;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function shortestAngleDeltaRad(fromRad: number, toRad: number): number {
  return Math.atan2(Math.sin(toRad - fromRad), Math.cos(toRad - fromRad));
}

/**
 * TRUE THREE.JS PARAMETRIC 3D HUMAN BODY + INDEPENDENT PER-SLOT 1-OF-1 `.GLB` STAGE
 * - Renders a real metric-calibrated 3D human body (`avatar_character.glb`) morphed across
 *   shoulders, bust, underbust, waist, hips, inseam, and height from customer body scans.
 * - Mounts each equipped clothing item into its own independent 3D slot (`top`, `bottom`,
 *   `dress`, `outerwear`, `shoes`, `bag`, `belt`) scaled in physical meters from `sizeChartInches`.
 * - Zero 2D outfit videos, zero spliced halves, zero unrequested companion garments, zero color bleed!
 */
export function Interactive3DAvatarStage({
  mode = "avatar",
  dimensions,
  wornPieces = [],
  singleProduct,
  selectedSize,
  visualMode: controlledVisualMode,
  onVisualModeChange,
  showMeasurementRings: propShowRings,
  faceOvalDataUrl,
  autoSpinDefault = false,
  externalSpinActive,
  onAutoSpinChange,
  initialYawDeg = 0,
  externalYawDeg,
  externalYawSeq,
  seamlessStage = false,
  centerXFrac = 0.5,
  bottomReservePx = 0,
  ignoreLeftFraction = 0,
  inertiaSpin = true,
  onYawChange,
  showHud = false,
  compactHud = false,
  selectedProductId,
  onSelectProduct,
  className = "",
}: Interactive3DAvatarStageProps) {
  const stageContainerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const onYawChangeRef = useRef(onYawChange);
  onYawChangeRef.current = onYawChange;
  const onSelectProductRef = useRef(onSelectProduct);
  onSelectProductRef.current = onSelectProduct;
  const onAutoSpinChangeRef = useRef(onAutoSpinChange);
  onAutoSpinChangeRef.current = onAutoSpinChange;

  const yawRef = useRef<number>((initialYawDeg * Math.PI) / 180);
  const targetYawRef = useRef<number>((initialYawDeg * Math.PI) / 180);
  const velYawRef = useRef<number>(0);
  const zoomRef = useRef<number>(1.0);
  const targetZoomRef = useRef<number>(1.0);

  const [internalVisualMode, setInternalVisualMode] =
    useState<Render3DVisualMode>("studio");
  const activeVisualMode = controlledVisualMode ?? internalVisualMode;
  const setVisualMode = useCallback(
    (m: Render3DVisualMode) => {
      setInternalVisualMode(m);
      onVisualModeChange?.(m);
    },
    [onVisualModeChange]
  );

  const [autoSpin, setAutoSpinState] = useState<boolean>(autoSpinDefault);
  const setAutoSpin = useCallback(
    (val: boolean | ((prev: boolean) => boolean)) => {
      setAutoSpinState((prev) => {
        const next = typeof val === "function" ? val(prev) : val;
        if (next !== prev) {
          onAutoSpinChangeRef.current?.(next);
        }
        return next;
      });
    },
    []
  );
  const autoSpinRef = useRef<boolean>(autoSpinDefault);
  autoSpinRef.current = autoSpin;

  useEffect(() => {
    if (typeof externalSpinActive === "boolean") {
      setAutoSpinState(externalSpinActive);
    }
  }, [externalSpinActive]);

  const [showRings, setShowRings] = useState<boolean>(Boolean(propShowRings));
  const effectiveShowRings = propShowRings ?? showRings;

  const [lightingPresetId, setLightingPresetId] =
    useState<ImmersiveLightingPresetId>("editorial_daylight");
  const activeLightingPreset =
    MASTER_IMMERSIVE_LIGHTING_PRESETS[lightingPresetId];
  const cycleLightingPreset = useCallback(() => {
    setLightingPresetId((prev) => {
      const idx = MASTER_LIGHTING_PRESET_ORDER.indexOf(prev);
      return MASTER_LIGHTING_PRESET_ORDER[
        (idx + 1) % MASTER_LIGHTING_PRESET_ORDER.length
      ];
    });
  }, []);

  const safeDimensions = useMemo(
    () => enforceRealisticAvatarAnatomy(dimensions),
    [dimensions]
  );

  const degBadgeRef = useRef<HTMLSpanElement | null>(null);
  const kickRenderRef = useRef<(() => void) | null>(null);

  const [framesReady, setFramesReady] = useState<boolean>(false);
  const [readyOutfitSig, setReadyOutfitSig] = useState<string>("");
  const [isLoadingScene, setIsLoadingScene] = useState<boolean>(true);
  const [tappedInfo, setTappedInfo] = useState<{
    product: Product;
    fit?: AvatarExactFitReport;
  } | null>(null);

  const targetSingleProd = useMemo(() => {
    const raw = singleProduct || wornPieces[0]?.product || null;
    return raw ? hydrateProduct3DReconstructionSpec(raw) : null;
  }, [singleProduct, wornPieces]);

  // Strict Independent Per-Slot Mapping: ONLY user-equipped slots mount onto the 3D body!
  const { slotSpecs, outfitSig } = useMemo(() => {
    if (mode === "product" && targetSingleProd) {
      return {
        slotSpecs: [
          {
            slot: resolveGarment3DSlot(targetSingleProd),
            product: targetSingleProd,
            selectedSize,
          },
        ],
        outfitSig: targetSingleProd.id,
      };
    }

    const chosen = new Map<
      Garment3DSlotId,
      { slot: Garment3DSlotId; product: Product; selectedSize?: string }
    >();
    let hasDress = false;

    for (const w of wornPieces) {
      const hydrated = hydrateProduct3DReconstructionSpec(w.product);
      const slot = resolveGarment3DSlot(hydrated);
      if (slot === "dress" && !hasDress) {
        hasDress = true;
        chosen.set("dress", {
          slot: "dress",
          product: hydrated,
          selectedSize: w.selectedSize || selectedSize,
        });
      } else if ((slot === "top" || slot === "bottom") && hasDress) {
        continue;
      } else if (!chosen.has(slot)) {
        chosen.set(slot, {
          slot,
          product: hydrated,
          selectedSize: w.selectedSize || selectedSize,
        });
      }
    }
    if (hasDress) {
      chosen.delete("top");
      chosen.delete("bottom");
    }

    const sig =
      wornPieces.map((w) => w.product.id).join("|") ||
      targetSingleProd?.id ||
      "base";

    return {
      slotSpecs: Array.from(chosen.values()),
      outfitSig: sig,
    };
  }, [mode, selectedSize, targetSingleProd, wornPieces]);

  const fitByProductId = useMemo(() => {
    const map = new Map<string, AvatarExactFitReport>();
    for (const entry of slotSpecs) {
      if (map.has(entry.product.id)) continue;
      map.set(
        entry.product.id,
        analyzeExactAvatarFit(
          {
            heightInches: safeDimensions.heightInches,
            shoulderInches: safeDimensions.shoulderInches,
            bustInches: safeDimensions.bustInches,
            waistInches: safeDimensions.waistInches,
            hipsInches: safeDimensions.hipsInches,
            shoeSize: safeDimensions.shoeSize,
          },
          entry.product,
          entry.selectedSize || selectedSize
        )
      );
    }
    return map;
  }, [safeDimensions, selectedSize, slotSpecs]);

  useEffect(() => {
    if (!selectedProductId) return;
    const found = slotSpecs.find((s) => s.product.id === selectedProductId)?.product;
    if (found) {
      setTappedInfo({
        product: found,
        fit: fitByProductId.get(found.id),
      });
    }
  }, [fitByProductId, selectedProductId, slotSpecs]);

  const prevYawSeqRef = useRef<number | undefined>(externalYawSeq);
  useEffect(() => {
    if (typeof externalYawDeg === "number") {
      setAutoSpin(false);
      velYawRef.current = 0;
      const desiredRad = (externalYawDeg * Math.PI) / 180;
      const seqChanged = externalYawSeq !== prevYawSeqRef.current;
      prevYawSeqRef.current = externalYawSeq;
      if (seamlessStage && seqChanged) {
        yawRef.current = desiredRad;
        targetYawRef.current = desiredRad;
      } else {
        targetYawRef.current =
          yawRef.current + shortestAngleDeltaRad(yawRef.current, desiredRad);
      }
      kickRenderRef.current?.();
    }
  }, [externalYawDeg, externalYawSeq, seamlessStage, setAutoSpin]);

  // Persistent Three.js WebGLRenderer, Scene, Camera, Lights, and Turntable Root
  const threeStateRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    turntableGroup: THREE.Group;
    keyLight: THREE.DirectionalLight;
    fillLight: THREE.DirectionalLight;
    rimLight: THREE.DirectionalLight;
    envRT: THREE.WebGLRenderTarget;
    subjectHeightM: number;
    subjectCenterYM: number;
  } | null>(null);

  useEffect(() => {
    const container = stageContainerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
      preserveDrawingBuffer: false,
    });
    renderer.setPixelRatio(Math.min(typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1, 2.5));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.toneMappingExposure = 1.0;

    const scene = new THREE.Scene();

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.0);
    keyLight.position.set(1.9, 2.9, 3.8);
    const fillLight = new THREE.DirectionalLight(0xf8fafc, 0.55);
    fillLight.position.set(-2.4, 1.9, 2.6);
    const rimLight = new THREE.DirectionalLight(0xfdf2f8, 0.45);
    rimLight.position.set(0.0, 2.6, -3.5);
    scene.add(keyLight, fillLight, rimLight);

    const turntableGroup = new THREE.Group();
    scene.add(turntableGroup);

    // 15° Editorial Fashion Portrait Telephoto Lens (95mm equiv — zero wide-angle barrel distortion!)
    const camera = new THREE.PerspectiveCamera(15, 1, 0.1, 35);

    threeStateRef.current = {
      renderer,
      scene,
      camera,
      turntableGroup,
      keyLight,
      fillLight,
      rimLight,
      envRT: null as unknown as THREE.WebGLRenderTarget,
      subjectHeightM: 1.5748,
      subjectCenterYM: 0.7874,
    };

    let rafId = 0;
    let lastTs = performance.now();

    const renderFrame = (now: number) => {
      rafId = 0;
      const st = threeStateRef.current;
      if (!st) return;

      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      let keepAnimating = false;

      if (autoSpinRef.current) {
        yawRef.current += dt * 0.82;
        targetYawRef.current = yawRef.current;
        keepAnimating = true;
      } else if (Math.abs(velYawRef.current) > 0.002) {
        yawRef.current += velYawRef.current * dt;
        targetYawRef.current = yawRef.current;
        velYawRef.current *= Math.pow(0.06, dt);
        keepAnimating = true;
      } else {
        velYawRef.current = 0;
        const deltaYaw = targetYawRef.current - yawRef.current;
        if (Math.abs(deltaYaw) > 0.0008) {
          yawRef.current += deltaYaw * Math.min(1, dt * 14);
          keepAnimating = true;
        } else {
          yawRef.current = targetYawRef.current;
        }
      }

      const deltaZoom = targetZoomRef.current - zoomRef.current;
      if (Math.abs(deltaZoom) > 0.001) {
        zoomRef.current += deltaZoom * Math.min(1, dt * 14);
        keepAnimating = true;
      } else {
        zoomRef.current = targetZoomRef.current;
      }

      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      if (canvas.width !== Math.floor(w * renderer.getPixelRatio()) || canvas.height !== Math.floor(h * renderer.getPixelRatio())) {
        renderer.setSize(w, h, false);
      }

      st.camera.aspect = w / h;
      const fovRad = (st.camera.fov * Math.PI) / 180;
      const usableHFrac = clamp((h - bottomReservePx) / Math.max(160, h), 0.62, 1.0);
      const fitDist =
        (st.subjectHeightM * 0.56) /
        (Math.tan(fovRad * 0.5) * usableHFrac * Math.max(0.55, zoomRef.current));

      // Support off-center horizontal framing (e.g. Runway `centerXFrac = 0.66`) via frustum view offset!
      if (Math.abs(centerXFrac - 0.5) > 0.005) {
        const shiftPx = (0.5 - centerXFrac) * w;
        st.camera.setViewOffset(w, h, shiftPx, 0, w, h);
      } else {
        st.camera.clearViewOffset();
      }

      const verticalShiftM = ((bottomReservePx * 0.45) / Math.max(200, h)) * st.subjectHeightM;
      st.camera.position.set(0, st.subjectCenterYM - verticalShiftM, fitDist);
      st.camera.lookAt(0, st.subjectCenterYM - verticalShiftM, 0);
      st.camera.updateProjectionMatrix();

      st.turntableGroup.rotation.y = yawRef.current;

      if (seamlessStage) {
        renderer.setClearColor(0x000000, 0);
      } else {
        renderer.setClearColor(0xffffff, 1);
      }
      renderer.render(st.scene, st.camera);

      const deg = (((Math.round((yawRef.current * 180) / Math.PI) % 360) + 360) % 360);
      if (degBadgeRef.current) {
        degBadgeRef.current.textContent = `${deg}°`;
      }
      onYawChangeRef.current?.(deg);

      if (keepAnimating) {
        rafId = requestAnimationFrame(renderFrame);
      }
    };

    const kick = () => {
      if (!rafId) {
        lastTs = performance.now();
        rafId = requestAnimationFrame(renderFrame);
      }
    };
    kickRenderRef.current = kick;

    const ro = new ResizeObserver(() => kick());
    ro.observe(container);
    kick();

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      ro.disconnect();
      kickRenderRef.current = null;
      renderer.dispose();
      threeStateRef.current = null;
    };
  }, [bottomReservePx, centerXFrac, seamlessStage]);

  // Update lighting mood whenever preset changes
  useEffect(() => {
    const st = threeStateRef.current;
    if (!st) return;
    applyStudioLightingMood(
      lightingPresetId,
      st.keyLight,
      st.fillLight,
      st.rimLight,
      st.renderer
    );
    kickRenderRef.current?.();
  }, [lightingPresetId]);

  // Kick animation loop when autoSpin toggles
  useEffect(() => {
    kickRenderRef.current?.();
  }, [autoSpin]);

  // Rebuild / update 3D Human Body + Per-Slot 1-of-1 `.glb` Meshes whenever outfit, size, body scan, or visualMode changes!
  const buildGenRef = useRef<number>(0);
  useEffect(() => {
    const st = threeStateRef.current;
    if (!st) return;

    const gen = ++buildGenRef.current;
    setIsLoadingScene(true);

    void (async () => {
      if (mode === "product" && targetSingleProd) {
        const rawTpl = await resolveProduct3DMeshTemplate(
          targetSingleProd,
          selectedSize
        );
        if (gen !== buildGenRef.current || !threeStateRef.current) return;

        const clone = rawTpl.clone(true);
        const box = new THREE.Box3().setFromObject(clone);
        const size = box.getSize(new THREE.Vector3());
        const center = box.getCenter(new THREE.Vector3());
        clone.position.sub(center);
        clone.position.y += size.y * 0.5 + 0.015;

        applyAuthenticFabricPbrToMesh(clone, targetSingleProd, activeVisualMode, null);

        const group = threeStateRef.current.turntableGroup;
        group.clear();
        const maxHoriz = Math.max(size.x, size.z, 0.18);
        group.add(createSoftGroundShadowMesh(maxHoriz * 0.62));
        group.add(clone);

        const dominantSpan = Math.max(size.y, size.x * 0.92, size.z * 0.92, 0.22);
        threeStateRef.current.subjectHeightM = dominantSpan * 1.18;
        threeStateRef.current.subjectCenterYM = size.y * 0.5 + 0.015;

        setReadyOutfitSig(outfitSig);
        setFramesReady(true);
        setIsLoadingScene(false);
        kickRenderRef.current?.();
        return;
      }

      // `mode === "avatar"`: Load Parametric 3D Human Body, Customer Selfie Oval, & Per-Slot `.glb` Garments in parallel!
      const effectiveFaceUrl =
        faceOvalDataUrl ?? loadStoredCustomerAvatar()?.faceOvalDataUrl ?? null;

      const [avatarTemplate, faceOvalImg, ...garmentTemplates] = await Promise.all([
        loadGlbTemplateCached(getAvatarGlbUrl()),
        loadHtmlImageSafe(effectiveFaceUrl),
        ...slotSpecs.map((s) =>
          resolveProduct3DMeshTemplate(s.product, s.selectedSize)
        ),
      ]);

      if (gen !== buildGenRef.current || !threeStateRef.current) return;

      const equippedBySlot: Partial<Record<Garment3DSlotId, Product>> = {};
      for (const s of slotSpecs) {
        equippedBySlot[s.slot] = s.product;
      }
      const occ = summarizeEquippedSlots(equippedBySlot);
      const landmarks = computeAvatarLandmarksM(safeDimensions);

      const group = threeStateRef.current.turntableGroup;
      group.clear();
      group.add(createSoftGroundShadowMesh(0.30));

      if (avatarTemplate) {
        const morphedBody = buildParametricAvatarMesh(
          avatarTemplate,
          safeDimensions,
          occ,
          activeVisualMode,
          effectiveFaceUrl,
          faceOvalImg
        );
        morphedBody.name = "gwo-parametric-3d-body";
        group.add(morphedBody);
      }

      // Mount each equipped piece into its own independent `THREE.Group` slot!
      slotSpecs.forEach((specEntry, idx) => {
        const rawTpl = garmentTemplates[idx];
        if (!rawTpl) return;
        const slotMeshGroup = calibrateAndMountGarmentMeshOnAvatar({
          rawMesh: rawTpl,
          product: specEntry.product,
          slot: specEntry.slot,
          selectedSize: specEntry.selectedSize,
          landmarks,
          dims: safeDimensions,
          occ,
          visualMode: activeVisualMode,
          fitReport: fitByProductId.get(specEntry.product.id),
        });
        slotMeshGroup.name = `gwo-slot-${specEntry.slot}`;
        slotMeshGroup.userData = {
          slot: specEntry.slot,
          productId: specEntry.product.id,
        };
        group.add(slotMeshGroup);
      });

      if (effectiveShowRings) {
        group.add(buildAnatomicalMeasurementRings(landmarks));
      }

      threeStateRef.current.subjectHeightM = landmarks.totalHeightM * 1.03;
      threeStateRef.current.subjectCenterYM = landmarks.totalHeightM * 0.50;

      setReadyOutfitSig(outfitSig);
      setFramesReady(true);
      setIsLoadingScene(false);
      kickRenderRef.current?.();
    })();
  }, [
    activeVisualMode,
    effectiveShowRings,
    faceOvalDataUrl,
    fitByProductId,
    mode,
    outfitSig,
    safeDimensions,
    selectedSize,
    slotSpecs,
    targetSingleProd,
  ]);

  // Horizontal-only drag inertia + pinch/wheel zoom (preserves smooth vertical page scroll on mobile!)
  useEffect(() => {
    const el = stageContainerRef.current;
    if (!el) return;

    let dragging = false;
    let horizLocked = false;
    let activePointerId = -1;
    let startX = 0;
    let startY = 0;
    let lastX = 0;
    let lastMoveTs = 0;
    let moved = false;

    const onPointerDown = (e: PointerEvent) => {
      if ((e.target as HTMLElement)?.closest("button")) return;
      const rect = el.getBoundingClientRect();
      const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
      if (ignoreLeftFraction > 0 && relX < ignoreLeftFraction) return;

      dragging = true;
      horizLocked = e.pointerType === "mouse";
      activePointerId = e.pointerId;
      startX = lastX = e.clientX;
      startY = e.clientY;
      lastMoveTs = performance.now();
      moved = false;
      velYawRef.current = 0;

      if (e.pointerType === "mouse") {
        try {
          el.setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!dragging || e.pointerId !== activePointerId) return;
      const dxTotal = e.clientX - startX;
      const dyTotal = e.clientY - startY;

      if (!horizLocked) {
        if (Math.hypot(dxTotal, dyTotal) < 6) return;
        if (Math.abs(dyTotal) > Math.abs(dxTotal) * 0.95) {
          dragging = false;
          return;
        }
        horizLocked = true;
        try {
          el.setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
      }

      if (Math.abs(dxTotal) > 4) moved = true;
      setAutoSpin(false);

      const now = performance.now();
      const dt = Math.max(0.004, (now - lastMoveTs) / 1000);
      const stepDx = e.clientX - lastX;
      lastX = e.clientX;
      lastMoveTs = now;

      const radPerPx = 0.0115;
      yawRef.current += stepDx * radPerPx;
      targetYawRef.current = yawRef.current;
      if (inertiaSpin) {
        velYawRef.current = clamp((stepDx * radPerPx) / dt, -8.5, 8.5);
      }
      kickRenderRef.current?.();
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!dragging || e.pointerId !== activePointerId) return;
      dragging = false;
      try {
        if (el.hasPointerCapture(e.pointerId)) {
          el.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }

      if (!moved && onSelectProductRef.current && slotSpecs.length > 0) {
        const topPick = slotSpecs[0].product;
        onSelectProductRef.current(topPick, fitByProductId.get(topPick.id));
      }
      kickRenderRef.current?.();
    };

    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        // Allow normal page scroll unless user pinches (ctrlKey) or scrubs horizontally
        if (Math.abs(e.deltaX) < 8) return;
      }
      e.preventDefault();
      if (e.ctrlKey) {
        targetZoomRef.current = clamp(
          targetZoomRef.current - e.deltaY * 0.004,
          0.75,
          1.85
        );
      } else {
        setAutoSpin(false);
        targetYawRef.current += e.deltaX * 0.008;
      }
      kickRenderRef.current?.();
    };

    el.addEventListener("pointerdown", onPointerDown);
    el.addEventListener("pointermove", onPointerMove);
    el.addEventListener("pointerup", onPointerUp);
    el.addEventListener("pointercancel", onPointerUp);
    el.addEventListener("wheel", onWheel, { passive: false });

    return () => {
      el.removeEventListener("pointerdown", onPointerDown);
      el.removeEventListener("pointermove", onPointerMove);
      el.removeEventListener("pointerup", onPointerUp);
      el.removeEventListener("pointercancel", onPointerUp);
      el.removeEventListener("wheel", onWheel);
    };
  }, [fitByProductId, ignoreLeftFraction, inertiaSpin, setAutoSpin, slotSpecs]);

  const initialDeg = ((Math.round(initialYawDeg) % 360) + 360) % 360;

  return (
    <div
      ref={stageContainerRef}
      data-3d-engine="gwo-true-3d-glb-v1"
      data-frames-ready={framesReady ? "true" : "false"}
      data-ready-sig={readyOutfitSig}
      data-visual-mode={activeVisualMode}
      data-lighting-preset={lightingPresetId}
      style={{ touchAction: "pan-y" }}
      className={`relative w-full h-full select-none overflow-hidden ${
        seamlessStage ? "bg-transparent" : "bg-white"
      } ${className}`}
    >
      <canvas
        ref={canvasRef}
        className="block w-full h-full cursor-grab active:cursor-grabbing"
      />

      {isLoadingScene && !seamlessStage && (
        <div className="pointer-events-none absolute top-3 left-3 px-2.5 py-1 rounded-full bg-white/90 border border-black/[0.08] text-[10.5px] font-bold text-[#22131A] shadow-2xs flex items-center gap-1.5">
          <Box className="w-3 h-3 text-[#B83B6A] animate-spin" />
          <span>Loading 3D Mesh…</span>
        </div>
      )}

      {showHud && (
        <div className="pointer-events-none absolute inset-x-3 bottom-3 flex items-center justify-between gap-2 z-20">
          <div className="pointer-events-auto inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/92 backdrop-blur-xs border border-black/[0.08] shadow-xs text-[11px] font-bold text-[#141518]">
            <Sparkles className="w-3 h-3 text-[#B83B6A]" />
            <span ref={degBadgeRef}>{initialDeg}°</span>
            {!compactHud && mode === "avatar" && (
              <span className="text-[#686D76] font-medium ml-1 hidden sm:inline">
                • {formatHeightFeetInches(safeDimensions.heightInches)} 3D Body
              </span>
            )}
          </div>

          <div className="pointer-events-auto inline-flex items-center gap-1 p-1 rounded-full bg-white/92 backdrop-blur-xs border border-black/[0.08] shadow-xs">
            <button
              type="button"
              onClick={() => setAutoSpin((s) => !s)}
              title={autoSpin ? "Pause 360° Spin" : "Auto-Spin 360°"}
              className="p-1.5 rounded-full hover:bg-black/[0.06] text-[#141518] cursor-pointer"
            >
              {autoSpin ? (
                <Pause className="w-3.5 h-3.5" />
              ) : (
                <Play className="w-3.5 h-3.5" />
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setAutoSpin(false);
                velYawRef.current = 0;
                targetYawRef.current = 0;
                targetZoomRef.current = 1.0;
                kickRenderRef.current?.();
              }}
              title="Reset Front 0°"
              className="p-1.5 rounded-full hover:bg-black/[0.06] text-[#141518] cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>

            {!compactHud && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    targetZoomRef.current = clamp(
                      targetZoomRef.current + 0.18,
                      0.75,
                      1.85
                    );
                    kickRenderRef.current?.();
                  }}
                  title="Zoom In"
                  className="p-1.5 rounded-full hover:bg-black/[0.06] text-[#141518] cursor-pointer"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    targetZoomRef.current = clamp(
                      targetZoomRef.current - 0.18,
                      0.75,
                      1.85
                    );
                    kickRenderRef.current?.();
                  }}
                  title="Zoom Out"
                  className="p-1.5 rounded-full hover:bg-black/[0.06] text-[#141518] cursor-pointer"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                {mode === "avatar" && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        setVisualMode(
                          activeVisualMode === "heatmap"
                            ? "studio"
                            : "heatmap"
                        )
                      }
                      title="Toggle 3D Fit Heatmap"
                      className={`p-1.5 rounded-full cursor-pointer ${
                        activeVisualMode === "heatmap"
                          ? "bg-[#141518] text-white"
                          : "hover:bg-black/[0.06] text-[#141518]"
                      }`}
                    >
                      <Flame className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowRings((r) => !r)}
                      title="Toggle 3D Body Scan Rings"
                      className={`p-1.5 rounded-full cursor-pointer ${
                        effectiveShowRings
                          ? "bg-[#141518] text-white"
                          : "hover:bg-black/[0.06] text-[#141518]"
                      }`}
                    >
                      <Ruler className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={cycleLightingPreset}
                  title={`Lighting: ${activeLightingPreset.label}`}
                  className="p-1.5 rounded-full hover:bg-black/[0.06] text-[#141518] cursor-pointer"
                >
                  <Sun className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {tappedInfo && !seamlessStage && (
        <div className="pointer-events-auto absolute top-3 right-3 max-w-[220px] px-3 py-2 rounded-2xl bg-white/95 border border-black/[0.08] shadow-md text-xs">
          <div className="font-bold text-[#141518] truncate">
            {tappedInfo.product.title}
          </div>
          {tappedInfo.fit && (
            <div className="text-[11px] text-[#244B3B] font-semibold mt-0.5">
              Size {tappedInfo.fit.recommendedSize} • {tappedInfo.fit.confidencePct}% Fit
            </div>
          )}
        </div>
      )}
    </div>
  );
}
