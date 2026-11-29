"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Box,
  Eye,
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
import { Product } from "@/lib/types";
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
  ZoneFeel,
} from "@/lib/catalog/fit-intelligence";
import { classifyWearableSlotAndAnchors } from "@/lib/three/avatar-ready-pipeline";
import { buildTopLineAliExpressDropshipCatalog } from "@/lib/dropship/aliexpress-dropship";
import {
  ATLAS_CELL_H,
  ATLAS_CELL_W,
  ATLAS_COLS,
  ATLAS_FRAMES_PER_SHEET,
  ATLAS_ROI_H,
  ATLAS_ROI_W,
  ATLAS_ROI_X0,
  ATLAS_ROI_Y0,
  ATLAS_ROWS,
  CachedFrameBundle,
  ColorwayShiftSpec,
  DEFAULT_MASK_NATIVE_HEX,
  DONOR_MASK_TO_GL_ID,
  extractProcessedPosterBitmap,
  extractTurntableBitmapBundle,
  getCachedFastBundleSync,
  getCachedTurntableBundleSync,
  hexToRgb01,
  NUM_TURNTABLE_FRAMES,
  ResolvedTurntableSpec,
  resolveHydratedShiftsAsync,
  resolveTurntableSpecForOutfit,
} from "@/lib/three/higgsfield-turntable-engine";
import {
  composeModularOutfitToCanvas,
  getCachedOrLoadImage,
} from "@/lib/three/modular-outfit-compositor";
import {
  computeVisualSizeFitMorph,
  deriveRecommendedApparelLetter,
} from "@/lib/three/size-fit-morph";
import {
  computeBodyScanAnatomicalProfile,
  computeRealLifeOutfitDrapeUniforms,
} from "@/lib/three/body-scan-fit-physics";
import {
  ImmersiveLightingPresetId,
  MASTER_IMMERSIVE_LIGHTING_PRESETS,
  MASTER_LIGHTING_PRESET_ORDER,
  MASTER_REALISM_SPEC_VERSION,
  enforceRealisticAvatarAnatomy,
} from "@/lib/realism/master-avatar-clothing-realism";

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
  /** True in Closet (/closet): enforces 100% strict per-slot isolation with zero auto-added companion garments */
  strictSlotIsolation?: boolean;
  className?: string;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function shortestAngleDeltaRad(fromRad: number, toRad: number): number {
  return Math.atan2(Math.sin(toRad - fromRad), Math.cos(toRad - fromRad));
}

function feelToRgba(feel: ZoneFeel | undefined, alpha: number): string {
  switch (feel) {
    case "too_tight":
      return `rgba(239, 68, 68, ${alpha})`;
    case "sculpted_snug":
      return `rgba(245, 158, 11, ${alpha})`;
    case "tailored_ideal":
      return `rgba(16, 185, 129, ${alpha})`;
    case "relaxed_skim":
      return `rgba(6, 182, 212, ${alpha})`;
    case "oversized_roomy":
    default:
      return `rgba(99, 102, 241, ${alpha})`;
  }
}

const LIGHT_MOOD_FILTERS: Record<ImmersiveLightingPresetId, string> = {
  editorial_daylight: "none",
  golden_atelier: "sepia(0.08) saturate(1.06) brightness(1.01)",
  runway_spotlight: "contrast(1.04) brightness(1.02)",
  evening_soiree: "sepia(0.12) saturate(1.08) contrast(1.03)",
};

let cachedCompanionDefaults: {
  top?: Product;
  bottom?: Product;
  shoes?: Product;
} | null = null;

function getNeutralCompanionDefaults() {
  if (!cachedCompanionDefaults) {
    const cat = buildTopLineAliExpressDropshipCatalog();
    cachedCompanionDefaults = {
      top: cat.find((p) => p.id === "prod-ae-acetate-beaded-tank"),
      bottom: cat.find((p) => p.id === "prod-ae-champagne-trousers"),
      shoes: cat.find((p) => p.id === "prod-ae-noir-slingbacks"),
    };
  }
  return cachedCompanionDefaults;
}

interface ProductMacroFraming {
  cropY0: number;
  cropY1: number;
  featherTop: number;
  featherBot: number;
  widthFrac: number;
}

/**
 * Computes photorealistic close-up macro camera framing (`[cropY0, cropY1]` in virtual 1600p coords)
 * for `mode === "product"` (`Item 360°`), replacing distorted 2.5D silhouette inflation with
 * razor-sharp 72-frame real studio photography of the exact item across all 360° angles!
 */
function computeProductMacroFraming(product?: Product | null): ProductMacroFraming {
  if (!product) {
    return {
      cropY0: 0.17,
      cropY1: 0.62,
      featherTop: 0.04,
      featherBot: 0.05,
      widthFrac: 0.50,
    };
  }
  const slot = classifyWearableSlotAndAnchors(product).slot;
  const t = `${product.title} ${product.category || ""}`.toLowerCase();

  if (slot === "shoes") {
    if (/\bboot\b/.test(t)) {
      return {
        cropY0: 0.53,
        cropY1: 0.935,
        featherTop: 0.055,
        featherBot: 0.0,
        widthFrac: 0.38,
      };
    }
    return {
      cropY0: 0.72,
      cropY1: 0.935,
      featherTop: 0.055,
      featherBot: 0.0,
      widthFrac: 0.32,
    };
  }

  if (slot === "bag") {
    const isLowHandCarry =
      /\b(tote|mini bag|top-handle|clutch)\b/.test(t) &&
      !/\b(shoulder|crescent|crossbody)\b/.test(t);
    if (isLowHandCarry) {
      return {
        cropY0: 0.38,
        cropY1: 0.76,
        featherTop: 0.05,
        featherBot: 0.05,
        widthFrac: 0.50,
      };
    }
    return {
      cropY0: 0.115,
      cropY1: 0.54,
      featherTop: 0.0,
      featherBot: 0.055,
      widthFrac: 0.50,
    };
  }

  if (slot === "belt") {
    return {
      cropY0: 0.31,
      cropY1: 0.55,
      featherTop: 0.045,
      featherBot: 0.045,
      widthFrac: 0.44,
    };
  }

  if (slot === "dress") {
    if (/\b(mini|blazer dress)\b/.test(t)) {
      return {
        cropY0: 0.115,
        cropY1: 0.65,
        featherTop: 0.0,
        featherBot: 0.05,
        widthFrac: 0.48,
      };
    }
    return {
      cropY0: 0.115,
      cropY1: 0.85,
      featherTop: 0.0,
      featherBot: 0.04,
      widthFrac: 0.48,
    };
  }

  if (slot === "bottom") {
    if (/\b(mini|short)\b/.test(t)) {
      return {
        cropY0: 0.35,
        cropY1: 0.65,
        featherTop: 0.045,
        featherBot: 0.05,
        widthFrac: 0.46,
      };
    }
    return {
      cropY0: 0.35,
      cropY1: 0.935,
      featherTop: 0.045,
      featherBot: 0.0,
      widthFrac: 0.46,
    };
  }

  // `top` or `outerwear` — natural upper-body portrait zoomed onto garment
  if (/\b(coat|trench)\b/.test(t)) {
    return {
      cropY0: 0.115,
      cropY1: 0.80,
      featherTop: 0.0,
      featherBot: 0.05,
      widthFrac: 0.50,
    };
  }
  return {
    cropY0: 0.115,
    cropY1: 0.54,
    featherTop: 0.0,
    featherBot: 0.055,
    widthFrac: 0.48,
  };
}

/**
 * HIGGSFIELD 360° ALL-INTRA MP4 -> IMAGEBITMAP[] 60FPS INERTIA TURNTABLE STAGE
 * - Restores the Original-Prompt (`commit 5d13ab5`) `ImageBitmap[]` 60fps inertia turntable scrubber!
 * - Scrubs 96 real studio frames (`0° -> 45° -> 90° -> 135° -> 180° -> 225° -> 270° -> 315° -> 360°`)
 *   generated via Higgsfield Kling 3.0 Omni (`kling_o3_flf`) and All-Intra (`-g 1`) encoded.
 * - Strictly locks camera level (`0°` pitch) with horizontal-only touch gesture detection so mobile
 *   iPhone vertical scrolling is 100% smooth and NEVER tilts under her chin!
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
  customAvatarTurntableMp4Url,
  customAvatarTurntablePosterUrl,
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
  focusProductId,
  selectedProductId,
  onSelectProduct,
  strictSlotIsolation = false,
  className = "",
}: Interactive3DAvatarStageProps) {
  const avatarStageRef = useRef<HTMLDivElement | null>(null);
  const glCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const scrubCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const posterImgRef = useRef<HTMLImageElement | null>(null);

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
  const visualModeRef = useRef(activeVisualMode);
  visualModeRef.current = activeVisualMode;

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
  const showRingsRef = useRef(effectiveShowRings);
  showRingsRef.current = effectiveShowRings;

  const [lightingPresetId, setLightingPresetId] =
    useState<ImmersiveLightingPresetId>("editorial_daylight");
  const lightingPresetRef = useRef<ImmersiveLightingPresetId>(lightingPresetId);
  lightingPresetRef.current = lightingPresetId;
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

  const kickRenderRef = useRef<(() => void) | null>(null);

  const safeDimensions = useMemo(
    () => enforceRealisticAvatarAnatomy(dimensions),
    [dimensions]
  );
  const dimsRef = useRef(safeDimensions);
  dimsRef.current = safeDimensions;

  const initialDeg = ((Math.round(initialYawDeg) % 360) + 360) % 360;
  const degBadgeRef = useRef<HTMLSpanElement | null>(null);
  const [tappedInfo, setTappedInfo] = useState<{
    product: Product;
    fit?: AvatarExactFitReport;
  } | null>(null);
  const [framesReady, setFramesReady] = useState<boolean>(false);
  const [readyOutfitSig, setReadyOutfitSig] = useState<string>("");
  const [isLoadingFrames, setIsLoadingFrames] = useState<boolean>(false);

  const bundleRef = useRef<CachedFrameBundle | null>(null);
  const upperBundleRef = useRef<CachedFrameBundle | null>(null);
  const framesRef = useRef<ImageBitmap[]>([]);
  const posterBitmapRef = useRef<ImageBitmap | null>(null);
  const studioFrontCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const studioSideRCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const studioBackCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const studioSideLCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const studioGenCounterRef = useRef<number>(0);
  const studioFrontVerRef = useRef<number>(0);
  const studioSideRVerRef = useRef<number>(0);
  const studioBackVerRef = useRef<number>(0);
  const studioSideLVerRef = useRef<number>(0);
  const studioFrontReadyRef = useRef<boolean>(false);
  const studioSideRReadyRef = useRef<boolean>(false);
  const studioBackReadyRef = useRef<boolean>(false);
  const studioSideLReadyRef = useRef<boolean>(false);
  const studioPreColoredRef = useRef<boolean>(false);
  const paintVersionRef = useRef<number>(0);
  const faceOvalImgRef = useRef<HTMLImageElement | null>(null);
  const activeShiftsRef = useRef<ColorwayShiftSpec[]>([]);
  const activeUpperShiftsRef = useRef<ColorwayShiftSpec[]>([]);
  const skinToneHexRef = useRef<string | undefined>(undefined);

  const setVisualMode = useCallback(
    (m: Render3DVisualMode) => {
      setInternalVisualMode(m);
      onVisualModeChange?.(m);
    },
    [onVisualModeChange]
  );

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

  useEffect(() => {
    if (!faceOvalDataUrl) {
      faceOvalImgRef.current = null;
      return;
    }
    const im = new Image();
    im.onload = () => {
      faceOvalImgRef.current = im;
    };
    im.src = faceOvalDataUrl;
  }, [faceOvalDataUrl]);

  const targetSingleProd = singleProduct || wornPieces[0]?.product || null;
  const macroFraming = useMemo(
    () => (mode === "product" ? computeProductMacroFraming(targetSingleProd) : null),
    [mode, targetSingleProd]
  );
  const macroRef = useRef(macroFraming);
  macroRef.current = macroFraming;
  const centerXFracRef = useRef(centerXFrac);
  centerXFracRef.current = centerXFrac;
  const strictSlotIsolationRef = useRef(strictSlotIsolation);
  strictSlotIsolationRef.current = strictSlotIsolation;

  useEffect(() => {
    kickRenderRef.current?.();
  }, [
    activeVisualMode,
    autoSpin,
    centerXFrac,
    effectiveShowRings,
    lightingPresetId,
    macroFraming,
    safeDimensions,
  ]);

  const { userSelectedProducts, effectiveEquippedProducts } = useMemo(() => {
    if (mode === "product" && targetSingleProd) {
      return {
        userSelectedProducts: [targetSingleProd],
        effectiveEquippedProducts: [targetSingleProd],
      };
    }
    const chosen = new Map<string, Product>();
    let hasDress = false;
    for (const w of wornPieces) {
      const slot = classifyWearableSlotAndAnchors(w.product).slot;
      if (slot === "dress" && !hasDress) {
        hasDress = true;
        chosen.set("dress", w.product);
      } else if ((slot === "top" || slot === "bottom") && hasDress) {
        continue;
      } else if (!chosen.has(slot)) {
        chosen.set(slot, w.product);
      }
    }
    if (hasDress) {
      chosen.delete("top");
      chosen.delete("bottom");
    }
    const userList = Array.from(chosen.values());
    if (userList.length === 0 || strictSlotIsolation) {
      return {
        userSelectedProducts: userList,
        effectiveEquippedProducts: userList,
      };
    }

    const fullMap = new Map(chosen);
    const companions = getNeutralCompanionDefaults();
    const outerChosen = fullMap.get("outerwear");
    const hasClosedOuter = Boolean(
      outerChosen &&
        (outerChosen.id === "prod-ae-linen-cinch-cardigan" ||
          outerChosen.id === "prod-ae-sage-zip-jacket")
    );
    if (!hasDress) {
      if (!fullMap.has("top") && !hasClosedOuter && companions.top) {
        fullMap.set("top", companions.top);
      }
      if (!fullMap.has("bottom") && companions.bottom) {
        fullMap.set("bottom", companions.bottom);
      }
    }
    if (!fullMap.has("shoes") && companions.shoes) {
      fullMap.set("shoes", companions.shoes);
    }
    return {
      userSelectedProducts: userList,
      effectiveEquippedProducts: Array.from(fullMap.values()),
    };
  }, [mode, strictSlotIsolation, targetSingleProd, wornPieces]);

  const equippedRef = useRef(effectiveEquippedProducts);
  equippedRef.current = effectiveEquippedProducts;
  const outfitSig = useMemo(
    () =>
      wornPieces.map((w) => w.product.id).join("|") ||
      targetSingleProd?.id ||
      "base",
    [targetSingleProd?.id, wornPieces]
  );

  const fitByProductId = useMemo(() => {
    const map = new Map<string, AvatarExactFitReport>();
    const list =
      mode === "product" && singleProduct
        ? [{ product: singleProduct, selectedSize }]
        : [
            ...wornPieces,
            ...effectiveEquippedProducts.map((product) => ({
              product,
              selectedSize,
            })),
          ];
    for (const item of list) {
      if (map.has(item.product.id)) continue;
      map.set(
        item.product.id,
        analyzeExactAvatarFit(
          {
            heightInches: safeDimensions.heightInches,
            bustInches: safeDimensions.bustInches,
            waistInches: safeDimensions.waistInches,
            hipsInches: safeDimensions.hipsInches,
            shoeSize: safeDimensions.shoeSize,
          },
          item.product,
          item.selectedSize || selectedSize
        )
      );
    }
    return map;
  }, [
    effectiveEquippedProducts,
    mode,
    safeDimensions,
    selectedSize,
    singleProduct,
    wornPieces,
  ]);

  const fitByProductIdRef = useRef(fitByProductId);
  fitByProductIdRef.current = fitByProductId;

  // Live Physical Size-Fit Morphing (`XS` / `S` / `M` / `L` / `XL` visibly loosens/tightens & lengthens/shortens garment on her body!)
  const { visualSizeMorph, hasExplicitSizeControl } = useMemo(() => {
    const bodyRecLetter = deriveRecommendedApparelLetter(safeDimensions);
    if (mode === "product" && targetSingleProd) {
      const rep = fitByProductId.get(targetSingleProd.id);
      return {
        visualSizeMorph: computeVisualSizeFitMorph({
          product: targetSingleProd,
          selectedSize: selectedSize || rep?.recommendedSize || bodyRecLetter,
          recommendedSize: rep?.recommendedSize || bodyRecLetter,
          dimensions: safeDimensions,
        }),
        hasExplicitSizeControl: Boolean(selectedSize),
      };
    }

    // Find explicit size selection from top-level `selectedSize` or per-piece `wornPieces`
    const sizedEntry =
      (focusProductId
        ? wornPieces.find(
            (w) => w.product.id === focusProductId && Boolean(w.selectedSize)
          )
        : undefined) ||
      wornPieces.find((w) => {
        if (!w.selectedSize) return false;
        const s = classifyWearableSlotAndAnchors(w.product).slot;
        return s === "dress" || s === "top" || s === "bottom" || s === "outerwear";
      }) ||
      wornPieces.find((w) => Boolean(w.selectedSize));

    // If top-level `selectedSize` is passed in Closet (applying to the whole worn outfit), use `product: null` (`slotCode = 0`)
    if (selectedSize && wornPieces.length > 1) {
      return {
        visualSizeMorph: computeVisualSizeFitMorph({
          product: null,
          selectedSize,
          recommendedSize: bodyRecLetter,
          dimensions: safeDimensions,
        }),
        hasExplicitSizeControl: true,
      };
    }

    const morphProd = sizedEntry?.product || (wornPieces.length === 1 ? wornPieces[0]?.product : null);
    const activeSz = selectedSize || sizedEntry?.selectedSize;
    const rep = morphProd ? fitByProductId.get(morphProd.id) : undefined;
    return {
      visualSizeMorph: computeVisualSizeFitMorph({
        product: morphProd,
        selectedSize: activeSz || rep?.recommendedSize || bodyRecLetter,
        recommendedSize: rep?.recommendedSize || bodyRecLetter,
        dimensions: safeDimensions,
      }),
      hasExplicitSizeControl: Boolean(selectedSize || sizedEntry?.selectedSize),
    };
  }, [
    fitByProductId,
    focusProductId,
    mode,
    safeDimensions,
    selectedSize,
    targetSingleProd,
    wornPieces,
  ]);

  const sizeMorphRef = useRef(visualSizeMorph);
  sizeMorphRef.current = visualSizeMorph;
  const animSizeStepRef = useRef<number>(visualSizeMorph.sizeStep);
  const animHemDropRef = useRef<number>(visualSizeMorph.hemDropLocal);

  useEffect(() => {
    paintVersionRef.current++;
    kickRenderRef.current?.();
  }, [visualSizeMorph]);

  useEffect(() => {
    if (selectedProductId) {
      const found =
        wornPieces.find((w) => w.product.id === selectedProductId)?.product ||
        effectiveEquippedProducts.find((p) => p.id === selectedProductId);
      if (found) {
        setTappedInfo({
          product: found,
          fit: fitByProductId.get(found.id),
        });
      }
    }
  }, [effectiveEquippedProducts, fitByProductId, selectedProductId, wornPieces]);

  const bodyProfile = useMemo(
    () => computeBodyScanAnatomicalProfile(safeDimensions),
    [safeDimensions]
  );
  const bodyProfileRef = useRef(bodyProfile);
  bodyProfileRef.current = bodyProfile;

  const outfitDrape = useMemo(
    () =>
      computeRealLifeOutfitDrapeUniforms(
        mode === "product" && targetSingleProd
          ? [{ product: targetSingleProd, selectedSize }]
          : wornPieces,
        safeDimensions,
        selectedSize
      ),
    [mode, safeDimensions, selectedSize, targetSingleProd, wornPieces]
  );
  const outfitDrapeRef = useRef(outfitDrape);
  outfitDrapeRef.current = outfitDrape;

  const selectedSizesByProductId = useMemo(() => {
    const rec: Record<string, string> = {};
    for (const w of wornPieces) {
      if (w.selectedSize) rec[w.product.id] = w.selectedSize;
    }
    return rec;
  }, [wornPieces]);

  const turntableSpec = useMemo(
    () =>
      resolveTurntableSpecForOutfit(
        userSelectedProducts,
        effectiveEquippedProducts,
        {
          skinToneHex: safeDimensions.skinToneHex,
          customTurntableMp4Url: customAvatarTurntableMp4Url || undefined,
          customTurntablePosterUrl: customAvatarTurntablePosterUrl || undefined,
          focusProductId:
            (mode === "product" ? targetSingleProd?.id : undefined) ||
            focusProductId ||
            selectedProductId ||
            undefined,
          strictSlotIsolation: mode === "avatar" ? strictSlotIsolation : false,
        }
      ),
    [
      customAvatarTurntableMp4Url,
      customAvatarTurntablePosterUrl,
      effectiveEquippedProducts,
      focusProductId,
      mode,
      safeDimensions.skinToneHex,
      selectedProductId,
      strictSlotIsolation,
      targetSingleProd?.id,
      userSelectedProducts,
    ]
  );

  const turntableSpecRef = useRef(turntableSpec);
  turntableSpecRef.current = turntableSpec;

  // Hydrate colorway & skin-tone shader uniforms asynchronously (0ms for explicit colors, ~2ms for custom photo sampling)
  useEffect(() => {
    let cancelled = false;
    skinToneHexRef.current = turntableSpec.skinToneTargetHex;
    const immediate =
      turntableSpec.colorwayShifts ||
      (turntableSpec.colorwayShift ? [turntableSpec.colorwayShift] : []);
    activeShiftsRef.current = immediate;
    activeUpperShiftsRef.current = turntableSpec.upperOverlay?.colorwayShifts || [];
    paintVersionRef.current++;
    kickRenderRef.current?.();

    if (immediate.some((s) => Boolean(s.sampleFromImageUrl))) {
      void resolveHydratedShiftsAsync(turntableSpec).then((hydrated) => {
        if (cancelled) return;
        activeShiftsRef.current = hydrated;
        paintVersionRef.current++;
        kickRenderRef.current?.();
      });
    }
    return () => {
      cancelled = true;
    };
  }, [turntableSpec]);

  // 4K Studio Master Texture Synthesizer (1350x2032 = 9.2x higher pixel area than video cells!)
  // - Canonical capsules: uses the razor-sharp 1350x2032 studio master (`runway_ai/ae_outfit_X_front/back.webp`)
  // - Custom Closet mixes: uses atomic 900x1355 modular studio layers (`composeModularOutfitToCanvas`) with ONLY selected clothes!
  useEffect(() => {
    if (typeof document === "undefined" || mode !== "avatar") {
      studioFrontReadyRef.current = false;
      studioSideRReadyRef.current = false;
      studioBackReadyRef.current = false;
      studioSideLReadyRef.current = false;
      paintVersionRef.current++;
      kickRenderRef.current?.();
      return;
    }

    let cancelled = false;
    const ensureCanvas = (
      ref: React.MutableRefObject<HTMLCanvasElement | null>,
      w: number,
      h: number
    ): HTMLCanvasElement => {
      if (!ref.current) {
        const c = document.createElement("canvas");
        c.width = w;
        c.height = h;
        ref.current = c;
      } else if (ref.current.width !== w || ref.current.height !== h) {
        ref.current.width = w;
        ref.current.height = h;
      }
      return ref.current;
    };

    const basePrefix = process.env.NEXT_PUBLIC_BASE_PATH || "";
    const hasSpliceOrColorShift = Boolean(
      turntableSpec.isCustomMix ||
        turntableSpec.upperOverlay ||
        turntableSpec.colorwayShift ||
        (turntableSpec.colorwayShifts && turntableSpec.colorwayShifts.length > 0)
    );
    const isCanonicalNumber =
      !hasSpliceOrColorShift && typeof turntableSpec.lookIdx === "number";

    const paintCanonicalAngle = (angle: "front" | "back") => {
      if (cancelled || typeof turntableSpec.lookIdx !== "number") return;
      const idx = turntableSpec.lookIdx;
      const url = `${basePrefix}/models/runway_ai/ae_outfit_${idx}_${angle}.webp?v=rw4k6`;
      const im = getCachedOrLoadImage(url, () => {
        if (!cancelled) paintCanonicalAngle(angle);
      });
      if (!im) return;
      const W = 1350;
      const H = 2032;
      const cv = ensureCanvas(
        angle === "front" ? studioFrontCanvasRef : studioBackCanvasRef,
        W,
        H
      );
      const ctx = cv.getContext("2d");
      if (!ctx) return;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.clearRect(0, 0, W, H);
      if (idx >= 10) {
        const sc = 1.095;
        ctx.drawImage(
          im,
          W * 0.5 * (1 - sc),
          H * (0.020664 - 0.069373 * sc),
          W * sc,
          H * sc
        );
      } else {
        ctx.drawImage(im, 0, 0, W, H);
      }
      if (faceOvalImgRef.current && angle === "front") {
        const fw = W * 0.129;
        const fh = H * 0.097;
        ctx.drawImage(
          faceOvalImgRef.current,
          W * 0.4995 - fw / 2,
          H * 0.132 - fh / 2,
          fw,
          fh
        );
      }
      studioPreColoredRef.current = false;
      if (angle === "front") {
        studioFrontVerRef.current = ++studioGenCounterRef.current;
        studioFrontReadyRef.current = true;
        setReadyOutfitSig(outfitSig);
        setFramesReady(true);
      } else {
        studioBackVerRef.current = ++studioGenCounterRef.current;
        studioBackReadyRef.current = true;
      }
      paintVersionRef.current++;
      kickRenderRef.current?.();
    };

    const paintModularAngle = (
      viewId: "front" | "sideR" | "back" | "sideL"
    ) => {
      if (cancelled) return;
      const targetRef =
        viewId === "front"
          ? studioFrontCanvasRef
          : viewId === "sideR"
          ? studioSideRCanvasRef
          : viewId === "back"
          ? studioBackCanvasRef
          : studioSideLCanvasRef;
      const cv = ensureCanvas(targetRef, 900, 1355);
      const ctx = cv.getContext("2d");
      if (!ctx) return;
      const status = composeModularOutfitToCanvas({
        ctx,
        products: effectiveEquippedProducts,
        angle:
          viewId === "front"
            ? "front"
            : viewId === "back"
            ? "back"
            : "side",
        mirrorHorizontal: viewId === "sideL",
        includeBag: Boolean(turntableSpec.hasBagEquipped),
        strictSlotIsolation,
        dimensions: safeDimensions,
        selectedSizesByProductId,
        faceOvalDataUrl,
        onAssetReady: () => {
          if (!cancelled) paintModularAngle(viewId);
        },
      });
      if (status === "ready") {
        studioPreColoredRef.current = true;
        if (viewId === "front") {
          studioFrontVerRef.current = ++studioGenCounterRef.current;
          studioFrontReadyRef.current = true;
          setReadyOutfitSig(outfitSig);
          setFramesReady(true);
        } else if (viewId === "sideR") {
          studioSideRVerRef.current = ++studioGenCounterRef.current;
          studioSideRReadyRef.current = true;
        } else if (viewId === "back") {
          studioBackVerRef.current = ++studioGenCounterRef.current;
          studioBackReadyRef.current = true;
        } else {
          studioSideLVerRef.current = ++studioGenCounterRef.current;
          studioSideLReadyRef.current = true;
        }
        paintVersionRef.current++;
        kickRenderRef.current?.();
      }
    };

    studioFrontReadyRef.current = false;
    studioSideRReadyRef.current = false;
    studioBackReadyRef.current = false;
    studioSideLReadyRef.current = false;
    paintVersionRef.current++;
    kickRenderRef.current?.();

    if (isCanonicalNumber) {
      paintCanonicalAngle("front");
      if (!studioFrontReadyRef.current && seamlessStage) {
        setFramesReady(false);
      }
      const backTimer = setTimeout(() => {
        if (!cancelled) paintCanonicalAngle("back");
      }, 140);
      return () => {
        cancelled = true;
        clearTimeout(backTimer);
      };
    }

    if (effectiveEquippedProducts.length > 0 || turntableSpec.lookIdx === "base") {
      paintModularAngle("front");
      if (!studioFrontReadyRef.current && !bundleRef.current) {
        setFramesReady(false);
      }
      const sideTimer = setTimeout(() => {
        if (!cancelled) {
          paintModularAngle("sideR");
          paintModularAngle("sideL");
        }
      }, 45);
      const backTimer = setTimeout(() => {
        if (!cancelled) {
          paintModularAngle("back");
        }
      }, 90);
      return () => {
        cancelled = true;
        clearTimeout(sideTimer);
        clearTimeout(backTimer);
      };
    }

    return () => {
      cancelled = true;
    };
  }, [
    effectiveEquippedProducts,
    faceOvalDataUrl,
    mode,
    outfitSig,
    safeDimensions,
    seamlessStage,
    selectedSizesByProductId,
    strictSlotIsolation,
    turntableSpec.colorwayShift,
    turntableSpec.colorwayShifts,
    turntableSpec.hasBagEquipped,
    turntableSpec.isCustomMix,
    turntableSpec.lookIdx,
    turntableSpec.upperOverlay,
  ]);

  // Multi-Slot Upper Turntable Loader (disabled in avatar mode — clean per-slot Modular Studio 360° eliminates horizontal video splicing!)
  useEffect(() => {
    const up = mode === "product" ? turntableSpec.upperOverlay : undefined;
    if (!up) {
      upperBundleRef.current = null;
      paintVersionRef.current++;
      kickRenderRef.current?.();
      return;
    }

    let cancelled = false;
    const upSpec: ResolvedTurntableSpec = {
      cacheKey: `hf:${up.lookIdx}`,
      kind: "higgsfield_mp4",
      lookIdx: up.lookIdx,
      mp4Url: "",
      fastAtlasUrl: up.fastAtlasUrl,
      atlasUrl: up.atlasUrl,
      atlasUrlB: up.atlasUrlB,
      posterUrl: "",
      products: [],
    };

    const syncHit = getCachedTurntableBundleSync(upSpec, seamlessStage);
    if (syncHit && syncHit.atlasBitmap) {
      upperBundleRef.current = syncHit;
      paintVersionRef.current++;
      kickRenderRef.current?.();
      return;
    }

    const syncFast = getCachedFastBundleSync(upSpec);
    if (syncFast && syncFast.atlasBitmap) {
      upperBundleRef.current = syncFast;
      paintVersionRef.current++;
      kickRenderRef.current?.();
    } else {
      upperBundleRef.current = null;
    }

    void extractTurntableBitmapBundle(
      upSpec,
      seamlessStage,
      undefined,
      undefined,
      (fastB) => {
        if (cancelled || !fastB.atlasBitmap) return;
        if (!upperBundleRef.current || upperBundleRef.current.isFastTier) {
          upperBundleRef.current = fastB;
          paintVersionRef.current++;
          kickRenderRef.current?.();
        }
      }
    )
      .then((qhdB) => {
        if (cancelled || !qhdB.atlasBitmap) return;
        upperBundleRef.current = qhdB;
        paintVersionRef.current++;
        kickRenderRef.current?.();
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [seamlessStage, turntableSpec.upperOverlay]);

  // Parallel Zero-Main-Thread-CPU Loader: Fast Tier (36f) + Full QHD (72f, 4080x4092 × 2 sheets) for ALL 54 products & Closet mixes!
  useEffect(() => {
    let cancelled = false;
    const isModularOnlyAvatar =
      mode === "avatar" &&
      Boolean(
        turntableSpec.isCustomMix ||
          turntableSpec.upperOverlay ||
          turntableSpec.colorwayShift ||
          (turntableSpec.colorwayShifts && turntableSpec.colorwayShifts.length > 0)
      );
    if (isModularOnlyAvatar) {
      bundleRef.current = null;
      framesRef.current = [];
      setIsLoadingFrames(false);
      paintVersionRef.current++;
      kickRenderRef.current?.();
      return;
    }

    const markTurntableReady = () => {
      if (seamlessStage && mode === "avatar" && !studioFrontReadyRef.current) {
        return;
      }
      setReadyOutfitSig(outfitSig);
      setFramesReady(true);
    };

    // 1. Instant 0ms synchronous QHD LRU hit if already decoded in RAM!
    const syncHit = getCachedTurntableBundleSync(turntableSpec, seamlessStage);
    if (syncHit && (syncHit.atlasBitmap || syncHit.frames.length > 0)) {
      bundleRef.current = syncHit;
      framesRef.current = syncHit.frames;
      paintVersionRef.current++;
      markTurntableReady();
      setIsLoadingFrames(false);
      kickRenderRef.current?.();
      return;
    }

    // 1b. Instant 0ms synchronous Fast-Tier hit if Tier-0 is already in RAM while QHD finishes!
    const syncFast = getCachedFastBundleSync(turntableSpec);
    let receivedBundle = false;
    if (syncFast && syncFast.atlasBitmap) {
      receivedBundle = true;
      bundleRef.current = syncFast;
      framesRef.current = [];
      paintVersionRef.current++;
      markTurntableReady();
      setIsLoadingFrames(false);
      kickRenderRef.current?.();
    } else {
      if (!studioFrontReadyRef.current) {
        setFramesReady(false);
      }
      bundleRef.current = null;
      framesRef.current = [];
      posterBitmapRef.current = null;
      paintVersionRef.current++;
      kickRenderRef.current?.();
    }

    // Only run 2D poster canvas fallback for custom `.mp4` customer turntables lacking `_fast.webp`!
    if (!turntableSpec.fastAtlasUrl) {
      void extractProcessedPosterBitmap(turntableSpec, seamlessStage).then(
        (pBmp) => {
          if (!cancelled && pBmp && !receivedBundle) {
            posterBitmapRef.current = pBmp;
            bundleRef.current = null;
            framesRef.current = [];
            paintVersionRef.current++;
            kickRenderRef.current?.();
          }
        }
      );
    }

    const spinnerTimer = setTimeout(() => {
      if (!cancelled && !receivedBundle) {
        setIsLoadingFrames(true);
      }
    }, 450);

    void extractTurntableBitmapBundle(
      turntableSpec,
      seamlessStage,
      undefined,
      (progFrames) => {
        if (cancelled || progFrames.length === 0) return;
        receivedBundle = true;
        clearTimeout(spinnerTimer);
        framesRef.current = progFrames;
        paintVersionRef.current++;
        markTurntableReady();
        setIsLoadingFrames(false);
        kickRenderRef.current?.();
      },
      (fastBundle) => {
        if (cancelled || !fastBundle.atlasBitmap) return;
        // Only apply Tier-0 fast bundle if full 72-frame QHD hasn't already landed
        if (!bundleRef.current || bundleRef.current.isFastTier || !receivedBundle) {
          receivedBundle = true;
          clearTimeout(spinnerTimer);
          bundleRef.current = fastBundle;
          framesRef.current = [];
          paintVersionRef.current++;
          markTurntableReady();
          setIsLoadingFrames(false);
          kickRenderRef.current?.();
        }
      }
    )
      .then((bundle) => {
        clearTimeout(spinnerTimer);
        if (cancelled) return;
        if (bundle.atlasBitmap || bundle.frames.length > 0) {
          receivedBundle = true;
          bundleRef.current = bundle;
          framesRef.current = bundle.frames;
          paintVersionRef.current++;
          markTurntableReady();
          kickRenderRef.current?.();
        }
        setIsLoadingFrames(false);
      })
      .catch(() => {
        clearTimeout(spinnerTimer);
        if (!cancelled) setIsLoadingFrames(false);
      });

    return () => {
      cancelled = true;
      clearTimeout(spinnerTimer);
    };
  }, [mode, outfitSig, seamlessStage, strictSlotIsolation, turntableSpec]);

  // ZERO-COPY SINGLE-TEXTURE WEBGL RENDERER + 120Hz NATIVE TOUCH LOCK + EVENT-DRIVEN SLEEP!
  useEffect(() => {
    const stageEl = avatarStageRef.current;
    const glCanvas = glCanvasRef.current;
    const canvas2d = scrubCanvasRef.current;
    if (!stageEl || !glCanvas || !canvas2d) return;

    const ctx2d = canvas2d.getContext("2d");

    const gl = (glCanvas.getContext("webgl2", {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: "high-performance",
    }) ||
      glCanvas.getContext("webgl", {
        alpha: true,
        premultipliedAlpha: true,
        antialias: false,
        depth: false,
        stencil: false,
        powerPreference: "high-performance",
      })) as WebGLRenderingContext | null;

    let glProg: WebGLProgram | null = null;
    let glQuadBuf: WebGLBuffer | null = null;
    let glDummyTex: WebGLTexture | null = null;
    let glTexA: WebGLTexture | null = null;
    let glTexB: WebGLTexture | null = null;
    let glTexUpper: WebGLTexture | null = null;
    let glTexUpperB: WebGLTexture | null = null;
    let glTexStudioFront: WebGLTexture | null = null;
    let glTexStudioSideR: WebGLTexture | null = null;
    let glTexStudioBack: WebGLTexture | null = null;
    let glTexStudioSideL: WebGLTexture | null = null;
    let uploadedBundleRef: CachedFrameBundle | null = null;
    let uploadedUpperBundleRef: CachedFrameBundle | null = null;
    let uploadedStudioFrontVer = 0;
    let uploadedStudioSideRVer = 0;
    let uploadedStudioBackVer = 0;
    let uploadedStudioSideLVer = 0;
    let uRectLoc: WebGLUniformLocation | null = null;
    let uUvRectLoc: WebGLUniformLocation | null = null;
    let uCropYLoc: WebGLUniformLocation | null = null;
    let uMoodLoc: WebGLUniformLocation | null = null;
    let uTexelLoc: WebGLUniformLocation | null = null;
    let uCellBoundsLoc: WebGLUniformLocation | null = null;
    let uSeamlessLoc: WebGLUniformLocation | null = null;
    let uSharpAmtLoc: WebGLUniformLocation | null = null;
    let uShiftCountLoc: WebGLUniformLocation | null = null;
    let uShiftMetaLoc: WebGLUniformLocation | null = null;
    let uShiftTargetLoc: WebGLUniformLocation | null = null;
    let uShiftBoundsLoc: WebGLUniformLocation | null = null;
    let uSkinMulLoc: WebGLUniformLocation | null = null;
    let uTexLoc: WebGLUniformLocation | null = null;
    let uTexUpperLoc: WebGLUniformLocation | null = null;
    let uTexStudioLoc: WebGLUniformLocation | null = null;
    let uTexStudioNextLoc: WebGLUniformLocation | null = null;
    let uHasBaseTexLoc: WebGLUniformLocation | null = null;
    let uHasUpperLoc: WebGLUniformLocation | null = null;
    let uUpperUvRectLoc: WebGLUniformLocation | null = null;
    let uUpperSpliceLoc: WebGLUniformLocation | null = null;
    let uUpperShiftCountLoc: WebGLUniformLocation | null = null;
    let uUpperShiftMetaLoc: WebGLUniformLocation | null = null;
    let uUpperShiftTargetLoc: WebGLUniformLocation | null = null;
    let uUpperShiftBoundsLoc: WebGLUniformLocation | null = null;
    let uStudioMixLoc: WebGLUniformLocation | null = null;
    let uStudioCylLoc: WebGLUniformLocation | null = null;
    let uStudioPreColoredLoc: WebGLUniformLocation | null = null;
    let uSizeFitLoc: WebGLUniformLocation | null = null;
    let uSizeMetaLoc: WebGLUniformLocation | null = null;
    let uBodyContourLoc: WebGLUniformLocation | null = null;
    let uBodyLandmarksLoc: WebGLUniformLocation | null = null;
    let uRealDrapeLoc: WebGLUniformLocation | null = null;
    let uHasBagEquippedLoc: WebGLUniformLocation | null = null;

    if (gl) {
      glDummyTex = gl.createTexture();
      if (glDummyTex) {
        gl.bindTexture(gl.TEXTURE_2D, glDummyTex);
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA,
          1,
          1,
          0,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          new Uint8Array([0, 0, 0, 0])
        );
      }

      const compileShader = (type: number, src: string) => {
        const s = gl.createShader(type);
        if (!s) return null;
        gl.shaderSource(s, src);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
          gl.deleteShader(s);
          return null;
        }
        return s;
      };
      const vs = compileShader(
        gl.VERTEX_SHADER,
        `attribute vec2 aPos;
         uniform vec4 uRect;
         varying vec2 vLocal;
         void main() {
           vec2 p = uRect.xy + aPos * uRect.zw;
           gl_Position = vec4(p.x * 2.0 - 1.0, 1.0 - p.y * 2.0, 0.0, 1.0);
           vLocal = aPos;
         }`
      );
      const fs = compileShader(
        gl.FRAGMENT_SHADER,
        `precision highp float;
         varying vec2 vLocal;
         uniform sampler2D uTex;
         uniform sampler2D uTexUpper;
         uniform sampler2D uTexStudio;
         uniform sampler2D uTexStudioNext;
         uniform vec4 uUvRect;
         uniform vec4 uCropY;
         uniform vec3 uMood;
         uniform vec2 uTexel;
         uniform vec4 uCellBounds;
         uniform float uSeamless;
         uniform float uSharpAmt;
         uniform int uShiftCount;
         uniform vec4 uShiftMeta[4];
         uniform vec3 uShiftTarget[4];
         uniform vec4 uShiftBounds[4];
         uniform vec4 uSkinMul;

         uniform float uHasBaseTex;
         uniform float uHasUpper;
         uniform vec4 uUpperUvRect;
         uniform vec4 uUpperSplice;
         uniform int uUpperShiftCount;
         uniform vec4 uUpperShiftMeta[2];
         uniform vec3 uUpperShiftTarget[2];
         uniform vec4 uUpperShiftBounds[2];

         uniform float uStudioMix;
         uniform vec2 uStudioCyl;
         uniform float uStudioPreColored;
         uniform vec4 uSizeFit;
         uniform vec2 uSizeMeta;
         uniform vec4 uBodyContour;
         uniform vec4 uBodyLandmarks;
         uniform vec4 uRealDrape;
         uniform float uHasBagEquipped;

         vec3 sampleStraightSafe(vec2 uv, vec3 fallbackRgb) {
           vec4 s = texture2D(uTex, uv);
           if (s.a < 0.35) return fallbackRgb;
           return clamp(s.rgb / s.a, 0.0, 1.0);
         }

         vec3 sampleStudioSafe(vec2 uv, vec3 fallbackRgb) {
           if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return fallbackRgb;
           vec4 s = texture2D(uTexStudio, uv);
           if (s.a < 0.45) return fallbackRgb;
           return clamp(s.rgb / s.a, 0.0, 1.0);
         }

         float evalMaskWeight(int maskId, vec3 c, float lum, float chroma) {
           float r = c.r;
           float g = c.g;
           float b = c.b;
           if (maskId == 1) {
             return clamp((g - r - 0.003) / 0.028, 0.0, 1.0)
               * clamp((chroma - 0.016) / 0.036, 0.0, 1.0)
               * clamp((0.92 - lum) / 0.10, 0.0, 1.0);
           }
           if (maskId == 2) {
             return clamp((r - g - 0.19) / 0.09, 0.0, 1.0)
               * clamp((r - b - 0.20) / 0.09, 0.0, 1.0);
           }
           if (maskId == 3) {
             return clamp((b - r - 0.08) / 0.06, 0.0, 1.0)
               * clamp((b - g * 0.85 - 0.04) / 0.06, 0.0, 1.0)
               * clamp((0.90 - lum) / 0.10, 0.0, 1.0);
           }
           if (maskId == 4) {
             float isWarmSkin = clamp((r - g - 0.088) / 0.036, 0.0, 1.0)
               * clamp((r - b - 0.175) / 0.040, 0.0, 1.0)
               * clamp(((r - g) - (g - b) * 0.90 + 0.010) / 0.028, 0.0, 1.0)
               * clamp((0.93 - lum) / 0.05, 0.0, 1.0);
             float isDarkColored = clamp((0.50 - lum) / 0.08, 0.0, 1.0)
               * clamp((chroma - 0.055) / 0.032, 0.0, 1.0);
             float isMerlotBag = clamp(((r - g) - (g - b) - 0.042) / 0.026, 0.0, 1.0)
               * clamp((0.68 - lum) / 0.10, 0.0, 1.0);
             float lumFloor = mix(0.43, 0.27, clamp((0.048 - chroma) / 0.020, 0.0, 1.0));
             return clamp((lum - lumFloor) / 0.10, 0.0, 1.0)
               * (1.0 - max(isWarmSkin, max(isDarkColored, isMerlotBag)));
           }
           if (maskId == 5) {
             float isSkin5 = clamp((r - g - 0.068) / 0.034, 0.0, 1.0)
               * clamp((r - b - 0.135) / 0.038, 0.0, 1.0)
               * clamp((lum - 0.18) / 0.07, 0.0, 1.0);
             float isMerlot5 = max(
               clamp((r - g - 0.125) / 0.04, 0.0, 1.0),
               clamp((r - g - 0.030) / 0.024, 0.0, 1.0) * clamp((b - g + 0.012) / 0.020, 0.0, 1.0)
             );
             return clamp((lum - 0.13) / 0.05, 0.0, 1.0)
               * clamp((0.44 - lum) / 0.07, 0.0, 1.0)
               * (1.0 - max(isSkin5, isMerlot5));
           }
           if (maskId == 6) {
             return clamp((0.28 - lum) / 0.08, 0.0, 1.0)
               * clamp((0.095 - chroma) / 0.05, 0.0, 1.0);
           }
           if (maskId == 7) {
             return clamp((lum - 0.10) / 0.06, 0.0, 1.0)
               * clamp((0.40 - lum) / 0.08, 0.0, 1.0)
               * clamp((0.09 - chroma) / 0.05, 0.0, 1.0);
           }
           if (maskId == 8) {
             return clamp((b - r - 0.025) / 0.045, 0.0, 1.0)
               * clamp((0.70 - lum) / 0.12, 0.0, 1.0)
               * clamp((lum - 0.10) / 0.06, 0.0, 1.0);
           }
           if (maskId == 9) {
             return clamp((g - r + 0.015) / 0.045, 0.0, 1.0)
               * clamp((g - b - 0.005) / 0.045, 0.0, 1.0)
               * clamp((0.68 - lum) / 0.12, 0.0, 1.0)
               * clamp((lum - 0.14) / 0.06, 0.0, 1.0);
           }
           if (maskId == 10) {
             float notWarmSkin10 = 1.0 - clamp((g - b - 0.045) / 0.030, 0.0, 1.0);
             return clamp((r - g - 0.045) / 0.055, 0.0, 1.0)
               * clamp((lum - 0.44) / 0.10, 0.0, 1.0)
               * clamp((0.92 - lum) / 0.06, 0.0, 1.0)
               * notWarmSkin10;
           }
           if (maskId == 11) {
             float notWarmSkin11 = 1.0 - clamp((g - b - 0.042) / 0.028, 0.0, 1.0);
             return clamp((r - g - 0.092) / 0.055, 0.0, 1.0)
               * clamp((0.44 - lum) / 0.10, 0.0, 1.0)
               * notWarmSkin11;
           }
           if (maskId == 12) {
             return clamp((r - b - 0.15) / 0.08, 0.0, 1.0)
               * clamp((g - b - 0.07) / 0.06, 0.0, 1.0)
               * clamp((lum - 0.24) / 0.10, 0.0, 1.0)
               * clamp((0.78 - lum) / 0.10, 0.0, 1.0);
           }
           if (maskId == 13) {
             return clamp((lum - 0.38) / 0.08, 0.0, 1.0)
               * clamp((0.945 - lum) / 0.045, 0.0, 1.0)
               * clamp((0.085 - chroma) / 0.04, 0.0, 1.0);
           }
           if (maskId == 14) {
             if (lum > 0.91 || (lum > 0.76 && chroma < 0.05)) return 0.0;
             if (r > g + 0.05 && g > b + 0.025 && (r - b) > 0.105 && lum > 0.30 && lum < 0.80) return 0.0;
             return clamp((0.88 - lum) / 0.08, 0.0, 1.0);
           }
           return 0.0;
         }

         float evalHumanSkinImmunity(vec3 c, float lum, float srcAlpha, vec2 loc) {
           float faceLock = 1.0 - smoothstep(0.148, 0.172, loc.y);
           float inNeck = (1.0 - smoothstep(0.232, 0.268, loc.y))
             * (1.0 - smoothstep(0.085, 0.125, abs(loc.x - 0.478)));
           float neckSkin = inNeck
             * clamp((c.r - c.g - 0.045) / 0.024, 0.0, 1.0)
             * clamp((c.r - c.b - 0.105) / 0.032, 0.0, 1.0);
           float edgeHalo = 1.0 - smoothstep(0.90, 0.992, srcAlpha);
           return clamp(max(max(faceLock, neckSkin), edgeHalo), 0.0, 1.0);
         }

         vec3 applyPrimaryShifts(vec3 sRgb, vec2 loc, float srcAlpha) {
           if (uShiftCount <= 0) return sRgb;
           vec3 origRgb = sRgb;
           float mxC = max(origRgb.r, max(origRgb.g, origRgb.b));
           float mnC = min(origRgb.r, min(origRgb.g, origRgb.b));
           float chr = mxC - mnC;
           float lum = 0.299 * origRgb.r + 0.587 * origRgb.g + 0.114 * origRgb.b;
           float skinImm = evalHumanSkinImmunity(origRgb, lum, srcAlpha, loc);
           for (int i = 0; i < 4; i++) {
             if (i >= uShiftCount) break;
             vec4 bnd = uShiftBounds[i];
             float fy = smoothstep(bnd.x - 0.012, bnd.x + 0.012, loc.y)
               * (1.0 - smoothstep(bnd.y - 0.012, bnd.y + 0.012, loc.y));
             float fx = (bnd.z > 0.005 ? smoothstep(bnd.z - 0.022, bnd.z + 0.022, loc.x) : 1.0)
               * (bnd.w < 0.995 ? (1.0 - smoothstep(bnd.w - 0.022, bnd.w + 0.022, loc.x)) : 1.0);
             float boxW = fy * fx;
             if (boxW > 0.004) {
               int mId = int(uShiftMeta[i].x + 0.5);
               float w = evalMaskWeight(mId, origRgb, lum, chr)
                 * boxW
                 * (1.0 - skinImm);
               if (w > 0.008) {
                 float tLum = 0.299 * uShiftTarget[i].r + 0.587 * uShiftTarget[i].g + 0.114 * uShiftTarget[i].b;
                 bool darkToLight = tLum > uShiftMeta[i].y + 0.30;
                 float foldRatio = clamp(lum / max(uShiftMeta[i].y, 0.08), 0.32, 1.68);
                 float shaped = max(darkToLight ? 0.52 : 0.18, 1.0 + (foldRatio - 1.0) * (darkToLight ? 0.42 : 0.86));
                 float spec = foldRatio > 1.06 ? (foldRatio - 1.06) * (darkToLight ? 0.06 : uShiftMeta[i].z) : 0.0;
                 vec3 nextRgb = clamp(uShiftTarget[i] * shaped + vec3(spec), 0.0, 1.0);
                 sRgb = mix(sRgb, nextRgb, w);
               }
             }
           }
           return sRgb;
         }

         vec3 applyUpperShifts(vec3 sRgb, vec2 loc, float srcAlpha) {
           if (uUpperShiftCount <= 0) return sRgb;
           vec3 origRgb = sRgb;
           float mxC = max(origRgb.r, max(origRgb.g, origRgb.b));
           float mnC = min(origRgb.r, min(origRgb.g, origRgb.b));
           float chr = mxC - mnC;
           float lum = 0.299 * origRgb.r + 0.587 * origRgb.g + 0.114 * origRgb.b;
           float skinImm = evalHumanSkinImmunity(origRgb, lum, srcAlpha, loc);
           for (int i = 0; i < 2; i++) {
             if (i >= uUpperShiftCount) break;
             vec4 bnd = uUpperShiftBounds[i];
             float fy = smoothstep(bnd.x - 0.012, bnd.x + 0.012, loc.y)
               * (1.0 - smoothstep(bnd.y - 0.012, bnd.y + 0.012, loc.y));
             float fx = (bnd.z > 0.005 ? smoothstep(bnd.z - 0.022, bnd.z + 0.022, loc.x) : 1.0)
               * (bnd.w < 0.995 ? (1.0 - smoothstep(bnd.w - 0.022, bnd.w + 0.022, loc.x)) : 1.0);
             float boxW = fy * fx;
             if (boxW > 0.004) {
               int mId = int(uUpperShiftMeta[i].x + 0.5);
               float w = evalMaskWeight(mId, origRgb, lum, chr)
                 * boxW
                 * (1.0 - skinImm);
               if (w > 0.008) {
                 float tLum = 0.299 * uUpperShiftTarget[i].r + 0.587 * uUpperShiftTarget[i].g + 0.114 * uUpperShiftTarget[i].b;
                 bool darkToLight = tLum > uUpperShiftMeta[i].y + 0.30;
                 float foldRatio = clamp(lum / max(uUpperShiftMeta[i].y, 0.08), 0.32, 1.68);
                 float shaped = max(darkToLight ? 0.52 : 0.18, 1.0 + (foldRatio - 1.0) * (darkToLight ? 0.42 : 0.86));
                 float spec = foldRatio > 1.06 ? (foldRatio - 1.06) * (darkToLight ? 0.06 : uUpperShiftMeta[i].z) : 0.0;
                 vec3 nextRgb = clamp(uUpperShiftTarget[i] * shaped + vec3(spec), 0.0, 1.0);
                 sRgb = mix(sRgb, nextRgb, w);
               }
             }
           }
           return sRgb;
         }

         void main() {
           float vLocalY = vLocal.y;
           if (vLocalY < uCropY.x || vLocalY > uCropY.y) {
             gl_FragColor = vec4(0.0);
             return;
           }

           float mTop = uCropY.z > 0.0001
             ? smoothstep(uCropY.x, uCropY.x + uCropY.z, vLocalY)
             : 1.0;
           float mBot = uCropY.w > 0.0001
             ? 1.0 - smoothstep(uCropY.y - uCropY.w, uCropY.y, vLocalY)
             : 1.0;
           float cropMask = mTop * mBot;

           // 1a. Multi-Zone Customer Body-Scan Anatomical Sculpting + Real-Life Garment Ease & Hem Landing:
           //     Positions shoulders, bust, waist, hips, and real-life garment hem length according to the
           //     customer's 8-point body scan (Petite, Curvy Hourglass, Pear, Classic, Tall Editorial, Full-Sculpt)
           //     while keeping head/face (y < 0.148) and ankles/feet (y > 0.905) 100% anatomically undistorted!
           vec2 sLoc = vLocal;
           float headFree = smoothstep(0.148, 0.195, vLocal.y);
           float ankleFree = 1.0 - smoothstep(0.835, 0.905, vLocal.y);
           float bodyEnv = headFree * ankleFree;
           if (bodyEnv > 0.002) {
             float ySh = 0.192;
             float yBu = uBodyLandmarks.x;
             float yWa = uBodyLandmarks.y;
             float yHi = uBodyLandmarks.z;

             float dSh = (vLocal.y - ySh) / 0.055;
             float dBu = (vLocal.y - yBu) / 0.062;
             float dWa = (vLocal.y - yWa) / 0.065;
             float dHi = (vLocal.y - yHi) / 0.105;
             float gSh = exp(-0.5 * dSh * dSh);
             float gBu = exp(-0.5 * dBu * dBu);
             float gWa = exp(-0.5 * dWa * dWa);
             float gHi = exp(-0.5 * dHi * dHi);
             float gSum = max(0.001, gSh + gBu + gWa + gHi);

             float shMul = uBodyContour.x;
             float buMul = uBodyContour.y + uRealDrape.x;
             float waMul = uBodyContour.z + uRealDrape.y;
             float hiMul = uBodyContour.w + uRealDrape.z;
             float zoneScale = (gSh * shMul + gBu * buMul + gWa * waMul + gHi * hiMul) / gSum;
             float avgBody = (uBodyContour.x + uBodyContour.y + uBodyContour.z + uBodyContour.w) * 0.25;
             float relZoneScale = mix(1.0, zoneScale / max(0.82, avgBody), bodyEnv);

             float cxBody = 0.4765;
             float dxB = sLoc.x - cxBody;
             float radBody = exp(-(dxB * dxB) / (2.0 * 0.23 * 0.23));
             float effBodyX = clamp(1.0 + (relZoneScale - 1.0) * radBody, 0.80, 1.26);
             sLoc.x = cxBody + dxB / effBodyX;

             float waistEnv = smoothstep(0.24, 0.36, vLocal.y) * (1.0 - smoothstep(0.54, 0.72, vLocal.y));
             float realHemEnv = smoothstep(0.34, 0.48, vLocal.y) * (1.0 - smoothstep(0.84, 0.915, vLocal.y));
             sLoc.y = sLoc.y - uBodyLandmarks.w * waistEnv - uRealDrape.w * realHemEnv;
           }

           // 1b. Live Physical Size-Fit Garment Morph (XS / S / M / L / XL):
           //     Expands/tightens ONLY the garment silhouette & shifts garment hem length while
           //     keeping head/face (y < y0) and ankles/shoes (y > y1) 100% anatomically locked!
           float szStep = uSizeFit.x;
           float szEaseProfile = 0.0;
           if (abs(szStep) > 0.015) {
             float y0 = uSizeFit.y;
             float y1 = uSizeFit.z;
             float yPeak = uSizeFit.w;
             float hemDrop = uSizeMeta.x;

             float envUp = smoothstep(y0, min(yPeak, y0 + 0.095), vLocal.y);
             float envDn = 1.0 - smoothstep(max(yPeak, y1 - 0.13), y1 + 0.045, vLocal.y);
             float yEnv = envUp * envDn;

             float wDist = (vLocal.y - yPeak) / 0.135;
             float wBell = exp(-wDist * wDist * 0.5);
             szEaseProfile = yEnv * (0.56 + 0.54 * wBell);
             float easeAmt = szStep * 0.075 * szEaseProfile;

             float cx = 0.4765;
             float dx = sLoc.x - cx;
             float radEnv = exp(-(dx * dx) / (2.0 * 0.21 * 0.21));
             float scaleX = max(0.76, 1.0 + easeAmt * radEnv);
             sLoc.x = cx + dx / scaleX;

             float hemEnv = smoothstep(y0 + 0.05, min(y1, y0 + 0.22), vLocal.y)
               * (1.0 - smoothstep(y1 - 0.015, y1 + 0.085, vLocal.y));
             sLoc.y = sLoc.y - hemDrop * hemEnv;
           }

           vec3 finalRgb = vec3(1.0);
           float finalA = 0.0;

           // 2. Sample 72-frame Dual-Sheet Ultra-HD (448x1024/cell) 360° Turntable — pure unblended single-frame clarity!
           if (uHasBaseTex > 0.5 && uStudioMix < 0.5) {
             vec2 uvBase = clamp(uUvRect.xy + sLoc * uUvRect.zw, uCellBounds.xy, uCellBounds.zw);
             vec4 cBase = texture2D(uTex, uvBase);
             vec3 bRgb = cBase.a > 0.008 ? clamp(cBase.rgb / max(cBase.a, 0.004), 0.0, 1.0) : vec3(1.0);

             if (uSharpAmt > 0.01 && cBase.a > 0.65) {
               vec3 nRgb = sampleStraightSafe(vec2(uvBase.x, max(uCellBounds.y, uvBase.y - uTexel.y)), bRgb);
               vec3 s2Rgb = sampleStraightSafe(vec2(uvBase.x, min(uCellBounds.w, uvBase.y + uTexel.y)), bRgb);
               vec3 wRgb = sampleStraightSafe(vec2(max(uCellBounds.x, uvBase.x - uTexel.x), uvBase.y), bRgb);
               vec3 eRgb = sampleStraightSafe(vec2(min(uCellBounds.z, uvBase.x + uTexel.x), uvBase.y), bRgb);
               vec3 mnRgb = min(bRgb, min(min(nRgb, s2Rgb), min(wRgb, eRgb)));
               vec3 mxRgb = max(bRgb, max(max(nRgb, s2Rgb), max(wRgb, eRgb)));
               vec3 amp = sqrt(clamp(min(mnRgb, 1.0 - mxRgb) / max(mxRgb, vec3(0.004)), 0.0, 1.0)) * (-0.11 * uSharpAmt);
               bRgb = clamp((bRgb + (nRgb + s2Rgb + wRgb + eRgb) * amp) / (vec3(1.0) + 4.0 * amp), 0.0, 1.0);
             }

             vec3 rawBaseRgb = bRgb;
             bRgb = applyPrimaryShifts(bRgb, sLoc, cBase.a);
             float bA = cBase.a;

             if (uHasUpper > 0.5) {
               vec2 uvUp = uUpperUvRect.xy + sLoc * uUpperUvRect.zw;
               vec4 cUp = texture2D(uTexUpper, uvUp);
               vec3 rawURgb = cUp.a > 0.008 ? clamp(cUp.rgb / max(cUp.a, 0.004), 0.0, 1.0) : vec3(1.0);
               float rawLumU = 0.299 * rawURgb.r + 0.587 * rawURgb.g + 0.114 * rawURgb.b;
               vec3 uRgb = applyUpperShifts(rawURgb, sLoc, cUp.a);

               float spY = uUpperSplice.x;
               float spF = uUpperSplice.y;
               float modeId = uUpperSplice.z;
               float frontFac = uUpperSplice.w;

               float rawBaseLum = 0.299 * rawBaseRgb.r + 0.587 * rawBaseRgb.g + 0.114 * rawBaseRgb.b;
               float rawBaseSkin = clamp((rawBaseRgb.r - rawBaseRgb.g - 0.068) / 0.032, 0.0, 1.0)
                 * clamp((rawBaseRgb.r - rawBaseRgb.b - 0.135) / 0.036, 0.0, 1.0)
                 * clamp((rawBaseLum - 0.22) / 0.07, 0.0, 1.0);

               if (modeId > 4.5) {
                 // Mode 5: Open Jacket / Blazer / Coat with NO shirt worn underneath (Strict Per-Slot Isolation)!
                 // - Preserves full jacket sleeves & lapels while revealing neutral base bandeau/midriff in the open lapel channel
                 // - Suppresses any baked donor handbag when no bag is equipped!
                 float topSolid = 1.0 - smoothstep(spY - spF, spY + spF, sLoc.y);
                 float isWarmCamelTote = clamp((rawURgb.r - rawURgb.b - 0.175) / 0.045, 0.0, 1.0)
                   * smoothstep(0.41, 0.455, sLoc.y);
                 float isMerlotShoulderBag = (1.0 - uHasBagEquipped)
                   * clamp((rawURgb.r - rawURgb.g - 0.095) / 0.045, 0.0, 1.0)
                   * clamp((0.46 - rawLumU) / 0.10, 0.0, 1.0)
                   * smoothstep(0.06, 0.11, abs(sLoc.x - 0.478));
                 float isSleeveFabric = clamp((rawLumU - 0.46) / 0.09, 0.0, 1.0)
                   * (1.0 - isWarmCamelTote)
                   * (1.0 - isMerlotShoulderBag)
                   * (1.0 - smoothstep(0.472, 0.494, sLoc.y))
                   * cUp.a;
                 float outerBaseSkin = smoothstep(0.145, 0.175, abs(sLoc.x - 0.48))
                   * clamp((rawBaseRgb.r - rawBaseRgb.b - 0.13) / 0.05, 0.0, 1.0)
                   * (1.0 - smoothstep(0.462, 0.482, sLoc.y));
                 bA *= (1.0 - outerBaseSkin);

                 float openHole = 0.0;
                 if (frontFac > 0.02) {
                   float centerBand = 1.0 - smoothstep(0.046, 0.086, abs(sLoc.x - 0.4765));
                   float chestY = smoothstep(0.175, 0.205, sLoc.y) * (1.0 - smoothstep(spY - 0.01, spY + 0.02, sLoc.y));
                   if (centerBand * chestY > 0.01) {
                     float mxR = max(rawURgb.r, max(rawURgb.g, rawURgb.b));
                     float mnR = min(rawURgb.r, min(rawURgb.g, rawURgb.b));
                     float innerWhiteTank = evalMaskWeight(4, rawURgb, rawLumU, mxR - mnR);
                     openHole = clamp(innerWhiteTank, 0.0, 1.0) * centerBand * chestY * frontFac;
                   }
                 }

                 float upW = max(topSolid * (1.0 - openHole) * (1.0 - isMerlotShoulderBag), isSleeveFabric);
                 bRgb = mix(bRgb, uRgb, clamp(upW, 0.0, 1.0));
                 bA = mix(bA, cUp.a, topSolid) + (1.0 - topSolid) * max(0.0, isSleeveFabric - bA);
                 bA = clamp(bA, 0.0, 1.0);
               } else if (modeId > 3.5) {
                 // Mode 4: Full-Sleeve Blazer / Cardigan (Look 1 or Look 5) over Full-Length Trousers / Midi Skirt!
                 // Preserves 100% of long sleeves down to the cuffs (sLoc.y <= 0.49) while revealing high-waist trousers underneath!
                 float topSolid = 1.0 - smoothstep(spY - spF, spY + spF, sLoc.y);
                 float isWarmCamelTote = clamp((rawURgb.r - rawURgb.b - 0.175) / 0.045, 0.0, 1.0)
                   * smoothstep(0.42, 0.455, sLoc.y);
                 float isSleeveFabric = clamp((rawLumU - 0.46) / 0.10, 0.0, 1.0)
                   * (1.0 - isWarmCamelTote)
                   * (1.0 - smoothstep(0.472, 0.494, sLoc.y))
                   * (1.0 - smoothstep(0.115, 0.145, abs(sLoc.x - 0.478)))
                   * cUp.a;
                 // Suppress any stray outer bare-arm edge on Base (sLoc.y in [spY..0.482]) without punching holes in trousers!
                 float outerBaseSkin = smoothstep(0.145, 0.175, abs(sLoc.x - 0.48))
                   * clamp((rawBaseRgb.r - rawBaseRgb.b - 0.13) / 0.05, 0.0, 1.0)
                   * (1.0 - smoothstep(0.462, 0.482, sLoc.y));
                 bA *= (1.0 - outerBaseSkin);
                 float upW = max(topSolid, isSleeveFabric);
                 bRgb = mix(bRgb, uRgb, clamp(upW, 0.0, 1.0));
                 bA = mix(bA, cUp.a, topSolid) + (1.0 - topSolid) * max(0.0, isSleeveFabric - bA);
                 bA = clamp(bA, 0.0, 1.0);
               } else if (modeId < 1.5) {
                 // Mode 1: Separates Top / Jacket above Bottom (clean horizontal waist splice — preserves 100% intact Base pleats & hands!)
                 float upZone = 1.0 - smoothstep(spY - spF, spY + spF, sLoc.y);
                 float outA = mix(bA, cUp.a, upZone);
                 bRgb = mix(bRgb, uRgb, clamp(upZone, 0.0, 1.0));
                 bA = outA;
               } else {
                 // Mode 2 & 3: Jacket / Blazer / Coat layered OVER a Dress!
                 // Preserves head (y < 0.16) and full dress skirt below jacket hem (y > spY)!
                 float vertW = smoothstep(0.145, 0.178, sLoc.y)
                   * (1.0 - smoothstep(spY - spF, spY + spF, sLoc.y));
                 float jacketKeep = 1.0;
                 if (modeId < 2.5 && frontFac > 0.02) {
                   // Open Blazer/Coat: let the customer's actual Dress bodice show right through the open center lapels!
                   float centerBand = 1.0 - smoothstep(0.052, 0.095, abs(sLoc.x - 0.4765));
                   if (centerBand > 0.01) {
                     float mxU = max(uRgb.r, max(uRgb.g, uRgb.b));
                     float mnU = min(uRgb.r, min(uRgb.g, uRgb.b));
                     float lumU = 0.299 * uRgb.r + 0.587 * uRgb.g + 0.114 * uRgb.b;
                     float innerTankW = evalMaskWeight(4, uRgb, lumU, mxU - mnU);
                     float chestSkinW = clamp((uRgb.r - uRgb.g - 0.055) / 0.05, 0.0, 1.0)
                       * clamp((uRgb.g - uRgb.b - 0.035) / 0.05, 0.0, 1.0)
                       * clamp((lumU - 0.28) / 0.10, 0.0, 1.0);
                     float openHole = clamp(max(innerTankW, chestSkinW), 0.0, 1.0) * centerBand * frontFac;
                     jacketKeep = 1.0 - openHole;
                   }
                 }
                 float jW = vertW * jacketKeep * cUp.a;
                 float combA = max(bA, vertW * cUp.a);
                 bRgb = mix(bRgb, uRgb, clamp(jW, 0.0, 1.0));
                 bA = combA;
               }
             }

             finalRgb = bRgb;
             finalA = bA;
           }

           // 3. True 4K Studio Master (1350x2032 native, natural photographic skin & fabric — ZERO double-image ghosting!)
           if (uStudioMix > 0.5) {
             float cylScale = max(0.76, uStudioCyl.y);
             float stLocalX = 0.4783 + (sLoc.x - 0.4783) / cylScale;
             vec2 uvSt = vec2(
               0.5028 + (stLocalX - 0.4783) * 0.6809,
               0.0004 + sLoc.y * 1.0033
             );
             vec4 cSt = (uvSt.x >= 0.0 && uvSt.x <= 1.0 && uvSt.y >= 0.0 && uvSt.y <= 1.0)
               ? texture2D(uTexStudio, uvSt)
               : vec4(0.0);
             vec3 stRgb = cSt.a > 0.008 ? clamp(cSt.rgb / max(cSt.a, 0.004), 0.0, 1.0) : vec3(1.0);
             if (cSt.a > 0.65) {
               float stStepX = uStudioCyl.x > 0.0001 ? uStudioCyl.x : (1.0 / 1350.0);
               vec2 stStep = vec2(stStepX, stStepX * 0.66437);
               vec3 stN = sampleStudioSafe(vec2(uvSt.x, uvSt.y - stStep.y), stRgb);
               vec3 stS = sampleStudioSafe(vec2(uvSt.x, uvSt.y + stStep.y), stRgb);
               vec3 stW = sampleStudioSafe(vec2(uvSt.x - stStep.x, uvSt.y), stRgb);
               vec3 stE = sampleStudioSafe(vec2(uvSt.x + stStep.x, uvSt.y), stRgb);
               vec3 stMn = min(stRgb, min(min(stN, stS), min(stW, stE)));
               vec3 stMx = max(stRgb, max(max(stN, stS), max(stW, stE)));
               vec3 stAmp = sqrt(clamp(min(stMn, 1.0 - stMx) / max(stMx, vec3(0.004)), 0.0, 1.0)) * (-0.065);
               stRgb = clamp((stRgb + (stN + stS + stW + stE) * stAmp) / (vec3(1.0) + 4.0 * stAmp), 0.0, 1.0);
             }
             if (uStudioPreColored < 0.5) {
               stRgb = applyPrimaryShifts(stRgb, sLoc, cSt.a);
             }
             finalRgb = stRgb;
             finalA = cSt.a;
           }

           if (finalA < 0.008) {
             if (uSeamless < 0.5) {
               gl_FragColor = vec4(cropMask, cropMask, cropMask, cropMask);
             } else {
               gl_FragColor = vec4(0.0);
             }
             return;
           }

           // Subtle physical fabric tension highlight on snug/tight sizes vs softer drape on loose sizes
           if (abs(szStep) > 0.25 && szEaseProfile > 0.15) {
             float tensionShade = clamp(-szStep * 0.014 * szEaseProfile, -0.03, 0.03);
             finalRgb = clamp(finalRgb + vec3(tensionShade), 0.0, 1.0);
           }

           // Optional Customer Skin-Tone Harmonization in GPU
           if (uSkinMul.w > 0.5 && vLocalY < 0.96) {
             float lumS = 0.299 * finalRgb.r + 0.587 * finalRgb.g + 0.114 * finalRgb.b;
             float sw = clamp((finalRgb.r - finalRgb.g - 0.065) / 0.05, 0.0, 1.0)
               * clamp((0.24 - (finalRgb.r - finalRgb.g)) / 0.06, 0.0, 1.0)
               * clamp((finalRgb.g - finalRgb.b - 0.045) / 0.045, 0.0, 1.0)
               * clamp((lumS - 0.28) / 0.10, 0.0, 1.0)
               * clamp((0.82 - lumS) / 0.08, 0.0, 1.0) * 0.62;
             if (sw > 0.01) {
               finalRgb = clamp(mix(finalRgb, finalRgb * uSkinMul.rgb, sw), 0.0, 1.0);
             }
           }

           vec3 moodRgb = clamp(finalRgb * uMood, 0.0, 1.0);

           if (uSeamless < 0.5) {
             vec3 whiteComp = mix(vec3(1.0), moodRgb, finalA);
             gl_FragColor = vec4(whiteComp * cropMask, cropMask);
           } else {
             vec3 deSpill = clamp((moodRgb - vec3(1.0 - finalA) * 0.68) / max(finalA, 0.32), 0.0, 1.0);
             vec3 cleanRgb = mix(moodRgb, deSpill, clamp(1.0 - finalA, 0.0, 0.85));
             float outA = finalA * cropMask;
             gl_FragColor = vec4(cleanRgb * outA, outA);
           }
         }`
      );
      if (vs && fs) {
        const p = gl.createProgram();
        if (p) {
          gl.attachShader(p, vs);
          gl.attachShader(p, fs);
          gl.linkProgram(p);
          if (gl.getProgramParameter(p, gl.LINK_STATUS)) {
            glProg = p;
            gl.useProgram(p);
            const aPosLoc = gl.getAttribLocation(p, "aPos");
            uRectLoc = gl.getUniformLocation(p, "uRect");
            uUvRectLoc = gl.getUniformLocation(p, "uUvRect");
            uCropYLoc = gl.getUniformLocation(p, "uCropY");
            uMoodLoc = gl.getUniformLocation(p, "uMood");
            uTexelLoc = gl.getUniformLocation(p, "uTexel");
            uCellBoundsLoc = gl.getUniformLocation(p, "uCellBounds");
            uSeamlessLoc = gl.getUniformLocation(p, "uSeamless");
            uSharpAmtLoc = gl.getUniformLocation(p, "uSharpAmt");
            uShiftCountLoc = gl.getUniformLocation(p, "uShiftCount");
            uShiftMetaLoc = gl.getUniformLocation(p, "uShiftMeta[0]");
            uShiftTargetLoc = gl.getUniformLocation(p, "uShiftTarget[0]");
            uShiftBoundsLoc = gl.getUniformLocation(p, "uShiftBounds[0]");
            uSkinMulLoc = gl.getUniformLocation(p, "uSkinMul");

            uTexLoc = gl.getUniformLocation(p, "uTex");
            uTexUpperLoc = gl.getUniformLocation(p, "uTexUpper");
            uTexStudioLoc = gl.getUniformLocation(p, "uTexStudio");
            uTexStudioNextLoc = gl.getUniformLocation(p, "uTexStudioNext");
            uHasBaseTexLoc = gl.getUniformLocation(p, "uHasBaseTex");
            uHasUpperLoc = gl.getUniformLocation(p, "uHasUpper");
            uUpperUvRectLoc = gl.getUniformLocation(p, "uUpperUvRect");
            uUpperSpliceLoc = gl.getUniformLocation(p, "uUpperSplice");
            uUpperShiftCountLoc = gl.getUniformLocation(p, "uUpperShiftCount");
            uUpperShiftMetaLoc = gl.getUniformLocation(p, "uUpperShiftMeta[0]");
            uUpperShiftTargetLoc = gl.getUniformLocation(p, "uUpperShiftTarget[0]");
            uUpperShiftBoundsLoc = gl.getUniformLocation(p, "uUpperShiftBounds[0]");
            uStudioMixLoc = gl.getUniformLocation(p, "uStudioMix");
            uStudioCylLoc = gl.getUniformLocation(p, "uStudioCyl");
            uStudioPreColoredLoc = gl.getUniformLocation(p, "uStudioPreColored");
            uSizeFitLoc = gl.getUniformLocation(p, "uSizeFit");
            uSizeMetaLoc = gl.getUniformLocation(p, "uSizeMeta");
            uBodyContourLoc = gl.getUniformLocation(p, "uBodyContour");
            uBodyLandmarksLoc = gl.getUniformLocation(p, "uBodyLandmarks");
            uRealDrapeLoc = gl.getUniformLocation(p, "uRealDrape");
            uHasBagEquippedLoc = gl.getUniformLocation(p, "uHasBagEquipped");

            gl.uniform1i(uTexLoc, 0);
            gl.uniform1i(uTexUpperLoc, 1);
            gl.uniform1i(uTexStudioLoc, 2);
            gl.uniform1i(uTexStudioNextLoc, 3);

            glQuadBuf = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, glQuadBuf);
            gl.bufferData(
              gl.ARRAY_BUFFER,
              new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]),
              gl.STATIC_DRAW
            );
            gl.enableVertexAttribArray(aPosLoc);
            gl.vertexAttribPointer(aPosLoc, 2, gl.FLOAT, false, 0, 0);
          }
        }
      }
    }

    const uploadGpuTexture = (
      bmp: ImageBitmap | HTMLCanvasElement,
      isPremultiplied?: boolean
    ): WebGLTexture | null => {
      if (!gl) return null;
      const tex = gl.createTexture();
      if (!tex) return null;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(
        gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,
        isPremultiplied ? 0 : 1
      );
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bmp);
      return tex;
    };

    let cw = 432;
    let ch = 768;
    let dpr = 1;
    let dpr2d = 1;
    let rafId = 0;
    let lastTime = performance.now();

    const kickRender = () => {
      if (!rafId) {
        lastTime = performance.now();
        rafId = requestAnimationFrame((ts) => renderFrame(ts));
      }
    };
    kickRenderRef.current = kickRender;

    const updateCanvasSize = () => {
      // Full 3.0x Super-Retina physical pixel density delivers 1:1 native OLED sharpness with zero browser upscaling blur!
      dpr = Math.min(window.devicePixelRatio || 1, 3);
      dpr2d = Math.min(window.devicePixelRatio || 1, 2.5);
      cw = Math.max(160, stageEl.clientWidth);
      ch = Math.max(200, stageEl.clientHeight);
      const nextW = Math.round(cw * dpr);
      const nextH = Math.round(ch * dpr);
      if (glCanvas.width !== nextW || glCanvas.height !== nextH) {
        glCanvas.width = nextW;
        glCanvas.height = nextH;
      }
      const next2W = Math.round(cw * dpr2d);
      const next2H = Math.round(ch * dpr2d);
      if (canvas2d.width !== next2W || canvas2d.height !== next2H) {
        canvas2d.width = next2W;
        canvas2d.height = next2H;
      }
      kickRender();
    };
    updateCanvasSize();
    const ro = new ResizeObserver(updateCanvasSize);
    ro.observe(stageEl);

    // ========================================================================
    // NATIVE 120Hz TOUCH + MOUSE INPUT ENGINE (ZERO iOS SCROLL INTERFERENCE!)
    // ========================================================================
    let activeDrag = false;
    let gestureMode: "undecided" | "spin" | "scroll" = "undecided";
    let startX = 0;
    let startY = 0;
    let lastMoveX = 0;
    let lastMoveTs = 0;
    let movedDist = 0;

    const beginDrag = (clientX: number, clientY: number, isTouch: boolean, target: EventTarget | null) => {
      if ((target as HTMLElement)?.closest("button")) return false;
      if (ignoreLeftFraction > 0) {
        const rect = stageEl.getBoundingClientRect();
        const rx = (clientX - rect.left) / Math.max(1, rect.width);
        if (rx < ignoreLeftFraction) {
          return false;
        }
      }
      activeDrag = true;
      gestureMode = isTouch ? "undecided" : "spin";
      movedDist = 0;
      startX = clientX;
      startY = clientY;
      lastMoveX = clientX;
      lastMoveTs = performance.now();
      velYawRef.current = 0;
      targetYawRef.current = yawRef.current;
      return true;
    };

    const updateDrag = (clientX: number, clientY: number): boolean => {
      if (!activeDrag || gestureMode === "scroll") return false;
      const dx = clientX - startX;
      const dy = clientY - startY;
      movedDist = Math.hypot(dx, dy);

      if (gestureMode === "undecided") {
        if (movedDist < 3) return false;
        if (Math.abs(dy) > Math.abs(dx) * 1.15) {
          gestureMode = "scroll";
          activeDrag = false;
          return false;
        }
        gestureMode = "spin";
      }

      const nowTs = performance.now();
      const dtMove = Math.max(4, nowTs - lastMoveTs) / 1000;
      const stepDx = clientX - lastMoveX;
      lastMoveX = clientX;
      lastMoveTs = nowTs;

      if (movedDist > 4 && autoSpinRef.current) {
        setAutoSpin(false);
      }

      const radPerPx = (Math.PI * 2) / Math.max(210, cw * 0.66);
      const deltaYaw = -stepDx * radPerPx;
      if (inertiaSpin) {
        const instV = deltaYaw / dtMove;
        velYawRef.current =
          velYawRef.current * 0.38 + clamp(instV, -15, 15) * 0.62;
      }
      targetYawRef.current += deltaYaw;
      yawRef.current = targetYawRef.current;
      kickRender();
      return true;
    };

    const finishDrag = (clientX: number, clientY: number) => {
      if (!activeDrag) return;
      activeDrag = false;
      if (performance.now() - lastMoveTs > 65) {
        velYawRef.current = 0;
      }
      kickRender();

      if (movedDist < 6 && equippedRef.current.length > 0 && mode === "avatar") {
        const rect = stageEl.getBoundingClientRect();
        const rx =
          (clientX - rect.left) / Math.max(1, rect.width) -
          (centerXFracRef.current - 0.5);
        const ry = (clientY - rect.top) / Math.max(1, rect.height);
        if (rx > 0.24 && rx < 0.76 && ry > 0.12 && ry < 0.92) {
          const items = equippedRef.current;
          let picked: Product | undefined;
          const bagProd = items.find(
            (p) => classifyWearableSlotAndAnchors(p).slot === "bag"
          );
          if (bagProd && (rx < 0.42 || rx > 0.58) && ry > 0.25 && ry < 0.62) {
            picked = bagProd;
          } else if (ry > 0.78) {
            picked = items.find(
              (p) => classifyWearableSlotAndAnchors(p).slot === "shoes"
            );
          } else if (ry > 0.46) {
            picked = items.find((p) => {
              const s = classifyWearableSlotAndAnchors(p).slot;
              return s === "bottom" || s === "dress";
            });
          } else {
            picked = items.find((p) => {
              const s = classifyWearableSlotAndAnchors(p).slot;
              return s === "outerwear" || s === "top" || s === "dress";
            });
          }
          if (picked) {
            const fit = fitByProductIdRef.current.get(picked.id);
            setTappedInfo({ product: picked, fit });
            onSelectProductRef.current?.(picked, fit);
          }
        }
      }
    };

    // Dedicated `{ passive: false }` touch listeners so iOS Safari delivers raw 120Hz spin events!
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      beginDrag(t.clientX, t.clientY, true, e.target);
    };
    const onTouchMove = (e: TouchEvent) => {
      if (!activeDrag || e.touches.length !== 1) return;
      const t = e.touches[0];
      const spinning = updateDrag(t.clientX, t.clientY);
      if (spinning) {
        e.stopPropagation();
        if (e.cancelable) {
          e.preventDefault();
        }
      }
    };
    const onTouchEnd = (e: TouchEvent) => {
      const t = e.changedTouches[0];
      finishDrag(t ? t.clientX : lastMoveX, t ? t.clientY : startY);
    };

    // Desktop / Playwright mouse pointer handlers (`pointerType !== "touch"`)
    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      if (beginDrag(e.clientX, e.clientY, false, e.target)) {
        try {
          stageEl.setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
      }
    };
    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType === "touch" || !activeDrag) return;
      if (updateDrag(e.clientX, e.clientY)) {
        e.stopPropagation();
      }
    };
    const onPointerUp = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      try {
        if (stageEl.hasPointerCapture(e.pointerId)) {
          stageEl.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }
      finishDrag(e.clientX, e.clientY);
    };

    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) > 0 && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        targetZoomRef.current = clamp(
          targetZoomRef.current - Math.sign(e.deltaY) * 0.08,
          0.82,
          1.52
        );
        kickRender();
      }
    };

    stageEl.addEventListener("touchstart", onTouchStart, { passive: true });
    stageEl.addEventListener("touchmove", onTouchMove, { passive: false });
    stageEl.addEventListener("touchend", onTouchEnd, { passive: true });
    stageEl.addEventListener("touchcancel", onTouchEnd, { passive: true });
    stageEl.addEventListener("pointerdown", onPointerDown);
    stageEl.addEventListener("pointermove", onPointerMove, { passive: true });
    stageEl.addEventListener("pointerup", onPointerUp);
    stageEl.addEventListener("pointercancel", onPointerUp);
    stageEl.addEventListener("wheel", onWheel, { passive: false });

    let lastFrameIdx = -2;
    let lastZoom = -1;
    let lastCw = -1;
    let lastCh = -1;
    let lastPaintVer = -1;
    let lastVisMode: Render3DVisualMode | "" = "";
    let lastShowRings: boolean | null = null;
    let lastMoodId = "";
    let lastDimsSig = "";
    let lastSizeStepDrawn = -999;
    let lastStudioMixDrawn = -999;
    let lastCylBucketDrawn = -999;
    let lastDomDeg = -1;
    let lastCbDeg = -999;
    let overlayWasDirty = false;
    let deferredUploadTimer = 0;

    const scheduleDeferredUpload = () => {
      if (deferredUploadTimer) return;
      deferredUploadTimer = window.setTimeout(() => {
        deferredUploadTimer = 0;
        kickRender();
      }, 95);
    };

    const renderFrame = (now: number) => {
      rafId = 0;
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const isSpinningFinger = activeDrag && gestureMode === "spin";

      if (autoSpinRef.current && !isSpinningFinger) {
        targetYawRef.current += dt * 0.92;
      } else if (
        inertiaSpin &&
        !isSpinningFinger &&
        Math.abs(velYawRef.current) > 0.014
      ) {
        targetYawRef.current += velYawRef.current * dt;
        velYawRef.current *= Math.exp(-3.6 * dt);
        if (Math.abs(velYawRef.current) <= 0.014) velYawRef.current = 0;
      }

      // Gentle cardinal magnet-settle when released within ±13.5° of Front (0°) or Back (180°)
      // so the avatar never rests at an awkward half-rotated angle and cleanly upgrades to 4K Studio Master!
      if (
        mode === "avatar" &&
        !autoSpinRef.current &&
        !isSpinningFinger &&
        Math.abs(velYawRef.current) < 0.28
      ) {
        const dFrontRad = shortestAngleDeltaRad(targetYawRef.current, 0);
        const dBackRad = shortestAngleDeltaRad(targetYawRef.current, Math.PI);
        if (
          Math.abs(dFrontRad) > 0.002 &&
          Math.abs(dFrontRad) < (13.5 * Math.PI) / 180
        ) {
          velYawRef.current = 0;
          targetYawRef.current += dFrontRad;
        } else if (
          Math.abs(dBackRad) > 0.002 &&
          Math.abs(dBackRad) < (13.5 * Math.PI) / 180
        ) {
          velYawRef.current = 0;
          targetYawRef.current += dBackRad;
        }
      }

      if (isSpinningFinger) {
        yawRef.current = targetYawRef.current;
      } else {
        const yawDiff = targetYawRef.current - yawRef.current;
        if (Math.abs(yawDiff) > 0.0004) {
          yawRef.current += yawDiff * (1 - Math.exp(-20 * dt));
        } else {
          yawRef.current = targetYawRef.current;
        }
      }

      const zoomDiff = targetZoomRef.current - zoomRef.current;
      if (Math.abs(zoomDiff) > 0.0005) {
        zoomRef.current += zoomDiff * (1 - Math.exp(-16 * dt));
      } else {
        zoomRef.current = targetZoomRef.current;
      }

      // Smooth 120Hz spring animation when customer clicks XS / S / M / L / XL!
      const targetMorph = sizeMorphRef.current;
      const szDiff = targetMorph.sizeStep - animSizeStepRef.current;
      if (Math.abs(szDiff) > 0.003) {
        animSizeStepRef.current += szDiff * (1 - Math.exp(-18 * dt));
      } else {
        animSizeStepRef.current = targetMorph.sizeStep;
      }
      const hemDiff = targetMorph.hemDropLocal - animHemDropRef.current;
      if (Math.abs(hemDiff) > 0.0002) {
        animHemDropRef.current += hemDiff * (1 - Math.exp(-18 * dt));
      } else {
        animHemDropRef.current = targetMorph.hemDropLocal;
      }

      const normProgress =
        (((yawRef.current / (Math.PI * 2)) % 1) + 1) % 1;
      const exactDeg = normProgress * 360;

      const activeBundle = bundleRef.current;
      const activeUpperBundle = upperBundleRef.current;
      const frames = framesRef.current;
      const hasAtlas = Boolean(activeBundle?.atlasBitmap);
      const totalFrames = hasAtlas
        ? activeBundle?.totalFrames ||
          (activeBundle?.atlasBitmapB
            ? NUM_TURNTABLE_FRAMES
            : activeBundle?.framesPerSheet || ATLAS_FRAMES_PER_SHEET)
        : frames.length;
      const frameIdx =
        totalFrames > 0
          ? Math.floor(normProgress * totalFrames) % totalFrames
          : -1;

      const dims = dimsRef.current;
      const zoom = zoomRef.current;
      const curVisMode = visualModeRef.current;
      const curRings = showRingsRef.current;
      const curMood = lightingPresetRef.current;
      const macro = macroRef.current;
      const macroKey = macro
        ? `${macro.cropY0}:${macro.cropY1}:${macro.widthFrac}`
        : "full";
      const curCxFrac = centerXFracRef.current;
      const dimsSig = `${dims.heightInches}:${dims.bustInches}:${dims.waistInches}:${dims.hipsInches}:${dims.shoulderInches}:${dims.inseamInches}:${macroKey}:${curCxFrac}`;

      const deg = Math.round(exactDeg) % 360;
      if (deg !== lastDomDeg) {
        lastDomDeg = deg;
        if (degBadgeRef.current) {
          degBadgeRef.current.textContent = `${deg}° 360°`;
        }
        if (Math.abs(deg - lastCbDeg) >= 4 || (deg === 0 && lastCbDeg !== 0)) {
          lastCbDeg = deg;
          onYawChangeRef.current?.(deg);
        }
      }

      // Defer 66.8MB QHD GPU upload if customer's finger is actively spinning on Fast Tier -> 0ms hitch!
      const isActivelyMovingFast =
        isSpinningFinger || Math.abs(velYawRef.current) > 0.45;

      if (gl && glProg) {
        // Upload 4K Studio Master canvases (~4.8MB -> <2ms upload!) using strictly monotonic generation IDs (ZERO ABA collisions!)
        if (
          studioFrontReadyRef.current &&
          studioFrontVerRef.current !== uploadedStudioFrontVer &&
          studioFrontCanvasRef.current
        ) {
          if (glTexStudioFront) gl.deleteTexture(glTexStudioFront);
          glTexStudioFront = uploadGpuTexture(studioFrontCanvasRef.current, false);
          uploadedStudioFrontVer = studioFrontVerRef.current;
          lastFrameIdx = -2;
        } else if (!studioFrontReadyRef.current && glTexStudioFront) {
          gl.deleteTexture(glTexStudioFront);
          glTexStudioFront = null;
          uploadedStudioFrontVer = -1;
          lastFrameIdx = -2;
        }

        if (
          studioSideRReadyRef.current &&
          studioSideRVerRef.current !== uploadedStudioSideRVer &&
          studioSideRCanvasRef.current
        ) {
          if (glTexStudioSideR) gl.deleteTexture(glTexStudioSideR);
          glTexStudioSideR = uploadGpuTexture(studioSideRCanvasRef.current, false);
          uploadedStudioSideRVer = studioSideRVerRef.current;
          lastFrameIdx = -2;
        } else if (!studioSideRReadyRef.current && glTexStudioSideR) {
          gl.deleteTexture(glTexStudioSideR);
          glTexStudioSideR = null;
          uploadedStudioSideRVer = -1;
          lastFrameIdx = -2;
        }

        if (
          studioBackReadyRef.current &&
          studioBackVerRef.current !== uploadedStudioBackVer &&
          studioBackCanvasRef.current
        ) {
          if (glTexStudioBack) gl.deleteTexture(glTexStudioBack);
          glTexStudioBack = uploadGpuTexture(studioBackCanvasRef.current, false);
          uploadedStudioBackVer = studioBackVerRef.current;
          lastFrameIdx = -2;
        } else if (!studioBackReadyRef.current && glTexStudioBack) {
          gl.deleteTexture(glTexStudioBack);
          glTexStudioBack = null;
          uploadedStudioBackVer = -1;
          lastFrameIdx = -2;
        }

        if (
          studioSideLReadyRef.current &&
          studioSideLVerRef.current !== uploadedStudioSideLVer &&
          studioSideLCanvasRef.current
        ) {
          if (glTexStudioSideL) gl.deleteTexture(glTexStudioSideL);
          glTexStudioSideL = uploadGpuTexture(studioSideLCanvasRef.current, false);
          uploadedStudioSideLVer = studioSideLVerRef.current;
          lastFrameIdx = -2;
        } else if (!studioSideLReadyRef.current && glTexStudioSideL) {
          gl.deleteTexture(glTexStudioSideL);
          glTexStudioSideL = null;
          uploadedStudioSideLVer = -1;
          lastFrameIdx = -2;
        }

        // Primary Turntable Sheet upload (immediately purge stale GPU textures when activeBundle is null!)
        if (!activeBundle) {
          if (glTexA) {
            gl.deleteTexture(glTexA);
            glTexA = null;
          }
          if (glTexB) {
            gl.deleteTexture(glTexB);
            glTexB = null;
          }
          if (uploadedBundleRef) {
            uploadedBundleRef = null;
            lastFrameIdx = -2;
          }
        } else if (
          activeBundle !== uploadedBundleRef &&
          activeBundle.atlasBitmap
        ) {
          const canDeferUpgrade =
            isActivelyMovingFast &&
            Boolean(glTexA) &&
            uploadedBundleRef?.isFastTier &&
            !activeBundle.isFastTier;
          if (canDeferUpgrade) {
            scheduleDeferredUpload();
          } else {
            try {
              if (glTexA) gl.deleteTexture(glTexA);
              if (glTexB) {
                gl.deleteTexture(glTexB);
                glTexB = null;
              }
              glTexA = uploadGpuTexture(
                activeBundle.atlasBitmap,
                activeBundle.isPremultiplied
              );
              if (activeBundle.atlasBitmapB) {
                glTexB = uploadGpuTexture(
                  activeBundle.atlasBitmapB,
                  activeBundle.isPremultiplied
                );
              }
              uploadedBundleRef = activeBundle;
              lastFrameIdx = -2;
            } catch {
              // fallback cleanly if bitmap was disposed
            }
          }
        }

        // Optional Upper Turntable Sheet upload (for Multi-Slot Closet Splicing across ALL 72 frames!)
        if (!activeUpperBundle) {
          if (glTexUpper) {
            gl.deleteTexture(glTexUpper);
            glTexUpper = null;
          }
          if (glTexUpperB) {
            gl.deleteTexture(glTexUpperB);
            glTexUpperB = null;
          }
          uploadedUpperBundleRef = null;
        } else if (
          activeUpperBundle !== uploadedUpperBundleRef &&
          activeUpperBundle.atlasBitmap
        ) {
          const canDeferUpper =
            isActivelyMovingFast &&
            Boolean(glTexUpper) &&
            uploadedUpperBundleRef?.isFastTier &&
            !activeUpperBundle.isFastTier;
          if (canDeferUpper) {
            scheduleDeferredUpload();
          } else {
            try {
              if (glTexUpper) gl.deleteTexture(glTexUpper);
              if (glTexUpperB) {
                gl.deleteTexture(glTexUpperB);
                glTexUpperB = null;
              }
              glTexUpper = uploadGpuTexture(
                activeUpperBundle.atlasBitmap,
                activeUpperBundle.isPremultiplied
              );
              if (activeUpperBundle.atlasBitmapB) {
                glTexUpperB = uploadGpuTexture(
                  activeUpperBundle.atlasBitmapB,
                  activeUpperBundle.isPremultiplied
                );
              }
              uploadedUpperBundleRef = activeUpperBundle;
              lastFrameIdx = -2;
            } catch {
              // ignore
            }
          }
        }
      }

      // Compute 4K Studio Master state (STRICTLY BINARY 0.0 or 1.0 — NEVER partial blend two poses!)
      // All 54 products & Closet mixes spin smoothly on the 72-frame 3D GPU turntable across all rotation angles,
      // and snap cleanly to razor-sharp 1:1 Studio Master (`studioFrontTex` / `studioBackTex`) when settled at 0° or 180°!
      const distFront = Math.min(exactDeg, 360 - exactDeg);
      const distBack = Math.abs(exactDeg - 180);
      let studioMix = 0.0;
      const studioNextMix = 0.0;
      let studioCylScale = 1.0;
      let primaryStudioTex: WebGLTexture | null = glTexStudioFront;
      const nextStudioTex: WebGLTexture | null = null;
      const specCur = turntableSpecRef.current;
      const forceModularStudio360 =
        mode === "avatar" &&
        Boolean(
          specCur.isCustomMix ||
            specCur.upperOverlay ||
            specCur.colorwayShift ||
            (specCur.colorwayShifts && specCur.colorwayShifts.length > 0)
        );
      const studioTexStepX = forceModularStudio360 ? 1.0 / 900.0 : 1.0 / 1350.0;
      let cylBucket = -1;

      if (mode === "avatar") {
        if (forceModularStudio360) {
          // 100% Pure Modular Studio Photography across ALL 360° angles — ZERO horizontal video splicing, ZERO RGB recolor bleed!
          studioMix = 1.0;
          let localRad = 0;
          if (exactDeg < 48 || exactDeg >= 312) {
            primaryStudioTex = glTexStudioFront;
            localRad = shortestAngleDeltaRad(yawRef.current, 0);
          } else if (exactDeg < 132) {
            primaryStudioTex = glTexStudioSideR || glTexStudioFront;
            localRad = shortestAngleDeltaRad(yawRef.current, Math.PI * 0.5);
          } else if (exactDeg < 228) {
            primaryStudioTex = glTexStudioBack || glTexStudioFront;
            localRad = shortestAngleDeltaRad(yawRef.current, Math.PI);
          } else {
            primaryStudioTex = glTexStudioSideL || glTexStudioSideR || glTexStudioFront;
            localRad = shortestAngleDeltaRad(yawRef.current, Math.PI * 1.5);
          }
          studioCylScale = 0.89 + 0.11 * Math.max(0, Math.cos(localRad));
          cylBucket = Math.round(exactDeg * 2);
        } else {
          const isSettledIdle =
            !isSpinningFinger &&
            !autoSpinRef.current &&
            Math.abs(velYawRef.current) < 0.08;
          if (!glTexA) {
            if (distBack < 90 && glTexStudioBack) {
              studioMix = 1.0;
              primaryStudioTex = glTexStudioBack;
            } else if (glTexStudioFront) {
              studioMix = 1.0;
              primaryStudioTex = glTexStudioFront;
            }
          } else if (glTexStudioFront && isSettledIdle && distFront <= 2.6) {
            studioMix = 1.0;
            primaryStudioTex = glTexStudioFront;
          } else if (glTexStudioBack && isSettledIdle && distBack <= 2.6) {
            studioMix = 1.0;
            primaryStudioTex = glTexStudioBack;
          } else {
            studioMix = 0.0;
          }
        }
      }

      const needsMotionFrame =
        autoSpinRef.current ||
        isSpinningFinger ||
        Math.abs(velYawRef.current) > 0.014 ||
        Math.abs(targetYawRef.current - yawRef.current) > 0.0004 ||
        Math.abs(targetZoomRef.current - zoomRef.current) > 0.0005 ||
        Math.abs(targetMorph.sizeStep - animSizeStepRef.current) > 0.003 ||
        Math.abs(targetMorph.hemDropLocal - animHemDropRef.current) > 0.0002;

      if (
        frameIdx === lastFrameIdx &&
        cylBucket === lastCylBucketDrawn &&
        Math.abs(zoom - lastZoom) < 0.0006 &&
        cw === lastCw &&
        ch === lastCh &&
        paintVersionRef.current === lastPaintVer &&
        curVisMode === lastVisMode &&
        curRings === lastShowRings &&
        curMood === lastMoodId &&
        dimsSig === lastDimsSig &&
        Math.abs(animSizeStepRef.current - lastSizeStepDrawn) < 0.002 &&
        Math.abs(studioMix - lastStudioMixDrawn) < 0.004
      ) {
        if (needsMotionFrame) {
          rafId = requestAnimationFrame(renderFrame);
        }
        return;
      }

      lastFrameIdx = frameIdx;
      lastCylBucketDrawn = cylBucket;
      lastZoom = zoom;
      lastCw = cw;
      lastCh = ch;
      lastPaintVer = paintVersionRef.current;
      lastVisMode = curVisMode;
      lastShowRings = curRings;
      lastMoodId = curMood;
      lastDimsSig = dimsSig;
      lastSizeStepDrawn = animSizeStepRef.current;
      lastStudioMixDrawn = studioMix;

      // Frame geometry inside stage (maximizes clean full-screen avatar height with minimal studio margin!)
      const isNarrowMobile = cw < 460;
      const topPad = showHud
        ? compactHud
          ? 36
          : isNarrowMobile
          ? 38
          : 50
        : seamlessStage
        ? Math.round(ch * 0.022)
        : Math.max(18, Math.round(ch * 0.045));
      const baseBotPad = showHud
        ? isNarrowMobile
          ? 44
          : compactHud
          ? 44
          : 50
        : Math.round(ch * 0.022);
      const botPad = baseBotPad + bottomReservePx;
      const scaleAvailH = Math.max(120, ch - topPad - baseBotPad);
      const availH = Math.max(120, ch - topPad - botPad);

      const bpNow = bodyProfileRef.current;
      const drapeNow = outfitDrapeRef.current;
      const hScale = bpNow.heightScale;
      const bodyWidthScale = clamp(
        (bpNow.shoulderScale +
          bpNow.bustScale +
          bpNow.waistScale +
          bpNow.hipScale) *
          0.25,
        0.89,
        1.18
      );

      let drawH: number;
      let scaledW: number;
      let centerX: number;
      let drawY: number;
      let cropLocalMinY = -0.1;
      let cropLocalMaxY = 1.1;
      let cropFeatherTop = 0.0;
      let cropFeatherBot = 0.0;

      if (macro) {
        // Photorealistic Close-Up Item 360° Macro Framing (`mode === "product"`)
        const spanY = Math.max(0.18, macro.cropY1 - macro.cropY0);
        const maxDrawHBySharpness = 1780 / ATLAS_ROI_H;
        const maxDrawHByMacroW = ((cw * 0.90) / macro.widthFrac) * (16 / 9);
        const macroBaseH = Math.min(
          (ch * 0.78) / spanY,
          maxDrawHByMacroW,
          maxDrawHBySharpness
        );
        drawH = macroBaseH * zoom;
        const drawW = drawH * (9 / 16);
        scaledW = drawW * bodyWidthScale;
        centerX = cw * 0.5;
        const midY = (macro.cropY0 + macro.cropY1) * 0.5;
        drawY = ch * 0.53 - midY * drawH;

        cropLocalMinY = (macro.cropY0 - ATLAS_ROI_Y0) / ATLAS_ROI_H;
        cropLocalMaxY = (macro.cropY1 - ATLAS_ROI_Y0) / ATLAS_ROI_H;
        cropFeatherTop = macro.featherTop / ATLAS_ROI_H;
        cropFeatherBot = macro.featherBot / ATLAS_ROI_H;
      } else {
        const maxDrawHByWidth = (cw / 0.58) * (16 / 9);
        const baseDrawH = Math.min(scaleAvailH / 0.79, maxDrawHByWidth);
        const maxDrawHByClearance =
          bottomReservePx > 0 ? (availH * 0.985) / 0.758 : Infinity;
        drawH = Math.min(baseDrawH * hScale, maxDrawHByClearance) * zoom;
        const drawW = drawH * (9 / 16);
        scaledW = drawW * bodyWidthScale;
        centerX = cw * curCxFrac;
        if (curCxFrac > 0.52) {
          centerX = Math.min(centerX, cw - scaledW * 0.275);
        }

        const figSpanH = drawH * 0.758;
        const soleScreenY =
          figSpanH < availH * 0.90
            ? topPad + (availH + figSpanH) * 0.5
            : topPad + availH * 0.978;
        drawY = soleScreenY - drawH * 0.888;
      }

      const dstW = ATLAS_ROI_W * scaledW;
      const dstH = ATLAS_ROI_H * drawH;
      const dstX = centerX + (ATLAS_ROI_X0 - 0.5) * scaledW;
      const dstY = drawY + ATLAS_ROI_Y0 * drawH;

      let renderedViaWebGL = false;

      const hasUploadedBase = Boolean(
        hasAtlas && glTexA && frameIdx >= 0 && uploadedBundleRef
      );
      const canRenderStudioOnly = Boolean(
        studioMix > 0.99 && primaryStudioTex
      );

      // ULTRA-FAST HARDWARE WEBGL 4K STUDIO + 72-FRAME QHD + MULTI-SLOT SPLICING + LIVE SIZE-FIT MORPH!
      if (gl && glProg && (hasUploadedBase || canRenderStudioOnly)) {
        const curShifts = activeShiftsRef.current;
        const curUpShifts = activeUpperShiftsRef.current;
        const curSkinHex = skinToneHexRef.current;
        const specNow = turntableSpecRef.current;

        if (posterImgRef.current) {
          posterImgRef.current.style.opacity = "0";
        }

        let u0 = 0;
        let v0 = 0;
        let uw = 1;
        let vh = 1;
        let sheetW = 4080;
        let sheetH = 4092;
        let useB = false;
        const baseB = uploadedBundleRef;

        if (hasUploadedBase && baseB) {
          const cols = baseB.cols || ATLAS_COLS;
          const rows = baseB.rows || ATLAS_ROWS;
          const perSheet = baseB.framesPerSheet || ATLAS_FRAMES_PER_SHEET;
          const cwCell = baseB.cellW || ATLAS_CELL_W;
          const chCell = baseB.cellH || ATLAS_CELL_H;
          const bTotal = baseB.totalFrames || perSheet;
          const bFrameIdx = Math.floor(normProgress * bTotal) % bTotal;
          useB = bFrameIdx >= perSheet && Boolean(glTexB);
          const localIdx = useB ? bFrameIdx - perSheet : bFrameIdx % perSheet;
          const col = localIdx % cols;
          const row = (localIdx / cols) | 0;
          sheetW = cols * cwCell;
          sheetH = rows * chCell;
          const padU = 0.5 / sheetW;
          const padV = 0.5 / sheetH;
          u0 = col / cols + padU;
          v0 = row / rows + padV;
          uw = 1 / cols - 2 * padU;
          vh = 1 / rows - 2 * padV;
        }

        const moodGain =
          curMood === "golden_atelier"
            ? [1.05, 1.01, 0.94]
            : curMood === "runway_spotlight"
            ? [1.03, 1.03, 1.04]
            : curMood === "evening_soiree"
            ? [1.06, 0.99, 0.92]
            : [1.0, 1.0, 1.0];

        const shiftCount = Math.min(4, curShifts.length);
        const metaArr = new Float32Array(16);
        const targetArr = new Float32Array(12);
        const boundsArr = new Float32Array(16);
        for (let si = 0; si < shiftCount; si++) {
          const sh = curShifts[si];
          const [tr, tg, tb] = hexToRgb01(sh.targetHex);
          const nativeHex =
            sh.nativeHex || DEFAULT_MASK_NATIVE_HEX[sh.sourceMask];
          const [dr, dg, db] = hexToRgb01(nativeHex);
          const donorLum = clamp(0.299 * dr + 0.587 * dg + 0.114 * db, 0.11, 0.85);
          metaArr[si * 4] = DONOR_MASK_TO_GL_ID[sh.sourceMask] || 0;
          metaArr[si * 4 + 1] = donorLum;
          metaArr[si * 4 + 2] = sh.isMetallic ? 0.30 : 0.14;
          metaArr[si * 4 + 3] = 0;

          targetArr[si * 3] = tr;
          targetArr[si * 3 + 1] = tg;
          targetArr[si * 3 + 2] = tb;

          boundsArr[si * 4] = clamp(
            (sh.yRange[0] - ATLAS_ROI_Y0) / ATLAS_ROI_H,
            0,
            1
          );
          boundsArr[si * 4 + 1] = clamp(
            (sh.yRange[1] - ATLAS_ROI_Y0) / ATLAS_ROI_H,
            0,
            1
          );
          const yawShiftX =
            sh.xRange && studioMix < 0.5
              ? -0.022 * Math.sin((exactDeg * Math.PI) / 180)
              : 0;
          boundsArr[si * 4 + 2] = sh.xRange
            ? clamp((sh.xRange[0] + yawShiftX - ATLAS_ROI_X0) / ATLAS_ROI_W, 0, 1)
            : 0;
          boundsArr[si * 4 + 3] = sh.xRange
            ? clamp((sh.xRange[1] + yawShiftX - ATLAS_ROI_X0) / ATLAS_ROI_W, 0, 1)
            : 1;
        }

        // Upper Overlay Uniforms (Multi-Slot Closet Splicing!)
        const upSpec = specNow.upperOverlay;
        const upB = uploadedUpperBundleRef;
        const hasValidUpper = Boolean(upSpec && glTexUpper && upB);
        let upU0 = 0;
        let upV0 = 0;
        let upUw = 1;
        let upVh = 1;
        let spliceLocalY = 0.4;
        let spliceLocalF = 0.03;
        let upperModeId = 1;
        let frontFacingW = 0;
        let useUpperB = false;

        if (hasValidUpper && upSpec && upB) {
          const uCols = upB.cols || ATLAS_COLS;
          const uRows = upB.rows || ATLAS_ROWS;
          const uPerSheet = upB.framesPerSheet || ATLAS_FRAMES_PER_SHEET;
          const uCwCell = upB.cellW || ATLAS_CELL_W;
          const uChCell = upB.cellH || ATLAS_CELL_H;
          const uTotal = upB.totalFrames || uPerSheet;
          const uFrameIdx = Math.floor(normProgress * uTotal) % uTotal;
          useUpperB = uFrameIdx >= uPerSheet && Boolean(glTexUpperB);
          const uLocal = useUpperB ? uFrameIdx - uPerSheet : uFrameIdx % uPerSheet;
          const uCol = uLocal % uCols;
          const uRow = (uLocal / uCols) | 0;
          const uPadU = 0.5 / (uCols * uCwCell);
          const uPadV = 0.5 / (uRows * uChCell);
          upU0 = uCol / uCols + uPadU;
          upV0 = uRow / uRows + uPadV;
          upUw = 1 / uCols - 2 * uPadU;
          upVh = 1 / uRows - 2 * uPadV;

          spliceLocalY = clamp(
            (upSpec.spliceYVirtual - ATLAS_ROI_Y0) / ATLAS_ROI_H,
            0.18,
            0.92
          );
          spliceLocalF = Math.max(0.015, upSpec.featherVirtual / ATLAS_ROI_H);
          upperModeId =
            upSpec.blendMode === "open_outer_no_shirt"
              ? 5
              : upSpec.blendMode === "jacket_over_pants"
              ? 4
              : upSpec.blendMode === "open_outer_over_dress"
              ? 2
              : upSpec.blendMode === "closed_outer_over_dress"
              ? 3
              : 1;
          frontFacingW =
            distFront < 82
              ? 1 - clamp((distFront - 48) / 34, 0, 1)
              : 0;
        }

        const upShiftCount = hasValidUpper ? Math.min(2, curUpShifts.length) : 0;
        const upMetaArr = new Float32Array(8);
        const upTargetArr = new Float32Array(6);
        const upBoundsArr = new Float32Array(8);
        for (let ui = 0; ui < upShiftCount; ui++) {
          const sh = curUpShifts[ui];
          const [tr, tg, tb] = hexToRgb01(sh.targetHex);
          const nativeHex =
            sh.nativeHex || DEFAULT_MASK_NATIVE_HEX[sh.sourceMask];
          const [dr, dg, db] = hexToRgb01(nativeHex);
          const donorLum = clamp(0.299 * dr + 0.587 * dg + 0.114 * db, 0.11, 0.85);
          upMetaArr[ui * 4] = DONOR_MASK_TO_GL_ID[sh.sourceMask] || 0;
          upMetaArr[ui * 4 + 1] = donorLum;
          upMetaArr[ui * 4 + 2] = sh.isMetallic ? 0.30 : 0.14;
          upMetaArr[ui * 4 + 3] = 0;

          upTargetArr[ui * 3] = tr;
          upTargetArr[ui * 3 + 1] = tg;
          upTargetArr[ui * 3 + 2] = tb;

          upBoundsArr[ui * 4] = clamp(
            (sh.yRange[0] - ATLAS_ROI_Y0) / ATLAS_ROI_H,
            0,
            1
          );
          upBoundsArr[ui * 4 + 1] = clamp(
            (sh.yRange[1] - ATLAS_ROI_Y0) / ATLAS_ROI_H,
            0,
            1
          );
          const upYawShiftX =
            sh.xRange && studioMix < 0.5
              ? -0.022 * Math.sin((exactDeg * Math.PI) / 180)
              : 0;
          upBoundsArr[ui * 4 + 2] = sh.xRange
            ? clamp((sh.xRange[0] + upYawShiftX - ATLAS_ROI_X0) / ATLAS_ROI_W, 0, 1)
            : 0;
          upBoundsArr[ui * 4 + 3] = sh.xRange
            ? clamp((sh.xRange[1] + upYawShiftX - ATLAS_ROI_X0) / ATLAS_ROI_W, 0, 1)
            : 1;
        }

        let skinMulVec: [number, number, number, number] = [1, 1, 1, 0];
        if (curSkinHex) {
          const [sr, sg, sb] = hexToRgb01(curSkinHex);
          skinMulVec = [
            clamp((sr / 0.78) * 0.5, 0, 1) * 2,
            clamp((sg / 0.57) * 0.5, 0, 1) * 2,
            clamp((sb / 0.45) * 0.5, 0, 1) * 2,
            1,
          ];
        }

        gl.viewport(0, 0, glCanvas.width, glCanvas.height);
        if (seamlessStage) {
          gl.clearColor(0, 0, 0, 0);
        } else {
          gl.clearColor(1, 1, 1, 1);
        }
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.useProgram(glProg);

        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(
          gl.TEXTURE_2D,
          hasUploadedBase ? (useB ? glTexB : glTexA) : glDummyTex
        );
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(
          gl.TEXTURE_2D,
          hasValidUpper
            ? useUpperB
              ? glTexUpperB
              : glTexUpper
            : glDummyTex
        );
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(
          gl.TEXTURE_2D,
          studioMix > 0.004 && primaryStudioTex ? primaryStudioTex : glDummyTex
        );
        gl.activeTexture(gl.TEXTURE3);
        gl.bindTexture(
          gl.TEXTURE_2D,
          studioNextMix > 0.004 && nextStudioTex ? nextStudioTex : glDummyTex
        );
        gl.activeTexture(gl.TEXTURE0);

        gl.uniform4f(uRectLoc, dstX / cw, dstY / ch, dstW / cw, dstH / ch);
        gl.uniform4f(uUvRectLoc, u0, v0, uw, vh);
        gl.uniform2f(uTexelLoc, 1 / sheetW, 1 / sheetH);
        gl.uniform4f(uCellBoundsLoc, u0, v0, u0 + uw, v0 + vh);
        gl.uniform4f(
          uCropYLoc,
          cropLocalMinY,
          cropLocalMaxY,
          cropFeatherTop,
          cropFeatherBot
        );
        gl.uniform3f(uMoodLoc, moodGain[0], moodGain[1], moodGain[2]);
        gl.uniform1f(uSeamlessLoc, seamlessStage ? 1.0 : 0.0);
        gl.uniform1f(
          uSharpAmtLoc,
          baseB?.isFastTier ? 0.52 : 0.36
        );
        gl.uniform1i(uShiftCountLoc, shiftCount);
        if (shiftCount > 0) {
          gl.uniform4fv(uShiftMetaLoc, metaArr);
          gl.uniform3fv(uShiftTargetLoc, targetArr);
          gl.uniform4fv(uShiftBoundsLoc, boundsArr);
        }

        gl.uniform1f(uHasBaseTexLoc, hasUploadedBase ? 1.0 : 0.0);
        gl.uniform1f(uHasUpperLoc, hasValidUpper ? 1.0 : 0.0);
        if (hasValidUpper) {
          gl.uniform4f(uUpperUvRectLoc, upU0, upV0, upUw, upVh);
          gl.uniform4f(
            uUpperSpliceLoc,
            spliceLocalY,
            spliceLocalF,
            upperModeId,
            frontFacingW
          );
        }
        gl.uniform1i(uUpperShiftCountLoc, upShiftCount);
        if (upShiftCount > 0) {
          gl.uniform4fv(uUpperShiftMetaLoc, upMetaArr);
          gl.uniform3fv(uUpperShiftTargetLoc, upTargetArr);
          gl.uniform4fv(uUpperShiftBoundsLoc, upBoundsArr);
        }

        gl.uniform1f(
          uStudioMixLoc,
          primaryStudioTex ? studioMix : 0.0
        );
        gl.uniform2f(
          uStudioCylLoc,
          studioTexStepX,
          studioCylScale
        );
        gl.uniform1f(
          uStudioPreColoredLoc,
          studioPreColoredRef.current ? 1.0 : 0.0
        );
        gl.uniform4f(
          uSizeFitLoc,
          animSizeStepRef.current,
          targetMorph.yStartLocal,
          targetMorph.yEndLocal,
          targetMorph.yWaistPeakLocal
        );
        gl.uniform2f(
          uSizeMetaLoc,
          animHemDropRef.current,
          targetMorph.slotCode
        );
        gl.uniform4f(
          uBodyContourLoc,
          bpNow.shoulderScale,
          bpNow.bustScale,
          bpNow.waistScale,
          bpNow.hipScale
        );
        gl.uniform4f(
          uBodyLandmarksLoc,
          bpNow.landmarksLocalY.bust,
          bpNow.landmarksLocalY.waist,
          bpNow.landmarksLocalY.fullHip,
          bpNow.waistShiftLocalY
        );
        gl.uniform4f(
          uRealDrapeLoc,
          drapeNow.bustEaseDelta,
          drapeNow.waistEaseDelta,
          drapeNow.hipEaseDelta,
          drapeNow.realHemShiftLocal
        );
        gl.uniform1f(
          uHasBagEquippedLoc,
          specNow.hasBagEquipped ? 1.0 : 0.0
        );

        gl.uniform4f(
          uSkinMulLoc,
          skinMulVec[0],
          skinMulVec[1],
          skinMulVec[2],
          skinMulVec[3]
        );
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        renderedViaWebGL = true;
      } else if (gl && !hasAtlas) {
        gl.viewport(0, 0, glCanvas.width, glCanvas.height);
        if (seamlessStage) {
          gl.clearColor(0, 0, 0, 0);
        } else {
          gl.clearColor(1, 1, 1, 1);
        }
        gl.clear(gl.COLOR_BUFFER_BIT);
      }

      // 2D Canvas path: used ONLY when Heatmap / Scan Rings overlays are active OR as fallback for custom MP4 frames!
      const needsOverlay =
        mode === "avatar" &&
        ((curVisMode === "heatmap" && equippedRef.current.length > 0) ||
          curRings ||
          curVisMode === "xray");

      if (ctx2d && (!renderedViaWebGL || needsOverlay || overlayWasDirty)) {
        ctx2d.save();
        ctx2d.scale(dpr2d, dpr2d);
        ctx2d.clearRect(0, 0, cw, ch);

        if (!renderedViaWebGL) {
          if (macro) {
            ctx2d.beginPath();
            ctx2d.rect(
              0,
              drawY + macro.cropY0 * drawH,
              cw,
              (macro.cropY1 - macro.cropY0) * drawH
            );
            ctx2d.clip();
          }
          try {
            if (hasAtlas && activeBundle?.atlasBitmap && frameIdx >= 0) {
              if (posterImgRef.current) {
                posterImgRef.current.style.opacity = "0";
              }
              const cols = activeBundle.cols || ATLAS_COLS;
              const perSheet =
                activeBundle.framesPerSheet || ATLAS_FRAMES_PER_SHEET;
              const cwCell = activeBundle.cellW || 448;
              const chCell = activeBundle.cellH || 1024;
              const useB =
                frameIdx >= perSheet && Boolean(activeBundle.atlasBitmapB);
              const sheetBmp = useB
                ? activeBundle.atlasBitmapB!
                : activeBundle.atlasBitmap;
              const localIdx = useB ? frameIdx - perSheet : frameIdx % perSheet;
              const col = localIdx % cols;
              const row = (localIdx / cols) | 0;
              ctx2d.drawImage(
                sheetBmp,
                col * cwCell,
                row * chCell,
                cwCell,
                chCell,
                dstX,
                dstY,
                dstW,
                dstH
              );
            } else if (frames.length > 0 && frameIdx >= 0) {
              if (posterImgRef.current) {
                posterImgRef.current.style.opacity = "0";
              }
              const bmp = frames[frameIdx];
              ctx2d.drawImage(bmp, centerX - scaledW * 0.5, drawY, scaledW, drawH);
            } else if (posterBitmapRef.current) {
              const pBmp = posterBitmapRef.current;
              ctx2d.drawImage(pBmp, centerX - scaledW * 0.5, drawY, scaledW, drawH);
            }
          } catch {
            // Safely skip frame if GPU texture was reclaimed mid-transition
          }
        }

        if (curVisMode === "heatmap" && equippedRef.current.length > 0) {
          const primary = equippedRef.current.find(
            (p) => classifyWearableSlotAndAnchors(p).slot !== "bag"
          );
          const fit = primary
            ? fitByProductIdRef.current.get(primary.id)
            : undefined;
          const bFeel = fit?.zones.find((z) => z.zone === "Bust")?.feel;
          const wFeel = fit?.zones.find((z) => z.zone === "Waist")?.feel;
          const hFeel = fit?.zones.find((z) => z.zone === "Hips")?.feel;

          const bDrawFrac = ATLAS_ROI_Y0 + bpNow.landmarksLocalY.bust * ATLAS_ROI_H;
          const wDrawFrac = ATLAS_ROI_Y0 + bpNow.landmarksLocalY.waist * ATLAS_ROI_H;
          const hDrawFrac = ATLAS_ROI_Y0 + bpNow.landmarksLocalY.fullHip * ATLAS_ROI_H;

          const zones: Array<[number, number, ZoneFeel | undefined]> = [
            [bDrawFrac, scaledW * 0.16 * bpNow.bustScale, bFeel],
            [wDrawFrac, scaledW * 0.135 * bpNow.waistScale, wFeel],
            [hDrawFrac, scaledW * 0.175 * bpNow.hipScale, hFeel],
          ];
          for (const [yFrac, rxZone, feel] of zones) {
            const zy = drawY + drawH * yFrac;
            const rg = ctx2d.createRadialGradient(
              centerX,
              zy,
              4,
              centerX,
              zy,
              rxZone * 1.25
            );
            rg.addColorStop(0, feelToRgba(feel, 0.34));
            rg.addColorStop(1, feelToRgba(feel, 0.0));
            ctx2d.fillStyle = rg;
            ctx2d.beginPath();
            ctx2d.ellipse(
              centerX,
              zy,
              rxZone * 1.25,
              drawH * 0.055,
              0,
              0,
              Math.PI * 2
            );
            ctx2d.fill();
          }
        }

        if (curRings || curVisMode === "xray") {
          const bRingY = ATLAS_ROI_Y0 + bpNow.landmarksLocalY.bust * ATLAS_ROI_H;
          const wRingY = ATLAS_ROI_Y0 + bpNow.landmarksLocalY.waist * ATLAS_ROI_H;
          const hRingY = ATLAS_ROI_Y0 + bpNow.landmarksLocalY.fullHip * ATLAS_ROI_H;
          const ringSpecs: Array<[number, number, string, string]> = [
            [bRingY, scaledW * 0.155 * bpNow.bustScale, "#10B981", `${dims.bustInches}" B`],
            [wRingY, scaledW * 0.132 * bpNow.waistScale, "#244B3B", `${dims.waistInches}" W`],
            [hRingY, scaledW * 0.172 * bpNow.hipScale, "#0EA5E9", `${dims.hipsInches}" H`],
          ];
          ctx2d.save();
          for (const [yFrac, rxRing, hex, lbl] of ringSpecs) {
            const ry = drawY + drawH * yFrac;
            ctx2d.strokeStyle = hex;
            ctx2d.lineWidth = 1.75;
            ctx2d.setLineDash([4, 3]);
            ctx2d.beginPath();
            ctx2d.ellipse(centerX, ry, rxRing, rxRing * 0.22, 0, 0, Math.PI * 2);
            ctx2d.stroke();
            ctx2d.setLineDash([]);
            ctx2d.font = "700 9.5px system-ui, -apple-system, sans-serif";
            ctx2d.fillStyle = hex;
            ctx2d.fillText(lbl, centerX + rxRing + 6, ry + 3);
          }
          ctx2d.restore();
        }

        ctx2d.restore();
        overlayWasDirty = needsOverlay || !renderedViaWebGL;
      }

      if (needsMotionFrame) {
        rafId = requestAnimationFrame(renderFrame);
      }
    };

    kickRender();

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      if (deferredUploadTimer) clearTimeout(deferredUploadTimer);
      kickRenderRef.current = null;
      ro.disconnect();
      stageEl.removeEventListener("touchstart", onTouchStart);
      stageEl.removeEventListener("touchmove", onTouchMove);
      stageEl.removeEventListener("touchend", onTouchEnd);
      stageEl.removeEventListener("touchcancel", onTouchEnd);
      stageEl.removeEventListener("pointerdown", onPointerDown);
      stageEl.removeEventListener("pointermove", onPointerMove);
      stageEl.removeEventListener("pointerup", onPointerUp);
      stageEl.removeEventListener("pointercancel", onPointerUp);
      stageEl.removeEventListener("wheel", onWheel);
      if (gl) {
        if (glDummyTex) gl.deleteTexture(glDummyTex);
        if (glTexA) gl.deleteTexture(glTexA);
        if (glTexB) gl.deleteTexture(glTexB);
        if (glTexUpper) gl.deleteTexture(glTexUpper);
        if (glTexUpperB) gl.deleteTexture(glTexUpperB);
        if (glTexStudioFront) gl.deleteTexture(glTexStudioFront);
        if (glTexStudioSideR) gl.deleteTexture(glTexStudioSideR);
        if (glTexStudioBack) gl.deleteTexture(glTexStudioBack);
        if (glTexStudioSideL) gl.deleteTexture(glTexStudioSideL);
        if (glQuadBuf) gl.deleteBuffer(glQuadBuf);
        if (glProg) gl.deleteProgram(glProg);
      }
    };
  }, [
    bottomReservePx,
    compactHud,
    ignoreLeftFraction,
    inertiaSpin,
    mode,
    seamlessStage,
    showHud,
  ]);

  const snapAngle = (deg: number) => {
    setAutoSpin(false);
    velYawRef.current = 0;
    const desiredRad = (deg * Math.PI) / 180;
    targetYawRef.current =
      yawRef.current + shortestAngleDeltaRad(yawRef.current, desiredRad);
    kickRenderRef.current?.();
  };

  return (
    <div
      data-3d-engine="higgsfield-imagebitmap-turntable"
      data-3d-topology="higgsfield-360-turntable"
      data-frames-ready={framesReady ? "true" : "false"}
      data-ready-sig={framesReady ? readyOutfitSig : ""}
      data-realism-spec={MASTER_REALISM_SPEC_VERSION}
      data-3d-mode={mode}
      data-active-size={visualSizeMorph.activeSize}
      data-size-step={visualSizeMorph.sizeStep.toFixed(2)}
      data-worn-count={mode === "product" ? 1 : userSelectedProducts.length}
      className={`relative w-full h-full select-none overflow-hidden ${
        seamlessStage ? "bg-transparent" : "bg-white"
      } ${className}`}
    >
      <div
        ref={avatarStageRef}
        style={{ touchAction: "pan-y" }}
        className="relative w-full h-full cursor-grab active:cursor-grabbing"
      >
        <canvas
          ref={glCanvasRef}
          className="block w-full h-full"
        />
        {mode === "avatar" && !seamlessStage && !turntableSpec.isCustomMix && (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            ref={posterImgRef}
            src={turntableSpec.posterUrl}
            alt=""
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 w-full h-full object-contain bg-white transition-opacity duration-100"
          />
        )}
        <canvas
          ref={scrubCanvasRef}
          className="pointer-events-none absolute inset-0 w-full h-full"
        />
      </div>

      {showHud && isLoadingFrames && mode === "avatar" && (
        <div className="pointer-events-none absolute top-11 left-1/2 -translate-x-1/2 z-20 px-2.5 py-1 rounded-full bg-white/95 border border-black/[0.08] shadow-xs text-[10px] font-bold text-[#244B3B] inline-flex items-center gap-1">
          <Box className="w-3 h-3 animate-pulse" /> Loading 360° Studio Frames…
        </div>
      )}

      {showHud && mode === "avatar" && !compactHud && (
        <div className="pointer-events-none hidden sm:flex absolute top-2.5 left-2.5 z-10 flex-wrap items-center gap-1.5">
          <span className="px-2.5 py-1 rounded-full bg-white/92 backdrop-blur-md border border-black/[0.08] shadow-xs text-[10.5px] font-bold text-[#141518] inline-flex items-center gap-1">
            <Ruler className="w-3 h-3 text-[#244B3B]" />
            360° Studio Twin • {formatHeightFeetInches(safeDimensions.heightInches)} •{" "}
            {safeDimensions.bustInches}&quot; B • {safeDimensions.waistInches}&quot; W •{" "}
            {safeDimensions.hipsInches}&quot; H
          </span>
          <span
            ref={degBadgeRef}
            className="px-2 py-1 rounded-full bg-[#141518]/85 text-white text-[10px] font-bold"
          >
            {initialDeg}° 360°
          </span>
        </div>
      )}

      {showHud && (
        <div
          className={`absolute ${
            compactHud ? "top-1.5 left-1.5" : "top-2.5 right-2.5"
          } z-10 inline-flex items-center gap-0.5 p-0.5 rounded-full bg-white/92 backdrop-blur-md border border-black/[0.08] shadow-xs`}
        >
          <button
            type="button"
            onClick={() => setVisualMode("studio")}
            className={`px-2 py-1 rounded-full text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer transition ${
              activeVisualMode === "studio"
                ? "bg-[#141518] text-white"
                : "text-[#686D76] hover:text-[#141518]"
            }`}
          >
            <Sparkles className="w-2.5 h-2.5" /> 360° Studio
          </button>
          {mode === "avatar" && (
            <>
              <button
                type="button"
                onClick={() => setVisualMode("heatmap")}
                className={`px-2 py-1 rounded-full text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer transition ${
                  activeVisualMode === "heatmap"
                    ? "bg-[#141518] text-white"
                    : "text-[#686D76] hover:text-[#141518]"
                }`}
                title="Highlight exact garment fit zones"
              >
                <Flame className="w-2.5 h-2.5 text-[#F59E0B]" /> Fit Map
              </button>
              <button
                type="button"
                onClick={() => setVisualMode("xray")}
                className={`px-2 py-1 rounded-full text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer transition ${
                  activeVisualMode === "xray"
                    ? "bg-[#141518] text-white"
                    : "text-[#686D76] hover:text-[#141518]"
                }`}
                title="Show Bust / Waist / Hip measurement rings"
              >
                <Eye className="w-2.5 h-2.5 text-[#0EA5E9]" /> Rings
              </button>
            </>
          )}
          <button
            type="button"
            onClick={cycleLightingPreset}
            className="px-2 py-1 rounded-full text-[10px] font-bold inline-flex items-center gap-1 text-[#686D76] hover:text-[#141518] cursor-pointer transition"
            title={`Boutique Lighting: ${activeLightingPreset.label} (tap to cycle)`}
          >
            <Sun className="w-2.5 h-2.5 text-[#D97706]" />{" "}
            {activeLightingPreset.shortLabel}
          </button>
        </div>
      )}

      {showHud && tappedInfo && !compactHud && (
        <div className="absolute left-2.5 bottom-12 z-10 max-w-[295px] px-3 py-1.5 rounded-2xl bg-white/95 backdrop-blur-md border border-black/[0.09] shadow-md flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[10.5px] font-bold text-[#141518] truncate">
              {tappedInfo.product.title}
            </p>
            {tappedInfo.fit && (
              <p className="text-[10px] font-semibold text-[#244B3B] truncate">
                Size {tappedInfo.fit.recommendedSize} •{" "}
                {tappedInfo.fit.confidencePct}% Fit Match
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => setTappedInfo(null)}
            className="text-[10px] font-bold text-[#686D76] hover:text-[#141518] px-1 cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {showHud && activeVisualMode === "heatmap" && !compactHud && (
        <div className="pointer-events-none absolute right-2.5 bottom-12 z-10 px-2.5 py-1 rounded-full bg-white/92 backdrop-blur-md border border-black/[0.08] shadow-xs flex items-center gap-2 text-[9.5px] font-bold text-[#141518]">
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-[#10B981]" /> Exact Fit
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-[#F59E0B]" /> Snug
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-[#EF4444]" /> Tight
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-[#06B6D4]" /> Roomy
          </span>
        </div>
      )}

      {showHud && (
        <div className="absolute inset-x-1.5 bottom-1.5 z-10 flex items-center justify-center">
          <div className="inline-flex flex-nowrap items-center justify-center gap-0.5 sm:gap-1 px-1.5 sm:px-2 py-1 rounded-full bg-white/92 backdrop-blur-md border border-black/[0.08] shadow-sm max-w-full overflow-x-auto">
            {(
              [
                [0, "Front 0°", "0°"],
                [45, "3/4 45°", "45°"],
                [90, "Side 90°", "90°"],
                [180, "Back 180°", "180°"],
              ] as const
            ).map(([deg, fullLabel, shortLabel]) => (
              <button
                key={deg}
                type="button"
                onClick={() => snapAngle(deg)}
                className="px-2 py-1 rounded-full text-[10px] font-bold text-[#141518] hover:bg-[#EAECEF] cursor-pointer transition min-h-[24px] whitespace-nowrap shrink-0"
              >
                <span className="sm:hidden">{shortLabel}</span>
                <span className="hidden sm:inline">{fullLabel}</span>
              </button>
            ))}

            <button
              type="button"
              onClick={() => setAutoSpin((s) => !s)}
              className={`px-2 sm:px-2.5 py-1 rounded-full text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer transition min-h-[24px] whitespace-nowrap shrink-0 ${
                autoSpin
                  ? "bg-[#244B3B] text-white"
                  : "bg-[#F1F3F6] text-[#141518] hover:bg-[#E2E6EC]"
              }`}
            >
              {autoSpin ? (
                <>
                  <Pause className="w-2.5 h-2.5" /> Spin
                </>
              ) : (
                <>
                  <Play className="w-2.5 h-2.5" /> 360° Spin
                </>
              )}
            </button>

            {!compactHud && mode === "avatar" && (
              <button
                type="button"
                onClick={() => setShowRings((r) => !r)}
                className={`px-2 py-1 rounded-full text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer transition min-h-[24px] whitespace-nowrap shrink-0 ${
                  effectiveShowRings
                    ? "bg-[#E7F3EE] text-[#1D4232]"
                    : "text-[#686D76] hover:bg-[#EAECEF]"
                }`}
                title="Show Bust / Waist / Hip body-scan rings"
              >
                <Ruler className="w-2.5 h-2.5" /> Tape
              </button>
            )}

            {!compactHud && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    targetZoomRef.current = Math.min(
                      1.52,
                      targetZoomRef.current + 0.12
                    );
                    kickRenderRef.current?.();
                  }}
                  aria-label="Zoom in"
                  className="hidden sm:inline-flex p-1 rounded-full hover:bg-[#EAECEF] text-[#141518] cursor-pointer min-w-[24px] min-h-[24px] items-center justify-center"
                >
                  <ZoomIn className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    targetZoomRef.current = Math.max(
                      0.82,
                      targetZoomRef.current - 0.12
                    );
                    kickRenderRef.current?.();
                  }}
                  aria-label="Zoom out"
                  className="hidden sm:inline-flex p-1 rounded-full hover:bg-[#EAECEF] text-[#141518] cursor-pointer min-w-[24px] min-h-[24px] items-center justify-center"
                >
                  <ZoomOut className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    targetYawRef.current = 0;
                    targetZoomRef.current = 1.0;
                    kickRenderRef.current?.();
                  }}
                  aria-label="Reset view"
                  className="hidden sm:inline-flex p-1 rounded-full hover:bg-[#EAECEF] text-[#686D76] hover:text-[#141518] cursor-pointer min-w-[24px] min-h-[24px] items-center justify-center"
                >
                  <RotateCcw className="w-3 h-3" />
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
