import { Product } from "@/lib/types";
import { analyzeExactAvatarFit } from "@/lib/catalog/fit-intelligence";
import {
  AnatomicalSlotAnchors,
  classifyWearableSlotAndAnchors,
} from "./avatar-ready-pipeline";
import { BodyScanDimensions } from "./body-scan-analyzer";
import { Worn3DPieceSpec } from "./parametric-3d-engine";

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/**
 * Baseline studio reference body (5'4" / 64", 15.2" shoulder, 34" bust, 27" waist, 36.5" hips, 29.2" inseam).
 * Every customer's 8-point body scan is mapped relative to these physical anthropometrics so
 * garment anchors, waistlines, shoulder seams, bust/hip ease, and real-life hem breaks scale
 * accurately for Petite, Curvy Hourglass, Pear, Athletic, Tall Editorial, and Full-Sculpt bodies.
 */
export const STUDIO_BASELINE_BODY = {
  heightInches: 64.0,
  shoulderInches: 15.2,
  bustInches: 34.0,
  underbustInches: 28.5,
  waistInches: 27.0,
  hipsInches: 36.5,
  inseamInches: 29.2,
  legToHeightRatio: 29.2 / 64.0, // 0.45625
} as const;

export interface BodyScanAnatomicalProfile {
  /** Overall vertical stature multiplier relative to 64" reference */
  heightScale: number;
  /** Zone-specific horizontal body contour multipliers (1.0 = baseline) */
  shoulderScale: number;
  bustScale: number;
  waistScale: number;
  hipScale: number;
  /** Vertical waistline shift in stage vLocal.y (- = higher waist / longer legs, + = longer torso) */
  waistShiftLocalY: number;
  /** Normalized anatomical landmarks in stage vLocal.y (0 = head top ROI, 1 = sole bottom ROI) */
  landmarksLocalY: {
    shoulder: number;
    bust: number;
    underbust: number;
    waist: number;
    highHip: number;
    fullHip: number;
    knee: number;
    ankle: number;
  };
  /** Normalized anatomical landmarks in 900x1355 modular canvas space (0..1) */
  landmarksModularY: {
    shoulder: number;
    bust: number;
    waist: number;
    fullHip: number;
    knee: number;
    ankle: number;
  };
}

/**
 * Computes multi-zone anatomical contour scales and vertical landmark coordinates
 * from any customer's 8-point BodyScanDimensions.
 */
export function computeBodyScanAnatomicalProfile(
  dims: BodyScanDimensions
): BodyScanAnatomicalProfile {
  const heightIn = clamp(dims.heightInches || 64, 56, 75);
  const shoulderIn = clamp(dims.shoulderInches || 15.2, 13.5, 19.5);
  const bustIn = clamp(dims.bustInches || 34, 28, 50);
  const waistIn = clamp(dims.waistInches || 27, 21, 44);
  const hipsIn = clamp(dims.hipsInches || 36.5, 30, 54);
  const inseamIn = clamp(dims.inseamInches || heightIn * 0.455, 24.5, 35.5);

  const heightScale = clamp(1 + (heightIn / STUDIO_BASELINE_BODY.heightInches - 1) * 0.58, 0.91, 1.09);

  // Convert circumference ratios into front-projection silhouette width multipliers
  // (Circumference scales linearly with ellipse semi-axes; damped slightly so skin/arms remain 100% photographic)
  const shoulderScale = clamp(
    1 + (shoulderIn / STUDIO_BASELINE_BODY.shoulderInches - 1) * 0.62,
    0.89,
    1.16
  );
  const bustScale = clamp(
    1 + (bustIn / STUDIO_BASELINE_BODY.bustInches - 1) * 0.52,
    0.88,
    1.21
  );
  const waistScale = clamp(
    1 + (waistIn / STUDIO_BASELINE_BODY.waistInches - 1) * 0.55,
    0.85,
    1.25
  );
  const hipScale = clamp(
    1 + (hipsIn / STUDIO_BASELINE_BODY.hipsInches - 1) * 0.56,
    0.88,
    1.24
  );

  const legRatio = clamp(inseamIn / heightIn, 0.41, 0.51);
  // Longer legs relative to height -> higher natural waistline (negative Y shift)
  const waistShiftLocalY = clamp(
    (STUDIO_BASELINE_BODY.legToHeightRatio - legRatio) * 0.48,
    -0.026,
    0.026
  );

  const landmarksLocalY = {
    shoulder: 0.188,
    bust: clamp(0.278 + waistShiftLocalY * 0.35, 0.255, 0.305),
    underbust: clamp(0.322 + waistShiftLocalY * 0.55, 0.295, 0.352),
    waist: clamp(0.388 + waistShiftLocalY, 0.355, 0.422),
    highHip: clamp(0.448 + waistShiftLocalY * 0.85, 0.415, 0.482),
    fullHip: clamp(0.506 + waistShiftLocalY * 0.7, 0.475, 0.538),
    knee: clamp(0.708 + waistShiftLocalY * 0.35, 0.685, 0.732),
    ankle: 0.892,
  };

  // Map vLocal.y -> 900x1355 modular canvas normalized Y (uvSt.y = 0.0004 + sLoc.y * 1.0033)
  const toModY = (ly: number) => clamp(0.0004 + ly * 1.0033, 0.02, 0.98);

  return {
    heightScale,
    shoulderScale,
    bustScale,
    waistScale,
    hipScale,
    waistShiftLocalY,
    landmarksLocalY,
    landmarksModularY: {
      shoulder: toModY(landmarksLocalY.shoulder),
      bust: toModY(landmarksLocalY.bust),
      waist: toModY(landmarksLocalY.waist),
      fullHip: toModY(landmarksLocalY.fullHip),
      knee: toModY(landmarksLocalY.knee),
      ankle: toModY(landmarksLocalY.ankle),
    },
  };
}

export interface BodyScanGarmentPlacement extends AnatomicalSlotAnchors {
  /** Exact top edge normalized Y in 900x1355 canvas */
  topEdgeY: number;
  /** Exact bottom hem normalized Y in 900x1355 canvas */
  hemEdgeY: number;
  /** Physical width ease multiplier derived from garment size spec vs body scan */
  fitWidthMultiplier: number;
  /** Real-life hem shift in inches vs store model */
  hemDeltaInchesVsModel: number;
}

/**
 * Positions any garment onto the customer's exact scanned anatomical landmarks
 * (shoulder seam, bust apex, natural waist, hip curve, and real-life inch hem break)
 * so tops, trousers, skirts, dresses, coats, and belts land where real clothing lands on her body.
 */
export function computeBodyScanAnchoredPlacement(
  product: Product,
  dimensions?: BodyScanDimensions,
  selectedSize?: string
): BodyScanGarmentPlacement {
  const base = classifyWearableSlotAndAnchors(product);
  if (!dimensions) {
    return {
      ...base,
      topEdgeY: base.normY - base.normH * 0.5,
      hemEdgeY: base.normY + base.normH * 0.5,
      fitWidthMultiplier: 1.0,
      hemDeltaInchesVsModel: 0,
    };
  }

  const profile = computeBodyScanAnatomicalProfile(dimensions);
  const fit = analyzeExactAvatarFit(
    {
      heightInches: dimensions.heightInches,
      bustInches: dimensions.bustInches,
      waistInches: dimensions.waistInches,
      hipsInches: dimensions.hipsInches,
      shoeSize: dimensions.shoeSize,
    },
    product,
    selectedSize
  );

  const activeSize = fit.inspectedSize || fit.recommendedSize;
  const spec = product.sizeChartInches?.[activeSize];
  const fm = product.fitMetadata;
  const modY = profile.landmarksModularY;
  // Total standing height in modular 900x1355 normalized units (~0.952 from crown 0.025 to sole 0.977)
  const normUnitsPerInch = 0.925 / clamp(dimensions.heightInches, 56, 75);

  const bustEaseIn =
    fit.zones.find((z) => z.zone === "Bust")?.easeInches ?? 1.0;
  const waistEaseIn =
    fit.zones.find((z) => z.zone === "Waist")?.easeInches ?? 1.0;
  const hipEaseIn =
    fit.zones.find((z) => z.zone === "Hips")?.easeInches ?? 1.5;

  let topEdgeY = base.normY - base.normH * 0.5;
  let hemEdgeY = base.normY + base.normH * 0.5;
  let normW = base.normW;
  let fitWidthMultiplier = 1.0;
  let hemDeltaInchesVsModel = 0;

  if (base.slot === "top") {
    const isStraplessOrCami = /corset|bandeau|bustier|tube|off-shoulder/i.test(
      `${product.title} ${product.silhouette}`
    );
    topEdgeY = isStraplessOrCami ? modY.bust - 0.048 : modY.shoulder - 0.012;
    const realLenIn =
      spec?.lengthIn ??
      fm?.garmentLengthBySizeInches?.[activeSize] ??
      fit.acuteScanMetrics?.garmentLengthInches ??
      (base.layering === "tucked_top" ? 17.5 : 19.5);
    hemEdgeY = clamp(
      modY.shoulder + realLenIn * normUnitsPerInch,
      modY.waist - 0.03,
      modY.fullHip + 0.08
    );
    const bodyRefScale = (profile.bustScale * 0.55 + profile.waistScale * 0.45);
    const easeMul = clamp(1 + ((bustEaseIn + waistEaseIn) * 0.5 - 1.0) * 0.018, 0.92, 1.16);
    fitWidthMultiplier = bodyRefScale * easeMul;
    normW = base.normW * fitWidthMultiplier;
  } else if (base.slot === "outerwear") {
    topEdgeY = modY.shoulder - 0.018;
    const isLongCoat = /coat|trench|maxi/i.test(`${product.title} ${product.silhouette}`) && !/cropped/i.test(product.title);
    const realLenIn =
      spec?.lengthIn ??
      fm?.garmentLengthBySizeInches?.[activeSize] ??
      fit.acuteScanMetrics?.garmentLengthInches ??
      (isLongCoat ? 44.0 : 18.5);
    hemEdgeY = clamp(
      modY.shoulder + realLenIn * normUnitsPerInch,
      modY.waist + 0.01,
      modY.ankle - 0.02
    );
    const bodyRefScale = (profile.shoulderScale * 0.5 + profile.bustScale * 0.3 + profile.waistScale * 0.2);
    const easeMul = clamp(1 + (bustEaseIn - 2.5) * 0.016, 0.94, 1.18);
    fitWidthMultiplier = bodyRefScale * easeMul;
    normW = base.normW * fitWidthMultiplier;
    const modelH = fm?.modelStats?.heightInches || 66;
    hemDeltaInchesVsModel = Number(((modelH - dimensions.heightInches) * 0.42).toFixed(1));
  } else if (base.slot === "dress") {
    const isStrapless = /corset|strapless|bandeau|off-shoulder/i.test(
      `${product.title} ${product.silhouette}`
    );
    topEdgeY = isStrapless ? modY.bust - 0.045 : modY.shoulder - 0.01;
    const defaultDressLen = base.layering === "midi_dress" ? 45.5 : 31.5;
    const realLenIn =
      spec?.lengthIn ??
      fm?.garmentLengthBySizeInches?.[activeSize] ??
      fit.acuteScanMetrics?.garmentLengthInches ??
      defaultDressLen;
    hemEdgeY = clamp(
      modY.shoulder + realLenIn * normUnitsPerInch,
      modY.fullHip + 0.06,
      modY.ankle + 0.04
    );
    const bodyRefScale =
      profile.bustScale * 0.35 + profile.waistScale * 0.3 + profile.hipScale * 0.35;
    const easeMul = clamp(
      1 + ((bustEaseIn + waistEaseIn + hipEaseIn) / 3 - 1.2) * 0.018,
      0.92,
      1.18
    );
    fitWidthMultiplier = bodyRefScale * easeMul;
    normW = base.normW * fitWidthMultiplier;
    const modelH = fm?.modelStats?.heightInches || 66;
    hemDeltaInchesVsModel = Number(((modelH - dimensions.heightInches) * 0.48).toFixed(1));
  } else if (base.slot === "bottom") {
    const riseIn = spec?.riseIn ?? fm?.riseInches ?? fit.acuteScanMetrics?.garmentRiseInches ?? 11.2;
    const riseOffsetNorm = clamp((riseIn - 11.0) * normUnitsPerInch * 0.45, -0.025, 0.02);
    topEdgeY = modY.waist - 0.018 - riseOffsetNorm;

    if (base.layering === "full_length_bottom") {
      const gInseam =
        spec?.inseamIn ??
        fm?.inseamInches ??
        fit.acuteScanMetrics?.garmentInseamInches ??
        30.5;
      const cInseam = clamp(dimensions.inseamInches, 24.5, 35.5);
      const breakInches = gInseam - cInseam;
      hemDeltaInchesVsModel = Number(breakInches.toFixed(1));
      // If trouser inseam exceeds customer leg inseam -> stacks over shoe; if shorter -> ankle crop!
      hemEdgeY = clamp(
        modY.ankle + breakInches * normUnitsPerInch * 0.72,
        modY.knee + 0.08,
        0.968
      );
    } else {
      const defaultSkirtLen = base.layering === "midi_bottom" ? 31.0 : 14.5;
      const skirtLenIn =
        spec?.lengthIn ??
        fm?.garmentLengthBySizeInches?.[activeSize] ??
        fit.acuteScanMetrics?.garmentLengthInches ??
        spec?.inseamIn ??
        defaultSkirtLen;
      hemEdgeY = clamp(
        topEdgeY + skirtLenIn * normUnitsPerInch,
        modY.fullHip + 0.03,
        modY.ankle + 0.02
      );
    }
    const bodyRefScale = profile.waistScale * 0.4 + profile.hipScale * 0.6;
    const easeMul = clamp(1 + ((waistEaseIn + hipEaseIn) * 0.5 - 1.5) * 0.017, 0.92, 1.18);
    fitWidthMultiplier = bodyRefScale * easeMul;
    normW = base.normW * fitWidthMultiplier;
  } else if (base.slot === "belt") {
    const beltH = base.normH;
    topEdgeY = modY.waist - beltH * 0.5;
    hemEdgeY = modY.waist + beltH * 0.5;
    fitWidthMultiplier = profile.waistScale;
    normW = base.normW * profile.waistScale;
  } else if (base.slot === "bag") {
    const isShoulder = base.layering === "shoulder_bag";
    const anchorCenterY = isShoulder
      ? modY.bust + 0.055
      : modY.fullHip + 0.135;
    topEdgeY = anchorCenterY - base.normH * 0.5;
    hemEdgeY = anchorCenterY + base.normH * 0.5;
    const sideSign = base.normX >= 0.5 ? 1 : -1;
    const xShift = (profile.hipScale - 1) * 0.045 * sideSign;
    return {
      ...base,
      normX: clamp(base.normX + xShift, 0.2, 0.8),
      normY: (topEdgeY + hemEdgeY) * 0.5,
      topEdgeY,
      hemEdgeY,
      fitWidthMultiplier: 1.0,
      hemDeltaInchesVsModel: 0,
    };
  } else if (base.slot === "shoes") {
    return {
      ...base,
      topEdgeY: base.normY - base.normH * 0.5,
      hemEdgeY: base.normY + base.normH * 0.5,
      fitWidthMultiplier: 1.0,
      hemDeltaInchesVsModel: 0,
    };
  }

  const normH = Math.max(0.03, hemEdgeY - topEdgeY);
  const normY = (topEdgeY + hemEdgeY) * 0.5;

  return {
    ...base,
    normY,
    normW,
    normH,
    topEdgeY,
    hemEdgeY,
    fitWidthMultiplier,
    hemDeltaInchesVsModel,
  };
}

export interface RealLifeOutfitDrapeUniforms {
  /** Extra garment ease delta over body contour at bust, waist, hips (0 = body-skimming baseline) */
  bustEaseDelta: number;
  waistEaseDelta: number;
  hipEaseDelta: number;
  /** Physical vertical hem shift in vLocal.y based on real garment inches vs customer height/inseam */
  realHemShiftLocal: number;
  /** Normalized [y0, y1] zone where real-life hem shift applies */
  hemZoneStartLocal: number;
  hemZoneEndLocal: number;
}

/**
 * Computes real-life garment ease & hem-break GPU uniforms from the exact worn garments'
 * size charts (bust/waist/hip inches, garment length, trouser inseam, fabric stretch)
 * vs the customer's scanned 8-point body dimensions.
 */
export function computeRealLifeOutfitDrapeUniforms(
  wornPieces: Worn3DPieceSpec[],
  dimensions: BodyScanDimensions,
  fallbackSize?: string
): RealLifeOutfitDrapeUniforms {
  if (wornPieces.length === 0) {
    return {
      bustEaseDelta: 0,
      waistEaseDelta: 0,
      hipEaseDelta: 0,
      realHemShiftLocal: 0,
      hemZoneStartLocal: 0.35,
      hemZoneEndLocal: 0.88,
    };
  }

  let bustEaseSum = 0;
  let bustWeight = 0;
  let waistEaseSum = 0;
  let waistWeight = 0;
  let hipEaseSum = 0;
  let hipWeight = 0;

  let hemShiftLocal = 0;
  let hemStart = 0.36;
  let hemEnd = 0.88;

  for (const w of wornPieces) {
    const slot = classifyWearableSlotAndAnchors(w.product).slot;
    if (slot === "shoes" || slot === "bag" || slot === "belt") continue;

    const sz = w.selectedSize || fallbackSize;
    const fit = analyzeExactAvatarFit(
      {
        heightInches: dimensions.heightInches,
        bustInches: dimensions.bustInches,
        waistInches: dimensions.waistInches,
        hipsInches: dimensions.hipsInches,
        shoeSize: dimensions.shoeSize,
      },
      w.product,
      sz
    );

    const bZ = fit.zones.find((z) => z.zone === "Bust");
    const wZ = fit.zones.find((z) => z.zone === "Waist");
    const hZ = fit.zones.find((z) => z.zone === "Hips");

    // Baseline tailored ease on studio twin is ~1.0" bust, ~0.8" waist, ~1.8" hips
    if (bZ && (slot === "top" || slot === "dress" || slot === "outerwear")) {
      const wgt = slot === "outerwear" ? 1.2 : 1.0;
      bustEaseSum += clamp((bZ.easeInches - 1.2) * 0.016, -0.055, 0.095) * wgt;
      bustWeight += wgt;
    }
    if (wZ) {
      waistEaseSum += clamp((wZ.easeInches - 0.8) * 0.017, -0.055, 0.095);
      waistWeight += 1;
    }
    if (hZ && (slot === "bottom" || slot === "dress" || slot === "outerwear")) {
      hipEaseSum += clamp((hZ.easeInches - 1.8) * 0.016, -0.055, 0.095);
      hipWeight += 1;
    }

    // Real-life hem landing shift vs 64" / 29.2" studio twin baseline:
    // - Shorter customer (e.g. 5'1" / 27.5" inseam) wearing 30.6" trousers or midi dress -> garment lands lower (+shift)
    // - Taller customer (e.g. 5'9" / 32.5" inseam) wearing the same garment -> garment lands higher on ankle/calf (-shift)
    if (slot === "bottom") {
      const activeSz = fit.inspectedSize || fit.recommendedSize;
      const spec = w.product.sizeChartInches?.[activeSz];
      const gInseam =
        spec?.inseamIn ??
        w.product.fitMetadata?.inseamInches ??
        fit.acuteScanMetrics?.garmentInseamInches;
      if (gInseam && gInseam >= 22) {
        const refBreak = gInseam - STUDIO_BASELINE_BODY.inseamInches;
        const custBreak = gInseam - dimensions.inseamInches;
        hemShiftLocal = clamp((custBreak - refBreak) * 0.0085, -0.038, 0.038);
        hemStart = 0.44;
        hemEnd = 0.895;
      } else {
        const heightDelta = STUDIO_BASELINE_BODY.heightInches - dimensions.heightInches;
        hemShiftLocal = clamp(heightDelta * 0.0042, -0.028, 0.028);
        hemStart = 0.38;
        hemEnd = 0.78;
      }
    } else if (slot === "dress") {
      const heightDelta = STUDIO_BASELINE_BODY.heightInches - dimensions.heightInches;
      hemShiftLocal = clamp(heightDelta * 0.0052, -0.035, 0.035);
      hemStart = 0.32;
      hemEnd = 0.86;
    } else if (slot === "outerwear" && hemShiftLocal === 0) {
      const heightDelta = STUDIO_BASELINE_BODY.heightInches - dimensions.heightInches;
      hemShiftLocal = clamp(heightDelta * 0.0036, -0.024, 0.024);
      hemStart = 0.24;
      hemEnd = 0.76;
    }
  }

  return {
    bustEaseDelta: bustWeight > 0 ? bustEaseSum / bustWeight : 0,
    waistEaseDelta: waistWeight > 0 ? waistEaseSum / waistWeight : 0,
    hipEaseDelta: hipWeight > 0 ? hipEaseSum / hipWeight : 0,
    realHemShiftLocal: hemShiftLocal,
    hemZoneStartLocal: hemStart,
    hemZoneEndLocal: hemEnd,
  };
}
