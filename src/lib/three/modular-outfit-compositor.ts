import { Product } from "@/lib/types";
import {
  classifyWearableSlotAndAnchors,
  isolateProductBackgroundClient,
} from "./avatar-ready-pipeline";
import { BodyScanDimensions } from "./body-scan-analyzer";
import { computeBodyScanAnchoredPlacement } from "./body-scan-fit-physics";

const BASE = process.env.NEXT_PUBLIC_BASE_PATH || "";
export const LAYER_VER = "mod49";

const ISOLATED_CUSTOM_URL_MEMO = new Map<string, string>();

/**
 * Resolves the exact Front or Back image URL for an imported/custom product,
 * inspecting `fitMetadata.galleryImages` so 180° Back renders the garment's real Back photo!
 */
export function resolveExactProductAngleUrl(
  product: Product,
  angle: AvatarViewAngle
): string {
  const gallery = product.fitMetadata?.galleryImages || [];
  if (angle === "back") {
    const exactBack =
      gallery.find((g) => /product back|flat.*back/i.test(g.label)) ||
      gallery.find(
        (g) =>
          /\b(back|rear|reverse)\b|(?:^|[-_/])(bk|back|rear|reverse)(?:[-_.\d]|$)/i.test(
            `${g.label} ${g.url}`
          ) && !/lace-up \/ back/i.test(g.label)
      );
    if (exactBack?.url) return exactBack.url;
  } else if (angle === "side") {
    const exactSide = gallery.find((g) =>
      /\b(side|profile)\b|(?:^|[-_/])(sd|side|profile)(?:[-_.\d]|$)/i.test(
        `${g.label} ${g.url}`
      )
    );
    if (exactSide?.url) return exactSide.url;
  } else {
    const exactFront =
      gallery.find((g) => /flat-lay cut/i.test(g.label)) ||
      gallery.find((g) => /front/i.test(g.label));
    if (exactFront?.url) return exactFront.url;
  }
  return product.imageUrl || gallery[0]?.url || "";
}

export type AvatarViewAngle = "front" | "side" | "back";

export const MOD_TOP_SLUG: Record<
  string,
  { slug: string; overWaist: boolean }
> = {
  "prod-ae-espresso-corset": { slug: "top_espresso_corset", overWaist: true },
  "prod-ae-acetate-beaded-tank": { slug: "top_beaded_tank", overWaist: false },
  "prod-ae-blush-ruched-offshoulder": { slug: "top_blush_ruched", overWaist: true },
  "prod-ae-noir-halter-vest": { slug: "top_noir_vest", overWaist: true },
  "prod-ae-butter-silk-cami": { slug: "top_butter_cami", overWaist: false },
  "prod-ae-ivory-pearl-corset": { slug: "top_ivory_corset", overWaist: true },
  "prod-ae-noir-satin-corset": { slug: "top_noir_corset", overWaist: true },
  "prod-ae-emerald-silk-cami": { slug: "top_emerald_cami", overWaist: false },
  "prod-ae-camel-tailored-vest": { slug: "top_camel_vest", overWaist: true },
};

export const MOD_BOT_SLUG: Record<
  string,
  { slug: string; coversShins: boolean }
> = {
  "prod-ae-champagne-trousers": { slug: "bot_champagne_trousers", coversShins: true },
  "prod-ae-noir-pleated-mini": { slug: "bot_noir_mini", coversShins: false },
  "prod-ae-vintage-wide-denim": { slug: "bot_vintage_denim", coversShins: true },
  "prod-ae-sage-flare-leggings": { slug: "bot_sage_leggings", coversShins: true },
  "prod-ae-ivory-satin-bias-midi": { slug: "bot_ivory_satin_midi", coversShins: false },
  "prod-ae-espresso-tailored-shorts": { slug: "bot_espresso_shorts", coversShins: false },
  "prod-ae-charcoal-pinstripe-trousers": { slug: "bot_charcoal_pinstripe", coversShins: true },
  "prod-ae-obsidian-wide-trousers": { slug: "bot_obsidian_trousers", coversShins: true },
  "prod-ae-olive-pleated-trousers": { slug: "bot_olive_trousers", coversShins: true },
  "prod-ae-burgundy-pleated-mini": { slug: "bot_burgundy_mini", coversShins: false },
  "prod-ae-chocolate-satin-midi": { slug: "bot_chocolate_satin_midi", coversShins: false },
};

export const MOD_DRESS_SLUG: Record<
  string,
  { slug: string; sideOutfitIdx: number }
> = {
  "prod-ae-emerald-satin-midi": { slug: "dress_emerald_midi", sideOutfitIdx: 2 },
  "prod-ae-champagne-blazer-dress": { slug: "dress_champagne_blazer", sideOutfitIdx: 3 },
  "prod-ae-crimson-corset-mini": { slug: "dress_crimson_mini", sideOutfitIdx: 6 },
  "prod-ae-cobalt-draped-mini": { slug: "dress_cobalt_mini", sideOutfitIdx: 12 },
  "prod-ae-butter-lace-slip-midi": { slug: "dress_butter_lace", sideOutfitIdx: 14 },
  "prod-ae-sapphire-satin-midi": { slug: "dress_sapphire_midi", sideOutfitIdx: 2 },
  "prod-ae-onyx-satin-midi": { slug: "dress_onyx_midi", sideOutfitIdx: 2 },
  "prod-ae-rosewood-corset-mini": { slug: "dress_rosewood_mini", sideOutfitIdx: 6 },
  "prod-ae-noir-tuxedo-blazer-dress": { slug: "dress_noir_blazer", sideOutfitIdx: 3 },
};

export const MOD_OUTER_SLUG: Record<
  string,
  { slug: string; sideOutfitIdx: number; isClosed: boolean }
> = {
  "prod-ae-ivory-tweed-blazer": { slug: "outer_ivory_blazer", sideOutfitIdx: 1, isClosed: false },
  "prod-ae-noir-tailored-blazer": { slug: "outer_noir_blazer", sideOutfitIdx: 7, isClosed: false },
  "prod-ae-camel-silk-wool-coat": { slug: "outer_camel_coat", sideOutfitIdx: 4, isClosed: false },
  "prod-ae-linen-cinch-cardigan": { slug: "outer_linen_cardigan", sideOutfitIdx: 5, isClosed: true },
  "prod-ae-sage-zip-jacket": { slug: "outer_sage_jacket", sideOutfitIdx: 8, isClosed: true },
  "prod-ae-burgundy-leather-trench": { slug: "outer_burgundy_trench", sideOutfitIdx: 13, isClosed: false },
  "prod-ae-cream-cropped-fur-jacket": { slug: "outer_cream_bolero", sideOutfitIdx: 14, isClosed: false },
  "prod-ae-emerald-tweed-blazer": { slug: "outer_emerald_blazer", sideOutfitIdx: 1, isClosed: false },
  "prod-ae-espresso-tailored-blazer": { slug: "outer_espresso_blazer", sideOutfitIdx: 7, isClosed: false },
  "prod-ae-charcoal-wool-coat": { slug: "outer_charcoal_coat", sideOutfitIdx: 4, isClosed: false },
};

export const MOD_SHOE_SLUG: Record<string, string> = {
  "prod-ae-noir-slingbacks": "shoe_noir_slingbacks",
  "prod-ae-gold-strappy-heels": "shoe_gold_heels",
  "prod-ae-meotina-leather-boots": "shoe_meotina_boots",
  "prod-ae-cloud-platform-sneakers": "shoe_white_sneakers",
  "prod-ae-burgundy-patent-heels": "shoe_burgundy_heels",
  "prod-ae-silver-crystal-heels": "shoe_silver_heels",
  "prod-ae-ivory-patent-slingbacks": "shoe_ivory_slingbacks",
};

export const MOD_BAG_SLUG: Record<string, string> = {
  "prod-ae-burgundy-crescent-bag": "bag_merlot_crescent",
  "prod-ae-camel-turnlock-tote": "bag_camel_tote",
  "prod-ae-noir-quilted-bag": "bag_noir_quilted",
  "prod-ae-ivory-mini-bag": "bag_ivory_mini",
  "prod-ae-silver-metallic-shoulder-bag": "bag_silver_metallic",
  "prod-ae-espresso-suede-crescent-bag": "bag_espresso_crescent",
};

export const MOD_BELT_SLUG: Record<string, string> = {
  "prod-ae-gold-sculpted-belt": "belt_gold_calfskin",
  "prod-ae-silver-sculpted-belt": "belt_silver_calfskin",
};

export const ALL_CERTIFIED_MODULAR_SKU_IDS = new Set<string>([
  ...Object.keys(MOD_TOP_SLUG),
  ...Object.keys(MOD_BOT_SLUG),
  ...Object.keys(MOD_DRESS_SLUG),
  ...Object.keys(MOD_OUTER_SLUG),
  ...Object.keys(MOD_SHOE_SLUG),
  ...Object.keys(MOD_BAG_SLUG),
  ...Object.keys(MOD_BELT_SLUG),
]);

const MOD_IMG_CACHE = new Map<string, HTMLImageElement>();
const FAILED_URLS = new Set<string>();

export function getCachedOrLoadImage(
  url: string,
  onReady?: () => void
): HTMLImageElement | null {
  if (!url || typeof Image === "undefined") return null;
  if (FAILED_URLS.has(url)) return null;
  const hit = MOD_IMG_CACHE.get(url);
  if (hit && hit.complete && hit.naturalWidth > 0) return hit;
  if (hit) {
    if (onReady) hit.addEventListener("load", onReady, { once: true });
    return null;
  }

  const im = new Image();
  if (!url.startsWith("data:") && !url.startsWith("/")) {
    im.crossOrigin = "anonymous";
  }
  im.decoding = "async";
  MOD_IMG_CACHE.set(url, im);
  if (onReady) im.addEventListener("load", onReady, { once: true });
  im.addEventListener(
    "error",
    () => {
      MOD_IMG_CACHE.delete(url);
      FAILED_URLS.add(url);
      onReady?.();
    },
    { once: true }
  );
  im.src = url;
  return null;
}

export function modLayerUrl(name: string): string {
  return `${BASE}/models/modular/${name}.webp?v=${LAYER_VER}`;
}

function modUrl(name: string): string {
  return modLayerUrl(name);
}

function resolveLowerSideIndex(products: Product[]): number {
  for (const p of products) {
    if (p.id in MOD_DRESS_SLUG) return MOD_DRESS_SLUG[p.id].sideOutfitIdx;
  }
  const ids = new Set(products.map((p) => p.id));
  if (
    ids.has("prod-ae-ivory-satin-bias-midi") ||
    ids.has("prod-ae-chocolate-satin-midi")
  )
    return 10;
  if (ids.has("prod-ae-charcoal-pinstripe-trousers")) return 11;
  if (ids.has("prod-ae-espresso-tailored-shorts")) return 15;
  if (ids.has("prod-ae-vintage-wide-denim")) return 9;
  if (ids.has("prod-ae-sage-flare-leggings")) return 8;
  if (
    ids.has("prod-ae-noir-pleated-mini") ||
    ids.has("prod-ae-burgundy-pleated-mini")
  )
    return 5;
  return 0;
}

function resolveUpperSideSpec(
  products: Product[]
): { idx: number; splitY: number } | null {
  for (const p of products) {
    if (p.id in MOD_OUTER_SLUG) {
      const idx = MOD_OUTER_SLUG[p.id].sideOutfitIdx;
      const splitY =
        idx === 4 ? 930 : idx === 5 ? 710 : idx === 7 || idx === 13 ? 645 : 552;
      return { idx, splitY };
    }
  }
  const hasDress = products.some((p) => p.id in MOD_DRESS_SLUG);
  if (hasDress) return null;

  const ids = new Set(products.map((p) => p.id));
  if (ids.has("prod-ae-blush-ruched-offshoulder")) return { idx: 10, splitY: 555 };
  if (ids.has("prod-ae-noir-halter-vest") || ids.has("prod-ae-camel-tailored-vest"))
    return { idx: 11, splitY: 560 };
  if (
    ids.has("prod-ae-butter-silk-cami") ||
    ids.has("prod-ae-emerald-silk-cami") ||
    ids.has("prod-ae-acetate-beaded-tank")
  )
    return { idx: 15, splitY: 550 };
  if (
    ids.has("prod-ae-espresso-corset") ||
    ids.has("prod-ae-ivory-pearl-corset") ||
    ids.has("prod-ae-noir-satin-corset")
  )
    return { idx: 0, splitY: 565 };
  return null;
}

export function resolveSideOutfitFallbackIndex(products: Product[]): number {
  const up = resolveUpperSideSpec(products);
  if (up) return up.idx;
  return resolveLowerSideIndex(products);
}

function hexToRgb01(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  const n = parseInt(clean.padEnd(6, "0").slice(0, 6), 16) || 0x222222;
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/**
 * Dynamically recolors garment regions on the right-facing purse-free side canvas
 * so 90° and 270° side profiles match the exact colorway of equipped garments!
 */
function applyDynamicSideColorwayTint(
  ctx: CanvasRenderingContext2D,
  products: Product[],
  sideIdx: number,
  regionFilter: "all" | "upper_only" | "lower_only" = "all"
): void {
  const ids = new Map(products.map((p) => [p.id, p]));
  let topTintHex: string | null = null;
  let botTintHex: string | null = null;
  let fullTintHex: string | null = null;

  for (const p of products) {
    if (
      p.id === "prod-ae-sapphire-satin-midi" ||
      p.id === "prod-ae-onyx-satin-midi" ||
      p.id === "prod-ae-rosewood-corset-mini" ||
      p.id === "prod-ae-noir-tuxedo-blazer-dress"
    ) {
      fullTintHex = p.colorHex;
    } else if (
      p.id === "prod-ae-emerald-tweed-blazer" ||
      p.id === "prod-ae-espresso-tailored-blazer" ||
      p.id === "prod-ae-charcoal-wool-coat" ||
      p.id === "prod-ae-ivory-pearl-corset" ||
      p.id === "prod-ae-noir-satin-corset" ||
      p.id === "prod-ae-emerald-silk-cami" ||
      p.id === "prod-ae-camel-tailored-vest"
    ) {
      topTintHex = p.colorHex;
    } else if (
      p.id === "prod-ae-obsidian-wide-trousers" ||
      p.id === "prod-ae-olive-pleated-trousers" ||
      p.id === "prod-ae-burgundy-pleated-mini" ||
      p.id === "prod-ae-chocolate-satin-midi"
    ) {
      botTintHex = p.colorHex;
    }
  }

  if (regionFilter === "upper_only") {
    botTintHex = null;
    fullTintHex = null;
  } else if (regionFilter === "lower_only") {
    topTintHex = null;
  }

  if (!fullTintHex && !topTintHex && !botTintHex) return;

  const imgData = ctx.getImageData(0, 0, 900, 1355);
  const d = imgData.data;

  const fullRgb = fullTintHex ? hexToRgb01(fullTintHex) : null;
  const topRgb = topTintHex ? hexToRgb01(topTintHex) : null;
  const botRgb = botTintHex ? hexToRgb01(botTintHex) : null;

  for (let y = 235; y < 1255; y++) {
    for (let x = 280; x < 620; x++) {
      const idx = (y * 900 + x) * 4;
      const a = d[idx + 3];
      if (a < 35) continue;
      const r = d[idx] / 255;
      const g = d[idx + 1] / 255;
      const b = d[idx + 2] / 255;
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const sat = Math.max(r, g, b) - Math.min(r, g, b);

      // Smoothly protect warm olive-tan human arm/hand/ankle skin (r-g >= 0.085, r-b >= 0.165) & dark hair/shoes
      // without misclassifying warm champagne/ivory trousers (r-g ~ 0.04, r-b ~ 0.09)!
      const inSkinZone = y < 815 || y > 1175;
      const skinW = inSkinZone
        ? Math.min(
            1,
            Math.max(0, (r - g - 0.074) / 0.028) *
              Math.max(0, (r - b - 0.155) / 0.042) *
              Math.max(0, (0.86 - lum) / 0.08)
          )
        : 0;
      const hairOrShoeW =
        y < 640
          ? Math.min(1, Math.max(0, (0.24 - lum) / 0.07) * Math.max(0, (0.16 - sat) / 0.06))
          : y > 1205
          ? Math.min(1, Math.max(0, (0.32 - lum) / 0.10))
          : 0;
      const keepW = Math.max(skinW, hairOrShoeW);
      if (keepW > 0.99) continue;

      let target: [number, number, number] | null = null;
      if (fullRgb && y >= 240 && y <= 1165) {
        if (sideIdx === 2 && g <= r * 1.01 && y < 480) continue;
        if (sideIdx === 6 && r - g <= 0.24) continue;
        target = fullRgb;
      } else if (topRgb && y >= 240 && y <= 595) {
        target = topRgb;
      } else if (botRgb && y >= 505 && y <= 1250) {
        target = botRgb;
      }

      if (target) {
        const shade = 0.45 + lum * 0.95;
        const spec = Math.max(0, (lum - 0.78) * 1.35);
        const tr = Math.min(255, Math.max(0, (target[0] * shade + spec) * 255));
        const tg = Math.min(255, Math.max(0, (target[1] * shade + spec) * 255));
        const tb = Math.min(255, Math.max(0, (target[2] * shade + spec) * 255));
        const w = 1 - keepW;
        d[idx] = Math.round(d[idx] * keepW + tr * w);
        d[idx + 1] = Math.round(d[idx + 1] * keepW + tg * w);
        d[idx + 2] = Math.round(d[idx + 2] * keepW + tb * w);
      }
    }
  }
  void ids;
  ctx.putImageData(imgData, 0, 0);
}

interface CustomLayerSpec {
  product: Product;
  cleanUrl: string;
}

/**
 * Atomically composes ANY combination of wearable products (from our 36 modular SKUs
 * plus any newly imported/uploaded custom pieces!) onto a 900x1355 canvas context.
 *
 * Returns `"ready"` ONLY when every required layer image is decoded and painted.
 * Returns `"loading"` WITHOUT clearing `ctx` while any layer is still streaming over network,
 * guaranteeing ZERO blank flashes and ZERO half-loaded seams!
 */
export function composeModularOutfitToCanvas(params: {
  ctx: CanvasRenderingContext2D;
  products: Product[];
  angle: AvatarViewAngle;
  mirrorHorizontal?: boolean;
  includeBag?: boolean;
  strictSlotIsolation?: boolean;
  dimensions?: BodyScanDimensions;
  selectedSizesByProductId?: Record<string, string>;
  faceOvalDataUrl?: string | null;
  onAssetReady?: () => void;
}): "ready" | "loading" {
  const {
    ctx,
    products,
    angle,
    mirrorHorizontal = false,
    includeBag = true,
    strictSlotIsolation = false,
    dimensions,
    selectedSizesByProductId,
    faceOvalDataUrl,
    onAssetReady,
  } = params;

  // Side 90°/270° profile composites exact lower (dress/bottom or neutral base_side) + upper (outerwear/top) side profiles + colorway tint + optional side bag!
  if (angle === "side") {
    const hasLowerGarment = products.some((p) => {
      const s = classifyWearableSlotAndAnchors(p).slot;
      return s === "dress" || s === "bottom";
    });
    const hasUpperGarment = products.some((p) => {
      const s = classifyWearableSlotAndAnchors(p).slot;
      return s === "outerwear" || s === "top" || s === "dress";
    });
    const lowerIdx = resolveLowerSideIndex(products);
    const upperSpec = strictSlotIsolation && !hasUpperGarment
      ? { idx: -1, splitY: 550 }
      : resolveUpperSideSpec(products);

    const lowerImg =
      strictSlotIsolation && !hasLowerGarment
        ? getCachedOrLoadImage(modUrl("base_side"), onAssetReady)
        : getCachedOrLoadImage(modUrl(`side_clean_${lowerIdx}`), onAssetReady);
    const upperImg =
      upperSpec && upperSpec.idx !== lowerIdx
        ? getCachedOrLoadImage(
            upperSpec.idx === -1 ? modUrl("base_side") : modUrl(`side_clean_${upperSpec.idx}`),
            onAssetReady
          )
        : null;

    const bagProdSide = includeBag
      ? products.find((p) => classifyWearableSlotAndAnchors(p).slot === "bag")
      : undefined;
    const sideBagSlug = bagProdSide ? MOD_BAG_SLUG[bagProdSide.id] : undefined;
    const sideBagImg = sideBagSlug
      ? getCachedOrLoadImage(modUrl(`${sideBagSlug}_side`), onAssetReady)
      : null;

    if (
      !lowerImg ||
      (upperSpec && upperSpec.idx !== lowerIdx && !upperImg) ||
      (sideBagSlug && !sideBagImg)
    ) {
      return "loading";
    }

    ctx.clearRect(0, 0, 900, 1355);
    ctx.drawImage(lowerImg, 0, 0, 900, 1355);
    if (!strictSlotIsolation || hasLowerGarment) {
      applyDynamicSideColorwayTint(
        ctx,
        products,
        lowerIdx,
        upperImg && upperSpec ? "lower_only" : "all"
      );
    }

    if (upperImg && upperSpec) {
      const upCv = document.createElement("canvas");
      upCv.width = 900;
      upCv.height = 1355;
      const upCtx = upCv.getContext("2d");
      if (upCtx) {
        upCtx.drawImage(upperImg, 0, 0, 900, 1355);
        if (upperSpec.idx >= 0) {
          applyDynamicSideColorwayTint(upCtx, products, upperSpec.idx, "upper_only");
        }
        const splitY = upperSpec.splitY;
        const isCleanedCardigan = upperSpec.idx === 5 && hasLowerGarment;
        if (isCleanedCardigan) {
          // side_clean_5's lower skirt strip is transparent below y=620: clear lowerImg ONLY above waist (y=535)
          // and draw the full intact cardigan hem, tie ribbons & cuffs right over the trousers!
          ctx.clearRect(0, 0, 900, 535);
          ctx.drawImage(upCv, 0, 0, 900, splitY, 0, 0, 900, splitY);
        } else {
          const feather = 24;
          ctx.clearRect(0, 0, 900, splitY - feather);
          ctx.drawImage(
            upCv,
            0,
            0,
            900,
            splitY - feather,
            0,
            0,
            900,
            splitY - feather
          );
          for (let sy = splitY - feather; sy < splitY + feather; sy += 2) {
            const t = (sy - (splitY - feather)) / (2 * feather);
            ctx.save();
            ctx.globalAlpha = 1 - t;
            ctx.drawImage(upCv, 0, sy, 900, 2, 0, sy, 900, 2);
            ctx.restore();
          }
        }
      }
      upCv.width = 0;
      upCv.height = 0;
    }

    if (sideBagImg) {
      ctx.drawImage(sideBagImg, 0, 0, 900, 1355);
    }

    if (mirrorHorizontal) {
      const tmp = document.createElement("canvas");
      tmp.width = 900;
      tmp.height = 1355;
      const tmpCtx = tmp.getContext("2d");
      if (tmpCtx) {
        tmpCtx.drawImage(ctx.canvas, 0, 0);
        ctx.clearRect(0, 0, 900, 1355);
        ctx.save();
        ctx.translate(900, 0);
        ctx.scale(-1, 1);
        ctx.drawImage(tmp, 0, 0, 900, 1355);
        ctx.restore();
      }
      tmp.width = 0;
      tmp.height = 0;
    }
    return "ready";
  }

  const sfx = angle === "back" ? "back" : "front";

  // Partition worn products into exact anatomical slots
  let topProd: Product | undefined;
  let botProd: Product | undefined;
  let dressProd: Product | undefined;
  let outerProd: Product | undefined;
  let shoeProd: Product | undefined;
  let bagProd: Product | undefined;
  let beltProd: Product | undefined;

  for (const p of products) {
    const slot = classifyWearableSlotAndAnchors(p).slot;
    if (slot === "dress" && !dressProd) dressProd = p;
    else if (slot === "top" && !topProd) topProd = p;
    else if (slot === "bottom" && !botProd) botProd = p;
    else if (slot === "outerwear" && !outerProd) outerProd = p;
    else if (slot === "shoes" && !shoeProd) shoeProd = p;
    else if (slot === "bag" && !bagProd) bagProd = p;
    else if (slot === "belt" && !beltProd) beltProd = p;
  }

  // Ensure sensible defaults ONLY when NOT in strict per-slot Closet isolation mode
  if (!strictSlotIsolation && !dressProd) {
    if (!topProd) {
      topProd = {
        id: "prod-ae-acetate-beaded-tank",
        canonicalUrl: "",
        brand: "GWO",
        storeDomain: "aliexpress.com",
        title: "Ivory Ribbed Tank",
        category: "top",
        silhouette: "crop-tank",
        colorName: "Ivory",
        colorHex: "#ECE8E1",
        accentHex: "#244B3B",
        price: 48,
        currency: "USD",
        occasions: [],
        vibes: [],
        availableSizes: ["S"],
        sizeChartInches: {},
        inStock: true,
        estDeliveryDays: 8,
        sourceType: "aliexpress_dropship",
        lastScrapedAt: "",
        staleAfter: "",
      };
    }
    if (!botProd) {
      botProd = {
        id: "prod-ae-champagne-trousers",
        canonicalUrl: "",
        brand: "GWO",
        storeDomain: "aliexpress.com",
        title: "Champagne Wide Trousers",
        category: "bottom",
        silhouette: "wide-denim",
        colorName: "Champagne",
        colorHex: "#D9CEBE",
        accentHex: "#244B3B",
        price: 54,
        currency: "USD",
        occasions: [],
        vibes: [],
        availableSizes: ["S"],
        sizeChartInches: {},
        inStock: true,
        estDeliveryDays: 8,
        sourceType: "aliexpress_dropship",
        lastScrapedAt: "",
        staleAfter: "",
      };
    }
  }

  // Ordered URL queue to assemble the full 900x1355 outfit atomically.
  // In strictSlotIsolation mode (or when bottom slot is empty), use notch-free `base_solo_${sfx}`!
  const useSoloBase = strictSlotIsolation || (!dressProd && !botProd);
  const orderedUrls: string[] = [modUrl(useSoloBase ? `base_solo_${sfx}` : `base_${sfx}`)];
  const customOverlays: CustomLayerSpec[] = [];

  const botMeta = botProd ? MOD_BOT_SLUG[botProd.id] : undefined;
  const coversShins = Boolean(!dressProd && botMeta?.coversShins);

  const shoeSlug = shoeProd
    ? MOD_SHOE_SLUG[shoeProd.id]
    : strictSlotIsolation
    ? undefined
    : dressProd
    ? "shoe_gold_heels"
    : "shoe_noir_slingbacks";

  // If full-length pants cover shins, draw low-cut `_under_` shoe vamp BEFORE bottom so zero double ankle lines appear!
  if (coversShins && shoeSlug) {
    orderedUrls.push(modUrl(`${shoeSlug}_under_${sfx}`));
  }

  if (dressProd) {
    const dm = MOD_DRESS_SLUG[dressProd.id];
    if (dm) {
      orderedUrls.push(modUrl(`${dm.slug}_${sfx}`));
    } else {
      const exactUrl = resolveExactProductAngleUrl(dressProd, angle);
      if (exactUrl) customOverlays.push({ product: dressProd, cleanUrl: exactUrl });
    }
  } else {
    const tm = topProd ? MOD_TOP_SLUG[topProd.id] : undefined;
    const topOverWaist = Boolean(tm?.overWaist);

    if (!topOverWaist && !(angle === "back" && outerProd)) {
      if (tm) orderedUrls.push(modUrl(`${tm.slug}_${sfx}`));
      else if (topProd) {
        const exactUrl = resolveExactProductAngleUrl(topProd, angle);
        if (exactUrl) customOverlays.push({ product: topProd, cleanUrl: exactUrl });
      }
    }

    if (botMeta) {
      orderedUrls.push(modUrl(`${botMeta.slug}_${sfx}`));
    } else if (botProd) {
      const exactUrl = resolveExactProductAngleUrl(botProd, angle);
      if (exactUrl) customOverlays.push({ product: botProd, cleanUrl: exactUrl });
    }

    if (topOverWaist && !(angle === "back" && outerProd)) {
      if (tm) orderedUrls.push(modUrl(`${tm.slug}_${sfx}`));
      else if (topProd) {
        const exactUrl = resolveExactProductAngleUrl(topProd, angle);
        if (exactUrl) customOverlays.push({ product: topProd, cleanUrl: exactUrl });
      }
    }
  }

  // If bare legs / mini skirt / shorts / dress, draw shoes AFTER dress/bottom so boots/straps sit cleanly on legs!
  if (!coversShins && shoeSlug) {
    orderedUrls.push(modUrl(`${shoeSlug}_${sfx}`));
  } else if (shoeProd && !MOD_SHOE_SLUG[shoeProd.id]) {
    const exactUrl = resolveExactProductAngleUrl(shoeProd, angle);
    if (exactUrl) customOverlays.push({ product: shoeProd, cleanUrl: exactUrl });
  }

  // Cascade natural studio hair locks over sleeveless/strapless tops on front/back when a top or custom dress is worn without a jacket
  if (
    (!dressProd && !outerProd && Boolean(topProd)) ||
    (dressProd && !MOD_DRESS_SLUG[dressProd.id] && !outerProd)
  ) {
    orderedUrls.push(modUrl(`hair_over_${sfx}`));
  }

  // Optional Waist Belt (sits over waist, under open blazer lapels!)
  if (beltProd) {
    const beltSlug = MOD_BELT_SLUG[beltProd.id];
    if (beltSlug) {
      orderedUrls.push(modUrl(`${beltSlug}_${sfx}`));
    } else {
      const exactUrl = resolveExactProductAngleUrl(beltProd, angle);
      if (exactUrl) customOverlays.push({ product: beltProd, cleanUrl: exactUrl });
    }
  }

  // Optional Outerwear / Jacket / Coat (full sleeves intact + open center channel!)
  if (outerProd) {
    const om = MOD_OUTER_SLUG[outerProd.id];
    if (om) {
      orderedUrls.push(modUrl(`${om.slug}_${sfx}`));
    } else {
      const exactUrl = resolveExactProductAngleUrl(outerProd, angle);
      if (exactUrl) customOverlays.push({ product: outerProd, cleanUrl: exactUrl });
    }
    // On 180° Back, cascade natural wavy hair OVER the jacket collar so hair is never horizontally clipped!
    if (angle === "back") {
      orderedUrls.push(modUrl(`hair_over_back`));
    }
  }

  // Optional Bag — ONLY drawn when `includeBag` is true AND a bag is actually in `products`!
  if (includeBag && bagProd) {
    const bagSlug = MOD_BAG_SLUG[bagProd.id];
    if (bagSlug) {
      orderedUrls.push(modUrl(`${bagSlug}_${sfx}`));
    } else {
      const exactUrl = resolveExactProductAngleUrl(bagProd, angle);
      if (exactUrl) customOverlays.push({ product: bagProd, cleanUrl: exactUrl });
    }
  }

  // Fetch all modular layer images; abort WITHOUT clearing canvas if any required layer is still in-flight!
  const decodedLayers: HTMLImageElement[] = [];
  let anyPending = false;
  for (const u of orderedUrls) {
    if (FAILED_URLS.has(u)) continue;
    const im = getCachedOrLoadImage(u, onAssetReady);
    if (!im) {
      anyPending = true;
    } else {
      decodedLayers.push(im);
    }
  }

  // Also resolve any custom imported/uploaded garment images (using RGBA background-isolated cutout!)
  const decodedCustom: Array<{ product: Product; img: HTMLImageElement }> = [];
  for (const co of customOverlays) {
    const isolatedMemo = ISOLATED_CUSTOM_URL_MEMO.get(co.cleanUrl);
    if (!isolatedMemo) {
      void isolateProductBackgroundClient(co.cleanUrl).then((isolated) => {
        ISOLATED_CUSTOM_URL_MEMO.set(co.cleanUrl, isolated || co.cleanUrl);
        getCachedOrLoadImage(isolated || co.cleanUrl, onAssetReady);
      });
    }
    const targetUrl = isolatedMemo || co.cleanUrl;
    const im = getCachedOrLoadImage(targetUrl, onAssetReady);
    if (!im && !FAILED_URLS.has(targetUrl)) {
      anyPending = true;
    } else if (im) {
      decodedCustom.push({ product: co.product, img: im });
    }
  }

  let faceImg: HTMLImageElement | null = null;
  if (faceOvalDataUrl && angle === "front") {
    faceImg = getCachedOrLoadImage(faceOvalDataUrl, onAssetReady);
  }

  if (anyPending || decodedLayers.length === 0) {
    return "loading";
  }

  // ATOMIC PAINT: every layer is 100% decoded in RAM — clear & composite in a single frame!
  ctx.clearRect(0, 0, 900, 1355);
  ctx.save();
  if (mirrorHorizontal) {
    ctx.translate(900, 0);
    ctx.scale(-1, 1);
  }

  for (let i = 0; i < decodedLayers.length; i++) {
    const ly = decodedLayers[i];
    if (i === 0) {
      // Base character layer (pre-cleaned on disk — ZERO main-thread getImageData CPU loops!)
      ctx.drawImage(ly, 0, 0, 900, 1355);
      if (dressProd && MOD_DRESS_SLUG[dressProd.id]) {
        ctx.clearRect(0, 0, 900, 915);
      } else if (outerProd && MOD_OUTER_SLUG[outerProd.id]) {
        // Tapered arm clear: removes bare base outer arms down to wrists while keeping hip silhouette (318..582) 100% intact when no bottoms are worn!
        ctx.clearRect(0, 252, 345, 293);
        ctx.clearRect(555, 252, 345, 293);
        ctx.clearRect(0, 545, 318, 107);
        ctx.clearRect(582, 545, 318, 107);
      }
      const isMidiSkirt = Boolean(
        !dressProd &&
          (botProd?.id === "prod-ae-ivory-satin-bias-midi" ||
            botProd?.id === "prod-ae-chocolate-satin-midi")
      );
      if (coversShins || isMidiSkirt) {
        // Tapered anatomical hip/thigh clear: removes base cream bike shorts strictly inside the arm-to-hip air gap
        // while keeping inner forearms (x<=330 at y=535..585) and hands/fingers (x<=317 & x>=583) 100% untouched!
        ctx.save();
        ctx.globalCompositeOperation = "destination-out";
        ctx.beginPath();
        ctx.moveTo(338, 534);
        ctx.lineTo(562, 534);
        ctx.lineTo(579, 596);
        ctx.lineTo(579, 766);
        ctx.lineTo(321, 766);
        ctx.lineTo(321, 596);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
      if (coversShins) {
        // Clear all lower shins, calves & base pumps below y=765 (safely below hands at y<=755!) so trouser hems & _under_ shoes have ZERO double-shoe artifacts!
        ctx.clearRect(320, 765, 260, 590);
      } else if (shoeSlug === "shoe_meotina_boots") {
        // Clear lower calves & base pumps inside solid boot shaft (y=955..1355) so knee-high leather boots join knees seamlessly!
        ctx.clearRect(335, 955, 230, 400);
      } else if (shoeSlug) {
        // Clear base pointed nude pumps below feathered ankle blend (y=1202..1355) so bare-leg heels/sneakers join seamlessly!
        ctx.clearRect(335, 1202, 230, 153);
      }
    } else {
      ctx.drawImage(ly, 0, 0, 900, 1355);
      // When layering a long-sleeve Jacket/Coat OVER a Dress, clear the dress layer's bare arms & hands
      // and restore base cuff-aligned hands so zero double-arm / 4-hand artifacts ever appear!
      if (
        i === 1 &&
        dressProd &&
        MOD_DRESS_SLUG[dressProd.id] &&
        outerProd &&
        MOD_OUTER_SLUG[outerProd.id]
      ) {
        // Clear ONLY bare shoulders/forearms above wrists (y=248..652) and outer hands outside dress skirt (y=652..785)!
        ctx.clearRect(0, 248, 346, 232);
        ctx.clearRect(554, 248, 346, 232);
        ctx.clearRect(0, 480, 335, 172);
        ctx.clearRect(565, 480, 335, 172);
        ctx.clearRect(0, 652, 320, 133);
        ctx.clearRect(580, 652, 320, 133);
        ctx.drawImage(decodedLayers[0], 0, 652, 316, 118, 0, 652, 316, 118);
        ctx.drawImage(decodedLayers[0], 584, 652, 316, 118, 584, 652, 316, 118);
      }
    }
  }

  // Wrap natural fingers OVER top-handle tote / mini-bag arches so her hand physically grips the handle!
  if (includeBag && bagProd) {
    const activeBagSlug = MOD_BAG_SLUG[bagProd.id];
    if (activeBagSlug === "bag_camel_tote" || activeBagSlug === "bag_ivory_mini") {
      if (angle === "front") {
        ctx.drawImage(decodedLayers[0], 275, 675, 41, 84, 275, 675, 41, 84);
      } else if (angle === "back") {
        ctx.drawImage(decodedLayers[0], 584, 675, 41, 84, 584, 675, 41, 84);
      }
    }
  }

  // Draw any custom URL-imported / photo-uploaded pieces onto their exact body-scan-calibrated anatomical anchor slot!
  for (const { product: cProd, img: cImg } of decodedCustom) {
    const anc = computeBodyScanAnchoredPlacement(
      cProd,
      dimensions,
      selectedSizesByProductId?.[cProd.id]
    );
    const boxW = 900 * anc.normW;
    const boxH = 1355 * anc.normH;
    const aspect = cImg.naturalWidth / Math.max(1, cImg.naturalHeight);
    let dw = boxW;
    let dh = dw / aspect;
    if (dh > boxH * 1.18) {
      dh = boxH * 1.18;
      dw = dh * aspect;
    }
    const dx = 900 * anc.normX - dw / 2;
    const dy = 1355 * anc.normY - dh / 2;
    ctx.save();
    ctx.shadowColor = "rgba(20, 21, 24, 0.18)";
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 4;
    if (angle === "back") {
      ctx.filter = "brightness(0.95) contrast(1.02)";
    }
    ctx.drawImage(cImg, dx, dy, dw, dh);
    ctx.restore();
  }

  if (faceImg) {
    const fw = 900 * 0.129;
    const fh = 1355 * 0.097;
    const fx = 900 * 0.4995 - fw / 2;
    const fy = 1355 * 0.132 - fh / 2;
    ctx.drawImage(faceImg, fx, fy, fw, fh);
  }

  ctx.restore();
  return "ready";
}

const DATA_URL_MEMO = new Map<string, string>();
const INFLIGHT_DATA_URL = new Map<string, Promise<string | null>>();
let renderQueueChain: Promise<void> = Promise.resolve();

/**
 * Renders any arbitrary combination of `Product[]` into a crisp WebP Data URL
 * for instant use on the Diagonal Runway (`GwoRunwayLookbook`).
 * Serialized onto a single short-lived `<canvas>` (with immediate `width = 0` release
 * and full `try/catch` guards) so iOS Safari / WKWebView NEVER exceeds its 224 MB
 * 2D canvas memory ceiling or throws an uncaught `requestAnimationFrame` exception!
 */
export function renderModularOutfitDataUrlAsync(
  products: Product[],
  angle: AvatarViewAngle
): Promise<string | null> {
  if (typeof document === "undefined") return Promise.resolve(null);
  const key = `${angle}:${products.map((p) => `${p.id}:${p.imageUrl || ""}`).join("|")}`;
  const hit = DATA_URL_MEMO.get(key);
  if (hit) return Promise.resolve(hit);
  const inflight = INFLIGHT_DATA_URL.get(key);
  if (inflight) return inflight;

  const job = new Promise<string | null>((resolve) => {
    renderQueueChain = renderQueueChain
      .then(
        () =>
          new Promise<void>((doneJob) => {
            const finish = (val: string | null) => {
              resolve(val);
              doneJob();
            };

            const memoHit = DATA_URL_MEMO.get(key);
            if (memoHit) {
              finish(memoHit);
              return;
            }

            let cv: HTMLCanvasElement | null = document.createElement("canvas");
            cv.width = 900;
            cv.height = 1355;
            const ctx = cv.getContext("2d");
            if (!ctx) {
              cv.width = 0;
              cv.height = 0;
              cv = null;
              finish(null);
              return;
            }

            let settled = false;
            const releaseCanvas = () => {
              if (cv) {
                cv.width = 0;
                cv.height = 0;
                cv = null;
              }
            };

            const attempt = () => {
              if (settled || !cv) return;
              try {
                const status = composeModularOutfitToCanvas({
                  ctx,
                  products,
                  angle,
                  onAssetReady: () => {
                    if (!settled) requestAnimationFrame(attempt);
                  },
                });
                if (status === "ready") {
                  settled = true;
                  const commitUrl = (url: string | null) => {
                    releaseCanvas();
                    if (url) {
                      if (DATA_URL_MEMO.size > 36) {
                        const oldest = DATA_URL_MEMO.keys().next().value;
                        if (oldest) {
                          const prev = DATA_URL_MEMO.get(oldest);
                          if (prev?.startsWith("blob:")) {
                            try {
                              URL.revokeObjectURL(prev);
                            } catch {
                              // ignore
                            }
                          }
                          DATA_URL_MEMO.delete(oldest);
                        }
                      }
                      DATA_URL_MEMO.set(key, url);
                    }
                    finish(url);
                  };

                  if (typeof cv.toBlob === "function") {
                    try {
                      cv.toBlob(
                        (blob) => {
                          if (blob && typeof URL.createObjectURL === "function") {
                            commitUrl(URL.createObjectURL(blob));
                          } else {
                            let fallbackUrl: string | null = null;
                            try {
                              fallbackUrl = cv ? cv.toDataURL("image/webp", 0.84) : null;
                            } catch {
                              fallbackUrl = null;
                            }
                            commitUrl(fallbackUrl);
                          }
                        },
                        "image/webp",
                        0.86
                      );
                    } catch {
                      commitUrl(null);
                    }
                  } else {
                    let url: string | null = null;
                    try {
                      url = cv.toDataURL("image/webp", 0.84);
                    } catch {
                      url = null;
                    }
                    commitUrl(url);
                  }
                }
              } catch {
                settled = true;
                releaseCanvas();
                finish(null);
              }
            };

            attempt();
            setTimeout(() => {
              if (!settled) {
                settled = true;
                releaseCanvas();
                finish(null);
              }
            }, 3500);
          })
      )
      .catch(() => {
        resolve(null);
      });
  });

  INFLIGHT_DATA_URL.set(key, job);
  job.finally(() => {
    INFLIGHT_DATA_URL.delete(key);
  });
  return job;
}

let preloadedCore = false;

/**
 * Eagerly warms the browser image cache with base + core modular layers on desktop;
 * skips bulk 24-image RAM preloading on mobile viewports (< 860px) to protect iOS WKWebView Jetsam limits!
 */
export function preloadCoreModularLayers(): void {
  if (preloadedCore || typeof window === "undefined") return;
  preloadedCore = true;
  if (window.innerWidth < 860) return;
  const starter = [
    modUrl("base_front"),
    modUrl("base_back"),
    modUrl("top_espresso_corset_front"),
    modUrl("top_beaded_tank_front"),
    modUrl("top_blush_ruched_front"),
    modUrl("top_noir_vest_front"),
    modUrl("top_butter_cami_front"),
    modUrl("bot_champagne_trousers_front"),
    modUrl("bot_vintage_denim_front"),
    modUrl("bot_noir_mini_front"),
    modUrl("bot_ivory_satin_midi_front"),
    modUrl("bot_espresso_shorts_front"),
    modUrl("bot_charcoal_pinstripe_front"),
    modUrl("outer_ivory_blazer_front"),
    modUrl("outer_noir_blazer_front"),
    modUrl("outer_camel_coat_front"),
    modUrl("shoe_noir_slingbacks_front"),
    modUrl("shoe_gold_heels_front"),
    modUrl("shoe_meotina_boots_front"),
    modUrl("bag_merlot_crescent_front"),
    modUrl("bag_camel_tote_front"),
    modUrl("bag_noir_quilted_front"),
    modUrl("bag_ivory_mini_front"),
    modUrl("belt_gold_calfskin_front"),
  ];
  const run = () => {
    starter.forEach((u, idx) => {
      setTimeout(() => {
        getCachedOrLoadImage(u);
      }, idx * 35);
    });
  };
  if ("requestIdleCallback" in window) {
    (window as unknown as { requestIdleCallback: (cb: () => void) => void }).requestIdleCallback(run);
  } else {
    setTimeout(run, 250);
  }
}
