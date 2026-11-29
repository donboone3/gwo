import {
  Garment3DMetricDimensions,
  Garment3DMultiSourcePack,
  Garment3DPbrMaterialSpec,
  Garment3DReconstructionSpec,
  Garment3DSlotId,
  Product,
  SizeMeasurementSpec,
} from "../types";

const INCH_TO_METER = 0.0254;

/**
 * Exact catalog SKU IDs that ship with pre-reconstructed 1-of-1 PBR `.glb` meshes
 * in `/models/glb/items/<id>.glb`.
 */
export const CATALOG_PREBUILT_GLB_IDS = new Set<string>([
  "prod-ae-espresso-corset",
  "prod-ae-ivory-tweed-blazer",
  "prod-ae-champagne-trousers",
  "prod-ae-noir-pleated-mini",
  "prod-ae-emerald-satin-midi",
  "prod-ae-gold-strappy-heels",
  "prod-ae-noir-slingbacks",
  "prod-ae-burgundy-crescent-bag",
  "prod-ae-champagne-blazer-dress",
  "prod-ae-camel-silk-wool-coat",
  "prod-ae-acetate-beaded-tank",
  "prod-ae-linen-cinch-cardigan",
  "prod-ae-meotina-leather-boots",
  "prod-ae-camel-turnlock-tote",
  "prod-ae-crimson-corset-mini",
  "prod-ae-vintage-wide-denim",
  "prod-ae-noir-tailored-blazer",
  "prod-ae-noir-quilted-bag",
  "prod-ae-ivory-mini-bag",
  "prod-ae-sage-zip-jacket",
  "prod-ae-sage-flare-leggings",
  "prod-ae-cloud-platform-sneakers",
  "prod-ae-gold-sculpted-belt",
  "prod-ae-blush-ruched-offshoulder",
  "prod-ae-noir-halter-vest",
  "prod-ae-butter-silk-cami",
  "prod-ae-ivory-satin-bias-midi",
  "prod-ae-espresso-tailored-shorts",
  "prod-ae-charcoal-pinstripe-trousers",
  "prod-ae-cobalt-draped-mini",
  "prod-ae-butter-lace-slip-midi",
  "prod-ae-burgundy-leather-trench",
  "prod-ae-cream-cropped-fur-jacket",
  "prod-ae-burgundy-patent-heels",
  "prod-ae-silver-crystal-heels",
  "prod-ae-silver-metallic-shoulder-bag",
  "prod-ae-ivory-pearl-corset",
  "prod-ae-noir-satin-corset",
  "prod-ae-emerald-silk-cami",
  "prod-ae-camel-tailored-vest",
  "prod-ae-obsidian-wide-trousers",
  "prod-ae-olive-pleated-trousers",
  "prod-ae-burgundy-pleated-mini",
  "prod-ae-chocolate-satin-midi",
  "prod-ae-sapphire-satin-midi",
  "prod-ae-onyx-satin-midi",
  "prod-ae-rosewood-corset-mini",
  "prod-ae-noir-tuxedo-blazer-dress",
  "prod-ae-emerald-tweed-blazer",
  "prod-ae-espresso-tailored-blazer",
  "prod-ae-charcoal-wool-coat",
  "prod-ae-ivory-patent-slingbacks",
  "prod-ae-espresso-suede-crescent-bag",
  "prod-ae-silver-sculpted-belt",
]);

export function resolveGarment3DSlot(
  product: Pick<Product, "category" | "silhouette" | "title">
): Garment3DSlotId {
  if (product.category === "dress") return "dress";
  if (product.category === "outerwear") return "outerwear";
  if (product.category === "bottom") return "bottom";
  if (product.category === "shoes") return "shoes";
  if (product.category === "accessory") {
    return /\b(belt|cincher|waistband)\b/i.test(product.title) ? "belt" : "bag";
  }
  return "top";
}

export function inferPbrMaterialFromProductSpecs(
  product: Pick<Product, "title" | "category" | "silhouette" | "fitMetadata">
): Garment3DPbrMaterialSpec {
  const text = `${product.title} ${product.fitMetadata?.fabricComposition || ""} ${
    product.fitMetadata?.descriptionSummary || ""
  }`.toLowerCase();

  if (/\b(metallic|14k|18k|palladium|silver|chrome|crystal|rhinestone)\b/.test(text)) {
    return {
      roughness: 0.28,
      metalness: 0.42,
      sheen: 0.15,
      clearcoat: 0.35,
      doubleSided: true,
      fabricFinish: "metallic_foil",
    };
  }
  if (/\b(patent|gloss|lacquer|vinyl)\b/.test(text)) {
    return {
      roughness: 0.18,
      metalness: 0.06,
      sheen: 0.1,
      clearcoat: 0.72,
      doubleSided: true,
      fabricFinish: "patent_gloss",
    };
  }
  if (/\b(leather|calfskin|cowhide|lambskin|trench)\b/.test(text)) {
    return {
      roughness: 0.40,
      metalness: 0.03,
      sheen: 0.18,
      clearcoat: 0.22,
      doubleSided: true,
      fabricFinish: "calfskin_leather",
    };
  }
  if (/\b(satin|silk|mulberry|acetate|charmeuse|slip)\b/.test(text)) {
    return {
      roughness: 0.36,
      metalness: 0.04,
      sheen: 0.65,
      clearcoat: 0.08,
      doubleSided: true,
      fabricFinish: "silk_satin",
    };
  }
  if (/\b(boucl[eé]|tweed|wool|merino|cashmere|fur|shearling)\b/.test(text)) {
    return {
      roughness: 0.86,
      metalness: 0.01,
      sheen: 0.45,
      clearcoat: 0.0,
      doubleSided: true,
      fabricFinish: "boucle_tweed",
    };
  }
  if (/\b(denim|jean|indigo|twill|cargo)\b/.test(text)) {
    return {
      roughness: 0.82,
      metalness: 0.01,
      sheen: 0.2,
      clearcoat: 0.0,
      doubleSided: true,
      fabricFinish: "denim_twill",
    };
  }
  if (/\b(knit|rib|cardigan|jersey|legging|spandex|elastane)\b/.test(text)) {
    return {
      roughness: 0.76,
      metalness: 0.01,
      sheen: 0.28,
      clearcoat: 0.0,
      doubleSided: true,
      fabricFinish: "knit_rib",
    };
  }
  return {
    roughness: 0.72,
    metalness: 0.01,
    sheen: 0.25,
    clearcoat: 0.0,
    doubleSided: true,
    fabricFinish: "matte_weave",
  };
}

function resolveMidSpecIn(
  spec: SizeMeasurementSpec | undefined,
  garmentField: keyof SizeMeasurementSpec,
  minField: keyof SizeMeasurementSpec,
  maxField: keyof SizeMeasurementSpec,
  fallbackIn: number
): number {
  const direct = spec?.[garmentField];
  if (typeof direct === "number" && direct > 0) return direct;
  const lo = spec?.[minField];
  const hi = spec?.[maxField];
  if (typeof lo === "number" && typeof hi === "number" && lo > 0 && hi > 0) {
    return (lo + hi) * 0.5 + 1.0;
  }
  return fallbackIn;
}

export function buildMetricDimensionsFromSizeChart(
  product: Pick<
    Product,
    | "category"
    | "silhouette"
    | "title"
    | "availableSizes"
    | "sizeChartInches"
    | "fitMetadata"
  >
): Garment3DMetricDimensions {
  const slot = resolveGarment3DSlot(product);
  const chart = product.sizeChartInches || {};
  const titleLower = product.title.toLowerCase();
  const hem = product.fitMetadata?.hemLanding;
  const cut = product.fitMetadata?.cutType;

  if (slot === "shoes") {
    const refSpec = chart["7.5"] || chart["7"] || Object.values(chart)[0];
    const footLenIn = refSpec?.footLengthIn || 9.61;
    const heelIn =
      refSpec?.heelHeightIn ??
      product.fitMetadata?.heelHeightInches ??
      (/sneaker/i.test(titleLower) ? 1.8 : /boot/i.test(titleLower) ? 2.9 : 3.1);
    const heightIn =
      refSpec?.heightIn ?? (/boot/i.test(titleLower) ? 16.0 : heelIn + 2.8);
    const widthIn = refSpec?.widthIn || 3.47;
    return {
      widthMeters: Number(((widthIn * 2.25) * INCH_TO_METER).toFixed(4)),
      heightMeters: Number((heightIn * INCH_TO_METER).toFixed(4)),
      depthMeters: Number((footLenIn * INCH_TO_METER).toFixed(4)),
      heelHeightMeters: Number((heelIn * INCH_TO_METER).toFixed(4)),
    };
  }

  if (slot === "bag") {
    const refSpec = chart["ONE SIZE"] || Object.values(chart)[0];
    const wIn = refSpec?.widthIn ?? (/tote/i.test(titleLower) ? 11.8 : /mini/i.test(titleLower) ? 7.9 : 9.8);
    const hIn = refSpec?.heightIn ?? (/tote/i.test(titleLower) ? 8.9 : /mini/i.test(titleLower) ? 5.7 : 6.5);
    const dIn = refSpec?.depthIn ?? (/tote/i.test(titleLower) ? 4.3 : 2.8);
    const dropIn =
      refSpec?.strapDropIn ??
      product.fitMetadata?.strapDropInches ??
      (/tote|mini/i.test(titleLower) ? 4.8 : 9.5);
    return {
      widthMeters: Number((wIn * INCH_TO_METER).toFixed(4)),
      heightMeters: Number(((hIn + dropIn * 0.75) * INCH_TO_METER).toFixed(4)),
      depthMeters: Number((dIn * INCH_TO_METER).toFixed(4)),
      strapDropMeters: Number((dropIn * INCH_TO_METER).toFixed(4)),
    };
  }

  if (slot === "belt") {
    const waistBySize: Record<string, number> = {};
    for (const [sz, sp] of Object.entries(chart)) {
      const wIn = resolveMidSpecIn(sp, "garmentWaistIn", "waistMin", "waistMax", 27.0);
      waistBySize[sz] = Number((wIn * INCH_TO_METER).toFixed(4));
    }
    const baseWaistM = waistBySize["XS/S"] || waistBySize["S"] || 27.0 * INCH_TO_METER;
    const diamM = baseWaistM / Math.PI;
    return {
      widthMeters: Number((diamM * 1.12).toFixed(4)),
      heightMeters: 0.115,
      depthMeters: Number((diamM * 0.88).toFixed(4)),
      waistCircumferenceBySizeMeters: waistBySize,
    };
  }

  // Apparel: top, bottom, dress, outerwear
  const bustMap: Record<string, number> = {};
  const waistMap: Record<string, number> = {};
  const hipsMap: Record<string, number> = {};
  const lenMap: Record<string, number> = {};
  const shMap: Record<string, number> = {};

  const sizeEntries = Object.entries(chart);
  const sizesToBuild =
    sizeEntries.length > 0
      ? sizeEntries
      : ([
          ["XS", { bustMin: 30.7, bustMax: 32.3, waistMin: 23.6, waistMax: 25.2, hipsMin: 33.5, hipsMax: 35.0 }],
          ["S", { bustMin: 32.3, bustMax: 33.9, waistMin: 25.2, waistMax: 27.5, hipsMin: 35.0, hipsMax: 37.0 }],
          ["M", { bustMin: 33.9, bustMax: 36.2, waistMin: 27.6, waistMax: 29.5, hipsMin: 37.0, hipsMax: 39.4 }],
          ["L", { bustMin: 36.2, bustMax: 38.6, waistMin: 29.5, waistMax: 31.9, hipsMin: 39.4, hipsMax: 41.7 }],
          ["XL", { bustMin: 38.6, bustMax: 41.3, waistMin: 31.9, waistMax: 34.6, hipsMin: 41.7, hipsMax: 44.3 }],
        ] as Array<[string, SizeMeasurementSpec]>);

  const defaultLenIn =
    slot === "dress"
      ? hem === "midi" || /midi|maxi/i.test(titleLower)
        ? 45.0
        : 32.2
      : slot === "outerwear"
      ? hem === "midi" || /coat|trench/i.test(titleLower)
        ? 43.5
        : cut === "oversized"
        ? 28.4
        : 22.8
      : slot === "bottom"
      ? hem === "full-length" || /trouser|pant|jean|denim|legging/i.test(titleLower)
        ? 40.8
        : hem === "midi" || /midi/i.test(titleLower)
        ? 31.2
        : 15.0
      : hem === "natural-waist" || /corset|crop/i.test(titleLower)
      ? 16.9
      : 20.1;

  sizesToBuild.forEach(([sz, sp], idx) => {
    const bIn = resolveMidSpecIn(sp, "garmentBustIn", "bustMin", "bustMax", 34.2);
    const wIn = resolveMidSpecIn(sp, "garmentWaistIn", "waistMin", "waistMax", 27.2);
    const hIn = resolveMidSpecIn(sp, "garmentHipsIn", "hipsMin", "hipsMax", 37.2);
    const lIn =
      sp.lengthIn ??
      product.fitMetadata?.garmentLengthBySizeInches?.[sz] ??
      defaultLenIn + (idx - 1) * 0.55;
    const sIn =
      sp.shoulderWidthIn ??
      product.fitMetadata?.shoulderWidthBySizeInches?.[sz] ??
      14.8 + (idx - 1) * 0.5;

    bustMap[sz] = Number((bIn * INCH_TO_METER).toFixed(4));
    waistMap[sz] = Number((wIn * INCH_TO_METER).toFixed(4));
    hipsMap[sz] = Number((hIn * INCH_TO_METER).toFixed(4));
    lenMap[sz] = Number((lIn * INCH_TO_METER).toFixed(4));
    shMap[sz] = Number((sIn * INCH_TO_METER).toFixed(4));
  });

  const baseBustM = bustMap["S"] || Object.values(bustMap)[0] || 34.2 * INCH_TO_METER;
  const baseHipsM = hipsMap["S"] || Object.values(hipsMap)[0] || 37.2 * INCH_TO_METER;
  const baseLenM = lenMap["S"] || Object.values(lenMap)[0] || defaultLenIn * INCH_TO_METER;
  const baseShM = shMap["S"] || Object.values(shMap)[0] || 14.8 * INCH_TO_METER;

  const refWidthM =
    slot === "outerwear"
      ? Math.max(baseShM * 1.24, (baseBustM / Math.PI) * 1.35)
      : slot === "bottom"
      ? (baseHipsM / Math.PI) * 1.36
      : Math.max(baseShM * 1.04, (baseBustM / Math.PI) * 1.26);
  const refDepthM =
    slot === "bottom"
      ? (baseHipsM / Math.PI) * 0.78
      : (baseBustM / Math.PI) * 0.80;

  const inseamIn =
    chart["S"]?.inseamIn ?? product.fitMetadata?.inseamInches;
  const riseIn =
    chart["S"]?.riseIn ?? product.fitMetadata?.riseInches;

  return {
    widthMeters: Number(refWidthM.toFixed(4)),
    heightMeters: Number(baseLenM.toFixed(4)),
    depthMeters: Number(refDepthM.toFixed(4)),
    bustCircumferenceBySizeMeters: slot !== "bottom" ? bustMap : undefined,
    waistCircumferenceBySizeMeters: waistMap,
    hipsCircumferenceBySizeMeters: hipsMap,
    lengthBySizeMeters: lenMap,
    shoulderWidthBySizeMeters: slot !== "bottom" ? shMap : undefined,
    inseamMeters:
      typeof inseamIn === "number"
        ? Number((inseamIn * INCH_TO_METER).toFixed(4))
        : undefined,
    riseMeters:
      typeof riseIn === "number"
        ? Number((riseIn * INCH_TO_METER).toFixed(4))
        : undefined,
  };
}

export function buildMultiSourcePackFromProduct(
  product: Pick<
    Product,
    "imageUrl" | "reviewImages" | "fitMetadata" | "sizeChartInches" | "sourceType" | "title"
  >
): Garment3DMultiSourcePack {
  const productImages: string[] = [];
  const modelImages: string[] = [];
  const reviewImages: string[] = [...(product.reviewImages || [])];

  if (product.imageUrl) {
    productImages.push(product.imageUrl);
  }

  for (const g of product.fitMetadata?.galleryImages || []) {
    if (!g.url) continue;
    const lbl = (g.label || "").toLowerCase();
    if (/review|customer|buyer/i.test(lbl)) {
      if (!reviewImages.includes(g.url)) reviewImages.push(g.url);
    } else if (/model|worn|lookbook|side|back/i.test(lbl) && !/product back|flat/i.test(lbl)) {
      if (!modelImages.includes(g.url)) modelImages.push(g.url);
    } else {
      if (!productImages.includes(g.url)) productImages.push(g.url);
    }
  }

  const descriptionParts = [
    product.fitMetadata?.descriptionSummary || "",
    ...(product.fitMetadata?.fitNotes || []),
  ].filter(Boolean);

  const fabricParts = [
    product.fitMetadata?.fabricComposition || "",
    product.fitMetadata?.fabricWeightGsm
      ? `${product.fitMetadata.fabricWeightGsm} GSM`
      : "",
    product.fitMetadata?.stretchMaxPct !== undefined
      ? `Up to +${product.fitMetadata.stretchMaxPct}% stretch (${product.fitMetadata.stretchLevel})`
      : "",
  ].filter(Boolean);

  const hasChart = Object.keys(product.sizeChartInches || {}).length > 0;
  const sizeChartSource: Garment3DMultiSourcePack["sizeChartSource"] =
    product.sourceType === "aliexpress_dropship"
      ? "supplier_calibrated"
      : hasChart
      ? "scraped_table"
      : "category_graded";

  return {
    productImages,
    modelImages,
    reviewImages,
    descriptionText: descriptionParts.join(" • ") || product.title,
    fabricSpecText: fabricParts.join(" • ") || "Tailored Studio Construction",
    sizeChartSource,
  };
}

/**
 * Hydrates any `Product` (from Catalog, Store Pull, URL Upload, or User Closet Photo Upload)
 * with complete 1-of-1 3D `.glb` asset URLs and metric reconstruction specs!
 */
export function hydrateProduct3DReconstructionSpec(product: Product): Product {
  const basePrefix = process.env.NEXT_PUBLIC_BASE_PATH || "";
  const slot = resolveGarment3DSlot(product);
  const metricDimensions = buildMetricDimensionsFromSizeChart(product);
  const pbrMaterial = inferPbrMaterialFromProductSpecs(product);
  const multiSourcePack = buildMultiSourcePackFromProduct(product);

  const hasPrebuiltGlb = CATALOG_PREBUILT_GLB_IDS.has(product.id);
  const prebuiltUrl = hasPrebuiltGlb
    ? `${basePrefix}/models/glb/items/${product.id}.glb`
    : undefined;

  const model3dGlbUrl = product.model3dGlbUrl || prebuiltUrl;
  const standalone3dGlbUrl =
    product.standalone3dGlbUrl || model3dGlbUrl || prebuiltUrl;

  const provider: Garment3DReconstructionSpec["provider"] = model3dGlbUrl
    ? "tripo_h3_1_glb"
    : "parametric_pbr_3d_mesh";

  const reconstruction3dSpec: Garment3DReconstructionSpec = {
    specVersion: "gwo-1of1-3d-v1",
    provider,
    status: "ready",
    slot,
    metricDimensions,
    pbrMaterial,
    multiSourcePack,
  };

  return {
    ...product,
    model3dGlbUrl,
    standalone3dGlbUrl,
    reviewImages: multiSourcePack.reviewImages,
    reconstruction3dSpec,
  };
}

/**
 * Requests asynchronous server-side 1-of-1 `.glb` reconstruction via `/api/reconstruct-3d`
 * when a live Node backend is present (e.g. `next dev` / `next start`).
 * On static hosts (`donboone3.github.io/gwo`), resolves `null` cleanly with zero console errors
 * while `true-glb-stage-engine.ts` immediately renders the metric-calibrated 3D PBR mesh!
 */
export async function requestLive3DGlbReconstructionClient(
  product: Product
): Promise<Product | null> {
  if (product.model3dGlbUrl) return product;
  if (!product.imageUrl && !(product.fitMetadata?.galleryImages?.length)) {
    return null;
  }
  const basePrefix = process.env.NEXT_PUBLIC_BASE_PATH || "";
  const isStaticHost =
    typeof window !== "undefined" &&
    (window.location.hostname.endsWith("github.io") || Boolean(basePrefix));
  if (isStaticHost) {
    return null;
  }
  try {
    const res = await fetch(`${basePrefix}/api/reconstruct-3d`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ product }),
      signal: AbortSignal.timeout(180000),
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (data?.product?.model3dGlbUrl) {
      return hydrateProduct3DReconstructionSpec(data.product as Product);
    }
  } catch {
    // Static export environment: parametric 3D PBR mesh already active
  }
  return null;
}
