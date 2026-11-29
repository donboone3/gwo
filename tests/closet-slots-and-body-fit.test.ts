import { describe, expect, it } from "vitest";
import { buildTopLineAliExpressDropshipCatalog } from "@/lib/dropship/aliexpress-dropship";
import { resolveTurntableSpecForOutfit } from "@/lib/three/higgsfield-turntable-engine";
import {
  BODY_SCAN_PRESETS,
  BodyScanDimensions,
} from "@/lib/three/body-scan-analyzer";
import {
  computeBodyScanAnatomicalProfile,
  computeBodyScanAnchoredPlacement,
  computeRealLifeOutfitDrapeUniforms,
} from "@/lib/three/body-scan-fit-physics";

describe("Closet Strict Per-Slot Isolation & Multi-Body-Type Scan Fit Physics", () => {
  const catalog = buildTopLineAliExpressDropshipCatalog();
  const byId = new Map(catalog.map((p) => [p.id, p]));

  it("isolates a single worn jacket in Closet onto the neutral base avatar with ZERO shirt, skirt, boots, or bag", () => {
    const blazer = byId.get("prod-ae-ivory-tweed-blazer")!;
    expect(blazer).toBeDefined();

    // In Closet strictSlotIsolation mode, equipping ONLY Ivory Tweed Blazer must use `lookIdx: "base"`
    // as the lower body and `open_outer_no_shirt` for the upper jacket overlay (never Look 1 head-to-toe!)
    const spec = resolveTurntableSpecForOutfit([blazer], [blazer], {
      strictSlotIsolation: true,
    });

    expect(spec.lookIdx).toBe("base");
    expect(spec.hasBagEquipped).toBe(false);
    expect(spec.isCustomMix).toBe(true);
    expect(spec.upperOverlay).toBeDefined();
    expect(spec.upperOverlay?.lookIdx).toBe(1);
    expect(spec.upperOverlay?.blendMode).toBe("open_outer_no_shirt");
  });

  it("isolates bottoms-only and shoes-only selections onto neutral base upper body in Closet", () => {
    const trousers = byId.get("prod-ae-champagne-trousers")!;
    const boots = byId.get("prod-ae-meotina-leather-boots")!;

    const botOnlySpec = resolveTurntableSpecForOutfit([trousers], [trousers], {
      strictSlotIsolation: true,
    });
    expect(botOnlySpec.lookIdx).toBe(0);
    expect(botOnlySpec.upperOverlay?.lookIdx).toBe("base");
    expect(botOnlySpec.hasBagEquipped).toBe(false);

    const shoesOnlySpec = resolveTurntableSpecForOutfit([boots], [boots], {
      strictSlotIsolation: true,
    });
    expect(shoesOnlySpec.lookIdx).toBe(1);
    expect(shoesOnlySpec.upperOverlay?.lookIdx).toBe("base");
    expect(shoesOnlySpec.upperOverlay?.spliceYVirtual).toBeCloseTo(0.545, 2);
  });

  it("positions clothing anchors and real-life hem landing accurately across Petite, Pear, Tall, and Full-Sculpt body scans", () => {
    const petitePreset = BODY_SCAN_PRESETS.find((p) => p.id === "petite-sculpt")!;
    const tallPreset = BODY_SCAN_PRESETS.find((p) => p.id === "tall-editorial")!;
    const pearPreset = BODY_SCAN_PRESETS.find((p) => p.id === "pear-curve")!;
    const fullPreset = BODY_SCAN_PRESETS.find((p) => p.id === "full-curve")!;

    const toDims = (p: (typeof BODY_SCAN_PRESETS)[number]): BodyScanDimensions => ({
      ...p.dims,
      skinToneHex: "#D8A986",
      hairStyle: "waves-espresso",
    });

    const petiteDims = toDims(petitePreset);
    const tallDims = toDims(tallPreset);
    const pearDims = toDims(pearPreset);
    const fullDims = toDims(fullPreset);

    const pearProfile = computeBodyScanAnatomicalProfile(pearDims);
    const fullProfile = computeBodyScanAnatomicalProfile(fullDims);

    // Pear silhouette has narrower waist scale than hip scale; Full Sculpt scales bust/waist/hips wider than Petite
    expect(pearProfile.hipScale).toBeGreaterThan(pearProfile.waistScale);
    expect(fullProfile.bustScale).toBeGreaterThan(1.05);
    expect(fullProfile.waistScale).toBeGreaterThan(1.08);
    expect(fullProfile.hipScale).toBeGreaterThan(1.06);

    const trousers = byId.get("prod-ae-champagne-trousers")!;
    const petitePlacement = computeBodyScanAnchoredPlacement(trousers, petiteDims);
    const tallPlacement = computeBodyScanAnchoredPlacement(trousers, tallDims);

    // Same real-life trouser inseam (~30.6") breaks further past the ankle on 5'2" (28" leg) than on 5'9" (32.5" leg)!
    expect(petitePlacement.hemDeltaInchesVsModel).toBeGreaterThan(0);
    expect(tallPlacement.hemDeltaInchesVsModel).toBeLessThan(0);
    expect(petitePlacement.hemEdgeY).toBeGreaterThan(tallPlacement.hemEdgeY);

    const petiteDrape = computeRealLifeOutfitDrapeUniforms(
      [{ product: trousers }],
      petiteDims
    );
    const tallDrape = computeRealLifeOutfitDrapeUniforms(
      [{ product: trousers }],
      tallDims
    );
    expect(petiteDrape.realHemShiftLocal).toBeGreaterThan(tallDrape.realHemShiftLocal);
  });
});
