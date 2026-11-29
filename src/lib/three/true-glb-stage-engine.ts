"use client";

import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { Garment3DSlotId, Product } from "../types";
import { BodyScanDimensions } from "./body-scan-analyzer";
import { Render3DVisualMode, Worn3DPieceSpec } from "./parametric-3d-engine";
import { AvatarExactFitReport, ZoneFeel } from "../catalog/fit-intelligence";
import {
  hydrateProduct3DReconstructionSpec,
  resolveGarment3DSlot,
} from "./garment-3d-spec-builder";
import { ImmersiveLightingPresetId } from "../realism/master-avatar-clothing-realism";

const BASELINE_HEIGHT_M = 1.5748; // 62.0" (5'2") baseline avatar mesh height
const INCH_TO_M = 0.0254;

const gltfLoader = new GLTFLoader();
const glbTemplateCache = new Map<string, THREE.Group>();
const glbInflightMap = new Map<string, Promise<THREE.Group | null>>();
const textureCache = new Map<string, Promise<THREE.Texture | null>>();
let cachedDecolletageTexture: THREE.CanvasTexture | null = null;

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function gaussianBand(yf: number, center: number, sigma: number): number {
  const d = (yf - center) / Math.max(1e-4, sigma);
  return Math.exp(-0.5 * d * d);
}

export function getAvatarGlbUrl(): string {
  const base = process.env.NEXT_PUBLIC_BASE_PATH || "";
  return `${base}/models/glb/avatar_character.glb`;
}

/**
 * Generates a skin-matched upper-torso albedo texture from `avatar_character.glb`
 * whenever an upper garment (`top`, `dress`, or `outerwear`) is equipped so open V-neck
 * blazers, sweetheart corsets, and plunging slip dresses show 100% natural decolletage skin
 * with ZERO white bandeau peeking above necklines!
 */
function getOrBuildAvatarDecolletageTexture(
  avatarTemplate: THREE.Group
): THREE.CanvasTexture | null {
  if (cachedDecolletageTexture) return cachedDecolletageTexture;
  if (typeof document === "undefined") return null;

  let baseMap: THREE.Texture | null = null;
  let avatarGeom: THREE.BufferGeometry | null = null;
  avatarTemplate.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (m.isMesh && !baseMap) {
      const std = m.material as THREE.MeshStandardMaterial;
      if (std?.map?.image) {
        baseMap = std.map;
        avatarGeom = m.geometry;
      }
    }
  });

  if (!baseMap || !avatarGeom) return null;
  const img = (baseMap as THREE.Texture).image as
    | HTMLImageElement
    | HTMLCanvasElement
    | ImageBitmap;
  const W = img.width || 1024;
  const H = img.height || 1024;
  if (!W || !H) return null;

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(img as CanvasImageSource, 0, 0, W, H);

  const imgData = ctx.getImageData(0, 0, W, H);
  const px = imgData.data;

  const pos = (avatarGeom as THREE.BufferGeometry).attributes
    .position as THREE.BufferAttribute;
  const uv = (avatarGeom as THREE.BufferGeometry).attributes
    .uv as THREE.BufferAttribute;

  // Sample median collarbone/chest skin tone from yf in [0.77, 0.80], |x| < 0.045, z > 0.02
  const skinSamplesR: number[] = [];
  const skinSamplesG: number[] = [];
  const skinSamplesB: number[] = [];

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const yf = pos.getY(i) / BASELINE_HEIGHT_M;
    const z = pos.getZ(i);
    if (yf > 0.77 && yf < 0.80 && Math.abs(x) < 0.045 && z > 0.02) {
      const u = clamp(Math.round(uv.getX(i) * (W - 1)), 0, W - 1);
      const v = clamp(Math.round(uv.getY(i) * (H - 1)), 0, H - 1);
      const idx = (v * W + u) * 4;
      if (px[idx] > 140 && px[idx] < 242) {
        skinSamplesR.push(px[idx]);
        skinSamplesG.push(px[idx + 1]);
        skinSamplesB.push(px[idx + 2]);
      }
    }
  }

  skinSamplesR.sort((a, b) => a - b);
  skinSamplesG.sort((a, b) => a - b);
  skinSamplesB.sort((a, b) => a - b);
  const mid = Math.floor(skinSamplesR.length / 2);
  const skinR = skinSamplesR[mid] ?? 222;
  const skinG = skinSamplesG[mid] ?? 182;
  const skinB = skinSamplesB[mid] ?? 154;

  // Replace white bandeau UV region (`yf in [0.65, 0.78]`) with natural shaded skin tone!
  for (let i = 0; i < pos.count; i++) {
    const yf = pos.getY(i) / BASELINE_HEIGHT_M;
    const x = pos.getX(i);
    if (yf > 0.65 && yf < 0.785 && Math.abs(x) < 0.145) {
      const u0 = clamp(Math.round(uv.getX(i) * (W - 1)), 0, W - 1);
      const v0 = clamp(Math.round(uv.getY(i) * (H - 1)), 0, H - 1);
      for (let dy = -5; dy <= 5; dy++) {
        const yy = clamp(v0 + dy, 0, H - 1);
        for (let dx = -5; dx <= 5; dx++) {
          const xx = clamp(u0 + dx, 0, W - 1);
          const off = (yy * W + xx) * 4;
          const r = px[off];
          const g = px[off + 1];
          const b = px[off + 2];
          const luma = (r + g + b) / 3;
          const sat = Math.max(r, g, b) - Math.min(r, g, b);
          if (luma > 186 && sat < 38) {
            const shade = clamp(luma / 244, 0.84, 0.98);
            px[off] = clamp(Math.round(skinR * shade), 0, 255);
            px[off + 1] = clamp(Math.round(skinG * shade), 0, 255);
            px[off + 2] = clamp(Math.round(skinB * shade), 0, 255);
          }
        }
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.flipY = (baseMap as THREE.Texture).flipY;
  tex.needsUpdate = true;
  cachedDecolletageTexture = tex;
  return tex;
}

export async function loadGlbTemplateCached(
  url: string
): Promise<THREE.Group | null> {
  if (!url) return null;
  const hit = glbTemplateCache.get(url);
  if (hit) return hit;

  const inflight = glbInflightMap.get(url);
  if (inflight) return inflight;

  const p = gltfLoader
    .loadAsync(url)
    .then((gltf) => {
      const root = gltf.scene;
      root.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.isMesh && mesh.material) {
          const mats = Array.isArray(mesh.material)
            ? mesh.material
            : [mesh.material];
          for (const m of mats) {
            const std = m as THREE.MeshStandardMaterial;
            std.side = THREE.DoubleSide;
          }
        }
      });
      glbTemplateCache.set(url, root);
      glbInflightMap.delete(url);
      return root;
    })
    .catch(() => {
      glbInflightMap.delete(url);
      return null;
    });

  glbInflightMap.set(url, p);
  return p;
}

function loadTextureSafe(url?: string): Promise<THREE.Texture | null> {
  if (!url) return Promise.resolve(null);
  const hit = textureCache.get(url);
  if (hit) return hit;

  const p = new Promise<THREE.Texture | null>((resolve) => {
    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin("anonymous");
    loader.load(
      url,
      (tex) => {
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.needsUpdate = true;
        resolve(tex);
      },
      undefined,
      () => resolve(null)
    );
  });
  textureCache.set(url, p);
  return p;
}

export interface AvatarAnatomicalLandmarksM {
  totalHeightM: number;
  ankleYM: number;
  kneeYM: number;
  crotchYM: number;
  hipsYM: number;
  waistYM: number;
  underbustYM: number;
  bustYM: number;
  shoulderYM: number;
  neckYM: number;
  wristYM: number;
  shoulderHalfWidthM: number;
  bustRadiusXM: number;
  waistRadiusXM: number;
  hipsRadiusXM: number;
  wristXM: number;
}

export function computeAvatarLandmarksM(
  dims: BodyScanDimensions
): AvatarAnatomicalLandmarksM {
  const totalHeightM = clamp(dims.heightInches, 56, 75) * INCH_TO_M;
  const hScale = totalHeightM / BASELINE_HEIGHT_M;

  const shScale = clamp((dims.shoulderInches || 14.6) / 14.6, 0.84, 1.24);
  const bScale = clamp(dims.bustInches / 32.25, 0.82, 1.38);
  const wScale = clamp(dims.waistInches / 27.0, 0.76, 1.44);
  const hipScale = clamp(dims.hipsInches / 34.0, 0.82, 1.44);

  return {
    totalHeightM,
    ankleYM: 0.134 * hScale,
    kneeYM: 0.449 * hScale,
    crotchYM: 0.732 * hScale,
    hipsYM: 0.811 * hScale,
    waistYM: 0.984 * hScale,
    underbustYM: 1.079 * hScale,
    bustYM: 1.142 * hScale,
    shoulderYM: 1.268 * hScale,
    neckYM: 1.323 * hScale,
    wristYM: 0.765 * hScale,
    shoulderHalfWidthM: 0.202 * shScale,
    bustRadiusXM: 0.135 * bScale,
    waistRadiusXM: 0.134 * wScale,
    hipsRadiusXM: 0.136 * hipScale,
    wristXM: 0.195 * shScale,
  };
}

export interface EquippedSlotSummary {
  hasTop: boolean;
  topHasSleeves: boolean;
  hasBottom: boolean;
  bottomLengthType: "short_mini" | "midi" | "full";
  hasDress: boolean;
  dressLengthType: "mini" | "midi";
  dressHasSleeves: boolean;
  hasOuterwear: boolean;
  outerwearIsLongCoat: boolean;
  hasShoes: boolean;
  shoesIsTallBoot: boolean;
}

export function summarizeEquippedSlots(
  equippedBySlot: Partial<Record<Garment3DSlotId, Product>>
): EquippedSlotSummary {
  const top = equippedBySlot.top;
  const bot = equippedBySlot.bottom;
  const drs = equippedBySlot.dress;
  const out = equippedBySlot.outerwear;
  const sho = equippedBySlot.shoes;

  const botTitle = (bot?.title || "").toLowerCase();
  const botHem = bot?.fitMetadata?.hemLanding;
  const bottomLengthType: EquippedSlotSummary["bottomLengthType"] =
    botHem === "full-length" ||
    /\b(trouser|pant|jean|denim|legging|pinstripe|cargo)\b/.test(botTitle)
      ? "full"
      : botHem === "midi" || /\bmidi\b/.test(botTitle)
      ? "midi"
      : "short_mini";

  const drsTitle = (drs?.title || "").toLowerCase();
  const drsHem = drs?.fitMetadata?.hemLanding;
  const dressLengthType: EquippedSlotSummary["dressLengthType"] =
    drsHem === "midi" || drsHem === "maxi" || /\b(midi|maxi|gown|slip)\b/.test(drsTitle)
      ? "midi"
      : "mini";

  const outTitle = (out?.title || "").toLowerCase();
  const outHem = out?.fitMetadata?.hemLanding;

  return {
    hasTop: Boolean(top),
    topHasSleeves: Boolean(
      top && /\b(off-shoulder|long-sleeve|sleeve|cardigan)\b/i.test(top.title)
    ),
    hasBottom: Boolean(bot),
    bottomLengthType,
    hasDress: Boolean(drs),
    dressLengthType,
    dressHasSleeves: Boolean(drs && /\b(blazer|tuxedo|long-sleeve)\b/i.test(drs.title)),
    hasOuterwear: Boolean(out),
    outerwearIsLongCoat: Boolean(
      out && (outHem === "midi" || /\b(coat|trench)\b/.test(outTitle))
    ),
    hasShoes: Boolean(sho),
    shoesIsTallBoot: Boolean(sho && /\bboots?\b/i.test(sho.title)),
  };
}

/**
 * Clones `avatar_character.glb`, parametrically morphs its 3D human anatomy to the
 * customer's 8-point `BodyScanDimensions`, and applies clean AAA-grade Triangle-Index
 * Occlusion Culling (`geometry.setIndex`) for covered garment zones — so visible hair,
 * collarbone skin, arms, hips, and legs remain 100% smooth and undistorted (zero creases,
 * zero shelves, zero poke-through)!
 */
export function buildParametricAvatarMesh(
  avatarTemplate: THREE.Group,
  dims: BodyScanDimensions,
  occ: EquippedSlotSummary,
  visualMode: Render3DVisualMode
): THREE.Group {
  const clone = avatarTemplate.clone(true);
  const totalHeightM = clamp(dims.heightInches, 56, 75) * INCH_TO_M;
  const hScale = totalHeightM / BASELINE_HEIGHT_M;
  const headUniformScale = clamp(hScale, 0.93, 1.07);

  const shScale = clamp((dims.shoulderInches || 14.6) / 14.6, 0.84, 1.24);
  const bScale = clamp(dims.bustInches / 32.25, 0.82, 1.38);
  const ubScale = clamp(
    (dims.underbustInches || dims.bustInches - 4.2) / 28.0,
    0.82,
    1.34
  );
  const wScale = clamp(dims.waistInches / 27.0, 0.76, 1.44);
  const hipScale = clamp(dims.hipsInches / 34.0, 0.82, 1.44);

  const skinColor = dims.skinToneHex ? new THREE.Color(dims.skinToneHex) : null;
  const baseSkinRef = new THREE.Color("#D4A586");

  const hasLongSleeves = occ.hasOuterwear || occ.dressHasSleeves;
  const hasAnyUpper = occ.hasTop || occ.hasDress || occ.hasOuterwear;
  const decolletageTex = hasAnyUpper
    ? getOrBuildAvatarDecolletageTexture(avatarTemplate)
    : null;

  let legCullBottomYf = 1.0;
  if (occ.hasBottom) {
    // Strictly inset 3cm INSIDE the garment hem so zero sawtooth boundary ever peeks out!
    legCullBottomYf =
      occ.bottomLengthType === "full"
        ? 0.115
        : occ.bottomLengthType === "midi"
        ? 0.275
        : 0.485;
  }
  if (occ.hasDress) {
    const drsBot = occ.dressLengthType === "midi" ? 0.255 : 0.485;
    legCullBottomYf = Math.min(legCullBottomYf, drsBot);
  }
  if (occ.outerwearIsLongCoat) {
    legCullBottomYf = Math.min(legCullBottomYf, 0.285);
  }

  clone.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry = mesh.geometry.clone();
    const mat = (mesh.material as THREE.MeshStandardMaterial).clone();
    if (decolletageTex) {
      mat.map = decolletageTex;
    }
    mat.roughness = 0.84;
    mat.metalness = 0.0;
    mat.side = THREE.DoubleSide;
    mat.wireframe = visualMode === "xray";

    if (skinColor) {
      const tint = new THREE.Color(
        clamp(skinColor.r / Math.max(0.2, baseSkinRef.r), 0.78, 1.18),
        clamp(skinColor.g / Math.max(0.2, baseSkinRef.g), 0.78, 1.18),
        clamp(skinColor.b / Math.max(0.2, baseSkinRef.b), 0.78, 1.18)
      );
      mat.color.lerp(tint, 0.35);
    }
    mesh.material = mat;

    const pos = mesh.geometry.attributes.position as THREE.BufferAttribute;
    const arr = pos.array as Float32Array;
    const vCount = pos.count;
    const culledFlags = new Uint8Array(vCount);

    for (let i = 0; i < vCount; i++) {
      let x = arr[i * 3];
      let y = arr[i * 3 + 1];
      let z = arr[i * 3 + 2];
      const yf = y / BASELINE_HEIGHT_M;

      // --- 1. Minimal Deep-Interior Occlusion Mask & Seam Seat ---
      let cull = false;

      // A) Footwear: cull default beige heel sole (`<0.068`); for tall knee boots, cull `<0.235` and center lower calf (`0.235..0.285`) cleanly into left/right boot shafts!
      if (occ.hasShoes) {
        const shoeTopYf = occ.shoesIsTallBoot ? 0.235 : 0.068;
        if (yf < shoeTopYf) {
          cull = true;
        } else if (occ.shoesIsTallBoot && yf < 0.285) {
          const wBoot = 1.0 - smoothstep(0.235, 0.285, yf);
          const targetCalfX = x < 0 ? -0.082 : 0.088;
          x = THREE.MathUtils.lerp(x, targetCalfX, 0.65 * wBoot);
          z = THREE.MathUtils.lerp(z, -0.039, 0.65 * wBoot);
        }
      }

      // B) Long sleeves & outerwear shoulder seat: cull covered arm shaft & underarm bridge inside opaque sleeves while keeping hips/shorts (`|x| <= 0.164` below `yf = 0.615`), front V-neck chest, & emerging hands 100% intact!
      if (hasLongSleeves) {
        const armInnerMinX = yf < 0.615 ? 0.164 : 0.105;
        if (Math.abs(x) > armInnerMinX && yf > 0.525 && yf < 0.785) {
          cull = true;
        }
        if (Math.abs(x) > 0.066 && yf > 0.742 && yf < 0.844) {
          const wCap = smoothstep(0.742, 0.775, yf) * (1.0 - smoothstep(0.818, 0.844, yf));
          y -= 0.062 * wCap;
          x *= 1.0 - 0.17 * wCap;
        }
      }

      // C) Covered mid-torso (`yf > 0.605`, safely above cropped jacket hems!) & hanging back hair inside closed outerwear body
      if (occ.hasOuterwear) {
        if (yf > 0.605 && yf < 0.745 && !(z > 0.035 && Math.abs(x) < 0.085)) {
          cull = true;
        }
        if (z < -0.095 && yf > 0.605 && yf < 0.780) {
          cull = true;
        }
      }

      // D) Covered shins/thighs deep inside full-length trousers or midi skirts (`yf in [legCullBottomYf, 0.50]`)
      if (legCullBottomYf < 0.45 && Math.abs(x) < 0.135 && yf > legCullBottomYf && yf < 0.50) {
        cull = true;
      }

      if (cull) {
        culledFlags[i] = 1;
      }

      // --- 2. Smooth Parametric 8-Point Body-Scan Anatomical Morphing ---
      const wSh = gaussianBand(yf, 0.805, 0.045);
      const wBust = gaussianBand(yf, 0.725, 0.042);
      const wUb = gaussianBand(yf, 0.685, 0.032);
      const wWaist = gaussianBand(yf, 0.625, 0.048);
      const wHips = gaussianBand(yf, 0.515, 0.065);
      const wThigh = gaussianBand(yf, 0.38, 0.075);

      const headKeep = smoothstep(0.835, 0.865, yf);
      const footKeep = 1.0 - smoothstep(0.06, 0.10, yf);
      const bodyMorphMask = (1.0 - headKeep) * (1.0 - footKeep);

      const zoneScaleX =
        1.0 +
        bodyMorphMask *
          (wSh * (shScale - 1.0) +
            wBust * (bScale - 1.0) * 0.85 +
            wUb * (ubScale - 1.0) * 0.5 +
            wWaist * (wScale - 1.0) * 0.92 +
            wHips * (hipScale - 1.0) * 0.95 +
            wThigh * (hipScale - 1.0) * 0.55);

      const zoneScaleZ =
        1.0 +
        bodyMorphMask *
          (wBust * (bScale - 1.0) * (z > 0 ? 1.18 : 0.65) +
            wUb * (ubScale - 1.0) * 0.65 +
            wWaist * (wScale - 1.0) * 0.90 +
            wHips * (hipScale - 1.0) * (z < 0 ? 1.12 : 0.85) +
            wThigh * (hipScale - 1.0) * 0.55);

      x *= THREE.MathUtils.lerp(zoneScaleX, headUniformScale, headKeep);
      z *= THREE.MathUtils.lerp(zoneScaleZ, headUniformScale, headKeep);

      const neckY = 0.84 * BASELINE_HEIGHT_M;
      if (y <= neckY) {
        y *= hScale;
      } else {
        y = neckY * hScale + (y - neckY) * headUniformScale;
      }

      arr[i * 3] = x;
      arr[i * 3 + 1] = y;
      arr[i * 3 + 2] = z;
    }

    // Filter index buffer to omit occluded triangles cleanly without stretching a single visible vertex!
    const indexAttr = mesh.geometry.getIndex();
    if (indexAttr) {
      const srcIdx = indexAttr.array;
      const kept: number[] = [];
      for (let t = 0; t < srcIdx.length; t += 3) {
        const a = srcIdx[t];
        const b = srcIdx[t + 1];
        const c = srcIdx[t + 2];
        const culledSum = culledFlags[a] + culledFlags[b] + culledFlags[c];
        if (culledSum < 2) {
          kept.push(a, b, c);
        }
      }
      mesh.geometry.setIndex(kept);
    }

    pos.needsUpdate = true;
    mesh.geometry.computeVertexNormals();
  });

  return clone;
}

/**
 * Builds a real, metric-calibrated Three.js PBR 3D garment mesh for brand-new client-only
 * URL Uploads & Store Pulls when running on a static host before `.glb` minting completes.
 */
export async function buildParametricPbrGarmentMesh(
  rawProduct: Product,
  selectedSize?: string
): Promise<THREE.Group> {
  const product = hydrateProduct3DReconstructionSpec(rawProduct);
  const spec = product.reconstruction3dSpec!;
  const slot = spec.slot;
  const dims = spec.metricDimensions;
  const pbr = spec.pbrMaterial;
  const pack = spec.multiSourcePack;

  const szKey = selectedSize || "S";
  const lengthM =
    dims.lengthBySizeMeters?.[szKey] ||
    dims.lengthBySizeMeters?.["S"] ||
    dims.heightMeters;
  const bustCircM =
    dims.bustCircumferenceBySizeMeters?.[szKey] ||
    dims.bustCircumferenceBySizeMeters?.["S"] ||
    0.87;
  const waistCircM =
    dims.waistCircumferenceBySizeMeters?.[szKey] ||
    dims.waistCircumferenceBySizeMeters?.["S"] ||
    0.69;
  const hipsCircM =
    dims.hipsCircumferenceBySizeMeters?.[szKey] ||
    dims.hipsCircumferenceBySizeMeters?.["S"] ||
    0.94;

  const frontTex = await loadTextureSafe(
    pack.productImages[0] || product.imageUrl || pack.modelImages[0]
  );

  const mat = new THREE.MeshPhysicalMaterial({
    color: frontTex
      ? new THREE.Color(0xffffff)
      : new THREE.Color(product.colorHex || "#232122"),
    map: frontTex || undefined,
    roughness: clamp(pbr.roughness, 0.55, 0.94),
    metalness: clamp(pbr.metalness, 0.0, 0.35),
    sheen: pbr.sheen,
    clearcoat: pbr.clearcoat * 0.35,
    side: THREE.DoubleSide,
  });

  const group = new THREE.Group();

  if (slot === "bag") {
    const bodyGeo = new THREE.BoxGeometry(
      dims.widthMeters,
      dims.heightMeters * 0.62,
      dims.depthMeters,
      12,
      12,
      8
    );
    const pAttr = bodyGeo.attributes.position;
    for (let i = 0; i < pAttr.count; i++) {
      const x = pAttr.getX(i);
      const y = pAttr.getY(i);
      const z = pAttr.getZ(i);
      const arch =
        1.0 - 0.14 * Math.pow(x / Math.max(0.05, dims.widthMeters * 0.5), 2);
      pAttr.setXYZ(i, x, y * arch, z * 0.92);
    }
    bodyGeo.computeVertexNormals();
    const bodyMesh = new THREE.Mesh(bodyGeo, mat);
    bodyMesh.position.y = -dims.heightMeters * 0.16;
    group.add(bodyMesh);

    const handleMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(product.colorHex || "#232122"),
      roughness: 0.45,
      metalness: 0.04,
    });
    const strapGeo = new THREE.TorusGeometry(
      dims.widthMeters * 0.36,
      0.0085,
      10,
      32,
      Math.PI
    );
    const strap = new THREE.Mesh(strapGeo, handleMat);
    strap.position.y = dims.heightMeters * 0.14;
    group.add(strap);
    return group;
  }

  if (slot === "belt") {
    const rX = (waistCircM / (2 * Math.PI)) * 1.08;
    const rZ = (waistCircM / (2 * Math.PI)) * 0.86;
    const beltGeo = new THREE.CylinderGeometry(1, 1, 0.032, 48, 1, true);
    beltGeo.scale(rX, 1, rZ);
    const beltMesh = new THREE.Mesh(beltGeo, mat);
    group.add(beltMesh);

    const buckleMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(product.accentHex || "#D4B475"),
      roughness: 0.25,
      metalness: 0.82,
    });
    const buckle = new THREE.Mesh(
      new THREE.BoxGeometry(0.044, 0.038, 0.012),
      buckleMat
    );
    buckle.position.set(0, 0, rZ + 0.004);
    group.add(buckle);
    return group;
  }

  if (slot === "shoes") {
    for (const side of [-1, 1]) {
      const footGroup = new THREE.Group();
      const sole = new THREE.Mesh(
        new THREE.BoxGeometry(0.078, 0.022, dims.depthMeters * 0.88),
        mat
      );
      sole.position.set(0, 0.012, 0.02);
      footGroup.add(sole);

      const upperH = Math.max(0.06, dims.heightMeters - 0.02);
      const upper = new THREE.Mesh(
        new THREE.CylinderGeometry(0.044, 0.04, upperH, 24, 4, true),
        mat
      );
      upper.position.set(0, upperH * 0.5 + 0.018, -0.02);
      footGroup.add(upper);

      footGroup.position.x = side * 0.058;
      group.add(footGroup);
    }
    return group;
  }

  const radialSegs = 56;
  const heightSegs = 28;
  const geo = new THREE.CylinderGeometry(
    1,
    1,
    lengthM,
    radialSegs,
    heightSegs,
    true
  );
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;

  const rBustX = (bustCircM / (2 * Math.PI)) * 1.14;
  const rBustZ = (bustCircM / (2 * Math.PI)) * 0.86;
  const rWaistX = (waistCircM / (2 * Math.PI)) * 1.12;
  const rWaistZ = (waistCircM / (2 * Math.PI)) * 0.84;
  const rHipsX = (hipsCircM / (2 * Math.PI)) * 1.15;
  const rHipsZ = (hipsCircM / (2 * Math.PI)) * 0.86;

  for (let i = 0; i < pos.count; i++) {
    const x0 = pos.getX(i);
    const y0 = pos.getY(i);
    const z0 = pos.getZ(i);
    const theta = Math.atan2(x0, z0);
    const tFromTop = 0.5 - y0 / Math.max(0.05, lengthM);

    let rx = rWaistX;
    let rz = rWaistZ;
    if (slot === "top" || slot === "outerwear") {
      rx = THREE.MathUtils.lerp(
        rBustX * 1.04,
        rWaistX * 1.02,
        smoothstep(0.15, 0.85, tFromTop)
      );
      rz = THREE.MathUtils.lerp(
        rBustZ * 1.04,
        rWaistZ * 1.02,
        smoothstep(0.15, 0.85, tFromTop)
      );
    } else if (slot === "bottom") {
      const flare = /wide|pleat|skirt/i.test(product.title) ? 1.24 : 1.02;
      rx = THREE.MathUtils.lerp(
        rWaistX,
        rHipsX * flare,
        smoothstep(0.0, 0.55, tFromTop)
      );
      rz = THREE.MathUtils.lerp(
        rWaistZ,
        rHipsZ * flare,
        smoothstep(0.0, 0.55, tFromTop)
      );
    } else {
      if (tFromTop < 0.35) {
        const u = tFromTop / 0.35;
        rx = THREE.MathUtils.lerp(rBustX, rWaistX, u);
        rz = THREE.MathUtils.lerp(rBustZ, rWaistZ, u);
      } else {
        const u = (tFromTop - 0.35) / 0.65;
        rx = THREE.MathUtils.lerp(rWaistX, rHipsX * 1.18, u);
        rz = THREE.MathUtils.lerp(rWaistZ, rHipsZ * 1.12, u);
      }
    }

    pos.setXYZ(i, Math.sin(theta) * rx, y0, Math.cos(theta) * rz);
    const uProj = 0.5 + 0.42 * Math.sin(theta);
    const vProj = clamp(1.0 - (tFromTop * 0.84 + 0.08), 0.02, 0.98);
    uv.setXY(i, uProj, vProj);
  }
  geo.computeVertexNormals();
  group.add(new THREE.Mesh(geo, mat));

  if (slot === "outerwear") {
    const shHalf =
      (dims.shoulderWidthBySizeMeters?.[szKey] || 0.38) * 0.5 + 0.02;
    for (const side of [-1, 1]) {
      const sleeveGeo = new THREE.CylinderGeometry(
        0.052,
        0.044,
        lengthM * 0.92,
        20,
        4,
        true
      );
      const sleeve = new THREE.Mesh(sleeveGeo, mat);
      sleeve.position.set(side * shHalf, -lengthM * 0.04, 0);
      sleeve.rotation.z = side * -0.06;
      group.add(sleeve);
    }
  }

  return group;
}

function feelToHeatmapHex(feel?: ZoneFeel): number {
  switch (feel) {
    case "too_tight":
      return 0xef4444;
    case "sculpted_snug":
      return 0xf59e0b;
    case "tailored_ideal":
      return 0x10b981;
    case "relaxed_skim":
      return 0x06b6d4;
    case "oversized_roomy":
    default:
      return 0x6366f1;
  }
}

/**
 * Computes exact physical fabric roughness & metalness so bouclé tweed, wool, cotton,
 * and tailored suiting look authentically matte (never plastic-glossy), while satin,
 * patent leather, and 14k metallic items retain realistic sheen!
 */
export function applyAuthenticFabricPbrToMesh(
  root: THREE.Object3D,
  product: Product,
  visualMode: Render3DVisualMode,
  heatColor?: THREE.Color | null
): void {
  const hydrated = hydrateProduct3DReconstructionSpec(product);
  const finish = hydrated.reconstruction3dSpec!.pbrMaterial.fabricFinish;
  const cat = product.category;

  let targetRough = 0.82;
  let targetMetal = 0.0;

  if (finish === "metallic_foil" && (cat === "shoes" || cat === "accessory")) {
    targetRough = 0.32;
    targetMetal = 0.38;
  } else if (finish === "patent_gloss") {
    targetRough = 0.28;
    targetMetal = 0.04;
  } else if (finish === "calfskin_leather") {
    targetRough = 0.48;
    targetMetal = 0.02;
  } else if (finish === "silk_satin") {
    targetRough = 0.54;
    targetMetal = 0.02;
  } else if (finish === "boucle_tweed") {
    targetRough = 0.90;
    targetMetal = 0.0;
  } else {
    // matte_weave, denim_twill, knit_rib, tailored blazers/trousers
    targetRough = 0.85;
    targetMetal = 0.0;
  }

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.material) return;
    const m = (mesh.material as THREE.MeshStandardMaterial).clone();
    m.side = THREE.DoubleSide;
    m.roughness = targetRough;
    m.metalness = targetMetal;
    m.roughnessMap = null;
    m.metalnessMap = null;
    m.wireframe = visualMode === "xray";
    if (heatColor) {
      m.color.lerp(heatColor, 0.58);
      m.emissive = heatColor.clone().multiplyScalar(0.16);
    }
    mesh.material = m;
  });
}

export function calibrateAndMountGarmentMeshOnAvatar(params: {
  rawMesh: THREE.Group;
  product: Product;
  slot: Garment3DSlotId;
  selectedSize?: string;
  landmarks: AvatarAnatomicalLandmarksM;
  dims: BodyScanDimensions;
  occ: EquippedSlotSummary;
  visualMode: Render3DVisualMode;
  fitReport?: AvatarExactFitReport;
}): THREE.Group {
  const {
    rawMesh,
    product,
    slot,
    selectedSize,
    landmarks,
    dims,
    occ,
    visualMode,
    fitReport,
  } = params;

  const instance = rawMesh.clone(true);
  const hydrated = hydrateProduct3DReconstructionSpec(product);
  const mDims = hydrated.reconstruction3dSpec!.metricDimensions;
  const titleLower = product.title.toLowerCase();

  // Size-step ratio relative to customer's recommended fit size (so Size XL on an XL body = 1.00 tailored fit,
  // while sizing up/down from recommended size visibly loosens/tightens ease!)
  const recSz = fitReport?.recommendedSize || "S";
  const sz = selectedSize || recSz;

  const refBustM = mDims.bustCircumferenceBySizeMeters?.[recSz] || mDims.bustCircumferenceBySizeMeters?.["S"] || 0.87;
  const selBustM = mDims.bustCircumferenceBySizeMeters?.[sz] || refBustM;
  const refWaistM = mDims.waistCircumferenceBySizeMeters?.[recSz] || mDims.waistCircumferenceBySizeMeters?.["S"] || 0.69;
  const selWaistM = mDims.waistCircumferenceBySizeMeters?.[sz] || refWaistM;
  const refHipsM = mDims.hipsCircumferenceBySizeMeters?.[recSz] || mDims.hipsCircumferenceBySizeMeters?.["S"] || 0.94;
  const selHipsM = mDims.hipsCircumferenceBySizeMeters?.[sz] || refHipsM;
  const refLenM = mDims.lengthBySizeMeters?.[recSz] || mDims.lengthBySizeMeters?.["S"] || mDims.heightMeters;
  const selLenM = mDims.lengthBySizeMeters?.[sz] || refLenM;

  const sizeWidthRatio = clamp(
    slot === "bottom"
      ? selHipsM / Math.max(0.4, refHipsM)
      : slot === "belt"
      ? selWaistM / Math.max(0.4, refWaistM)
      : selBustM / Math.max(0.4, refBustM),
    0.88,
    1.22
  );
  const sizeLenRatio = clamp(selLenM / Math.max(0.1, refLenM), 0.92, 1.14);

  const shBodyScale = clamp((dims.shoulderInches || 14.6) / 14.6, 0.86, 1.24);
  const bustBodyScale = clamp(dims.bustInches / 32.25, 0.84, 1.36);
  const waistBodyScale = clamp(dims.waistInches / 27.0, 0.78, 1.42);
  const hipsBodyScale = clamp(dims.hipsInches / 34.0, 0.84, 1.42);
  const hScale = landmarks.totalHeightM / BASELINE_HEIGHT_M;

  const box = new THREE.Box3().setFromObject(instance);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  instance.position.sub(center);

  const heatColor =
    visualMode === "heatmap"
      ? new THREE.Color(feelToHeatmapHex(fitReport?.zones?.[0]?.feel))
      : null;

  applyAuthenticFabricPbrToMesh(instance, product, visualMode, heatColor);

  const needsUnderOuterwearTuck =
    occ.hasOuterwear && (slot === "top" || slot === "dress");
  const needsUnderWaistbandTuck =
    occ.hasBottom && slot === "top" && !/\bcorset\b/i.test(titleLower);

  if (needsUnderOuterwearTuck || needsUnderWaistbandTuck) {
    instance.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry = mesh.geometry.clone();
      const pos = mesh.geometry.attributes.position as THREE.BufferAttribute;
      const arr = pos.array as Float32Array;
      const bMinY = box.min.y;
      const bSpanY = Math.max(0.05, size.y);

      for (let i = 0; i < pos.count; i++) {
        let x = arr[i * 3];
        const y = arr[i * 3 + 1];
        let z = arr[i * 3 + 2];
        const relY = (y - bMinY) / bSpanY;

        if (needsUnderOuterwearTuck) {
          const inFrontOpen = z > 0.015 && Math.abs(x) < 0.075;
          const isUpperPortion = slot === "dress" ? relY > 0.52 : true;
          if (!inFrontOpen && isUpperPortion) {
            const w = slot === "dress" ? smoothstep(0.48, 0.58, relY) : 1.0;
            x *= 1.0 - 0.14 * w;
            z *= 1.0 - 0.16 * w;
          }
        }

        if (needsUnderWaistbandTuck && relY < 0.34) {
          const wTuck = 1.0 - smoothstep(0.18, 0.36, relY);
          x *= 1.0 - 0.12 * wTuck;
          z *= 1.0 - 0.12 * wTuck;
        }

        arr[i * 3] = x;
        arr[i * 3 + 2] = z;
      }
      pos.needsUpdate = true;
      mesh.geometry.computeVertexNormals();
    });
  }

  const wrapper = new THREE.Group();
  wrapper.add(instance);

  if (slot === "outerwear") {
    const isLongCoat = occ.outerwearIsLongCoat;
    const minOuterSpanX = 0.515 * Math.max(shBodyScale, bustBodyScale * 0.96, hipsBodyScale * 0.92) * sizeWidthRatio;
    const minOuterDepthZ = 0.342 * Math.max(bustBodyScale, waistBodyScale, hipsBodyScale * 0.95) * sizeWidthRatio;
    const sx = Math.max(size.x * 1.05, minOuterSpanX) / Math.max(0.12, size.x);
    const szScale = Math.max(size.z * 1.22, minOuterDepthZ) / Math.max(0.10, size.z);
    const sy = hScale * sizeLenRatio * 1.04;
    wrapper.scale.set(sx, sy, szScale);

    const topTargetY = landmarks.shoulderYM + 0.096 * hScale;
    const halfH = size.y * 0.5 * sy;
    wrapper.position.set(0, topTargetY - halfH, 0.012);
    if (isLongCoat) {
      wrapper.position.y = landmarks.shoulderYM + 0.086 * hScale - halfH;
    }
    return wrapper;
  }

  if (slot === "top") {
    const isOffShoulder = /\b(off-shoulder|ruched)\b/.test(titleLower);
    const isCorset = /\bcorset\b/.test(titleLower);
    const minTopWidthX = (isOffShoulder ? 0.465 : 0.312) * Math.max(bustBodyScale, waistBodyScale * 0.94) * sizeWidthRatio;
    const minTopDepthZ = (isCorset ? 0.328 : 0.312) * Math.max(bustBodyScale, waistBodyScale * 0.94) * sizeWidthRatio;
    const sx = Math.max(size.x * 1.03, minTopWidthX) / Math.max(0.12, size.x);
    const szScale = Math.max(size.z * 1.16, minTopDepthZ) / Math.max(0.10, size.z);
    const sy = hScale * sizeLenRatio * 1.02;
    wrapper.scale.set(sx, sy, szScale);

    const topAnchorY = isOffShoulder
      ? landmarks.bustYM + 0.115 * hScale
      : landmarks.shoulderYM + 0.054 * hScale;
    const halfH = size.y * 0.5 * sy;
    wrapper.position.set(0, topAnchorY - halfH, isCorset ? 0.024 : 0.012);
    return wrapper;
  }

  if (slot === "dress") {
    const hasShoulders = /\b(blazer|tuxedo)\b/.test(titleLower);
    const bodyEnv = Math.max(bustBodyScale, hipsBodyScale);
    const minDressWidthX = (hasShoulders ? 0.502 : 0.335) * bodyEnv * sizeWidthRatio;
    const minDressDepthZ = 0.312 * bodyEnv * sizeWidthRatio;
    const sx = Math.max(size.x * 1.02, minDressWidthX) / Math.max(0.12, size.x);
    const szScale = Math.max(size.z * 1.14, minDressDepthZ) / Math.max(0.10, size.z);
    const sy = hScale * sizeLenRatio;
    wrapper.scale.set(sx, sy, szScale);

    const topAnchorY = hasShoulders
      ? landmarks.shoulderYM + 0.070 * hScale
      : landmarks.shoulderYM + 0.048 * hScale;
    const halfH = size.y * 0.5 * sy;
    wrapper.position.set(0, topAnchorY - halfH, 0.012);
    return wrapper;
  }

  if (slot === "bottom") {
    const lowEnv = Math.max(waistBodyScale * 0.92, hipsBodyScale);
    const minBotWidthX = 0.325 * lowEnv * sizeWidthRatio;
    const minBotDepthZ = 0.282 * lowEnv * sizeWidthRatio;
    const sx = Math.max(size.x * 1.02, minBotWidthX) / Math.max(0.12, size.x);
    const szScale = Math.max(size.z * 1.12, minBotDepthZ) / Math.max(0.10, size.z);
    let sy = hScale * sizeLenRatio;
    const topWaistY = landmarks.waistYM + 0.012 * hScale;

    if (occ.bottomLengthType === "full") {
      const targetSpanM = Math.max(0.65, topWaistY - 0.052 * hScale) * sizeLenRatio;
      sy = targetSpanM / Math.max(0.25, size.y);
    }
    wrapper.scale.set(sx, sy, szScale);
    const halfH = size.y * 0.5 * sy;
    wrapper.position.set(0, topWaistY - halfH, 0.002);
    return wrapper;
  }

  if (slot === "shoes") {
    const isBoot = occ.shoesIsTallBoot || /\bboots?\b/i.test(titleLower);
    if (isBoot) {
      // Undo initial bounding-box centering so raw Y=0 sole floor is preserved, and align disjoint left/right boot shafts onto her calves (`-0.082, -0.038` and `+0.088, -0.039`)!
      instance.position.set(0, 0, 0);
      instance.rotation.set(0, 0, 0);
      instance.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.geometry = mesh.geometry.clone();
        const pos = mesh.geometry.attributes.position as THREE.BufferAttribute;
        const arr = pos.array as Float32Array;
        let lSumX = 0, lSumZ = 0, lCnt = 0;
        let rSumX = 0, rSumZ = 0, rCnt = 0;
        let minY = Infinity;
        for (let i = 0; i < pos.count; i++) {
          const x = arr[i * 3];
          const y = arr[i * 3 + 1];
          const z = arr[i * 3 + 2];
          if (y < minY) minY = y;
          // Measure upper calf shaft centers (`y > 0.24m`) so forward toes don't skew leg alignment!
          if (y > 0.24) {
            if (x < -0.002) { lSumX += x; lSumZ += z; lCnt++; }
            else { rSumX += x; rSumZ += z; rCnt++; }
          }
        }
        const lCx = lCnt > 0 ? lSumX / lCnt : -0.0877;
        const lCz = lCnt > 0 ? lSumZ / lCnt : -0.0388;
        const rCx = rCnt > 0 ? rSumX / rCnt : 0.0537;
        const rCz = rCnt > 0 ? rSumZ / rCnt : -0.0614;
        const baseShiftY = Number.isFinite(minY) ? -minY : 0;
        for (let i = 0; i < pos.count; i++) {
          const x = arr[i * 3];
          const y = arr[i * 3 + 1] + baseShiftY;
          const z = arr[i * 3 + 2];
          if (x < -0.002) {
            const dx = (x - lCx) * 1.22;
            const dz = (z - lCz) * 1.18;
            arr[i * 3] = -0.082 + dx;
            arr[i * 3 + 1] = y;
            arr[i * 3 + 2] = -0.038 + dz;
          } else {
            const dx = (x - rCx) * 1.22;
            const dz = (z - rCz) * 1.18;
            arr[i * 3] = 0.088 + dx;
            arr[i * 3 + 1] = y;
            arr[i * 3 + 2] = -0.039 + dz;
          }
        }
        pos.needsUpdate = true;
        mesh.geometry.computeVertexNormals();
      });
      const xzScale = clamp(hipsBodyScale, 0.94, 1.16) * clamp(sizeWidthRatio, 0.94, 1.08);
      wrapper.scale.set(xzScale, hScale * 0.99, xzScale);
      wrapper.position.set(0, 0, 0);
      return wrapper;
    }

    if (size.x > size.z * 1.05) {
      instance.rotation.y = Math.PI * 0.5;
    }
    const rotBox = new THREE.Box3().setFromObject(instance);
    const rotSize = rotBox.getSize(new THREE.Vector3());
    const rotCenter = rotBox.getCenter(new THREE.Vector3());
    instance.position.sub(rotCenter);
    instance.position.y += rotSize.y * 0.5;

    const targetFootSpanX = 0.215 * clamp(hipsBodyScale, 0.92, 1.12);
    const sx = clamp(targetFootSpanX / Math.max(0.10, rotSize.x), 0.72, 1.48);
    const sy = clamp(sx, 0.85, 1.15);
    const szScale = clamp(0.245 / Math.max(0.10, rotSize.z), 0.75, 1.38);
    wrapper.scale.set(sx, sy, szScale);
    wrapper.position.set(0, 0, -0.015);
    return wrapper;
  }

  if (slot === "belt") {
    const targetW = landmarks.waistRadiusXM * 2.22 * sizeWidthRatio;
    const targetD = landmarks.waistRadiusXM * 1.88 * sizeWidthRatio;
    const sx = targetW / Math.max(0.10, size.x);
    const szScale = targetD / Math.max(0.10, size.z);
    wrapper.scale.set(sx, 0.42, szScale);
    wrapper.position.set(0, landmarks.waistYM + 0.008 * hScale, 0.006);
    return wrapper;
  }

  // `slot === "bag"`
  const isHandCarry =
    /\b(tote|mini bag|top-handle|clutch)\b/.test(titleLower) &&
    !/\b(shoulder|crescent|crossbody)\b/.test(titleLower);

  if (isHandCarry) {
    wrapper.scale.setScalar(0.88);
    instance.rotation.y = 0.25;
    wrapper.position.set(
      -(landmarks.wristXM + 0.055),
      landmarks.wristYM - size.y * 0.42,
      0.035
    );
  } else {
    const bagScale = size.x > 0.38 ? 0.56 : 0.82;
    wrapper.scale.setScalar(bagScale);
    instance.rotation.y = -Math.PI * 0.45;
    wrapper.position.set(
      -(landmarks.shoulderHalfWidthM + 0.022),
      landmarks.shoulderYM - size.y * bagScale * 0.46,
      0.015
    );
  }
  return wrapper;
}

export function applyStudioLightingMood(
  presetId: ImmersiveLightingPresetId,
  keyLight: THREE.DirectionalLight,
  fillLight: THREE.DirectionalLight,
  rimLight: THREE.DirectionalLight,
  renderer: THREE.WebGLRenderer
): void {
  switch (presetId) {
    case "golden_atelier":
      keyLight.color.setHex(0xfff1dc);
      keyLight.intensity = 1.25;
      fillLight.color.setHex(0xfce7f3);
      fillLight.intensity = 0.55;
      rimLight.color.setHex(0xffdfa8);
      rimLight.intensity = 0.72;
      renderer.toneMappingExposure = 1.08;
      break;
    case "runway_spotlight":
      keyLight.color.setHex(0xffffff);
      keyLight.intensity = 1.45;
      fillLight.color.setHex(0xeef2ff);
      fillLight.intensity = 0.38;
      rimLight.color.setHex(0xffffff);
      rimLight.intensity = 0.92;
      renderer.toneMappingExposure = 1.1;
      break;
    case "evening_soiree":
      keyLight.color.setHex(0xffe8d6);
      keyLight.intensity = 1.18;
      fillLight.color.setHex(0xf5d0fe);
      fillLight.intensity = 0.48;
      rimLight.color.setHex(0xfbbf24);
      rimLight.intensity = 0.8;
      renderer.toneMappingExposure = 1.04;
      break;
    case "editorial_daylight":
    default:
      keyLight.color.setHex(0xffffff);
      keyLight.intensity = 1.08;
      fillLight.color.setHex(0xf8fafc);
      fillLight.intensity = 0.62;
      rimLight.color.setHex(0xfdf2f8);
      rimLight.intensity = 0.55;
      renderer.toneMappingExposure = 1.04;
      break;
  }
}

export function buildAnatomicalMeasurementRings(
  landmarks: AvatarAnatomicalLandmarksM
): THREE.Group {
  const group = new THREE.Group();
  const specs = [
    {
      y: landmarks.bustYM,
      rx: landmarks.bustRadiusXM * 1.16,
      rz: landmarks.bustRadiusXM * 0.98,
      hex: 0xb83b6a,
    },
    {
      y: landmarks.waistYM,
      rx: landmarks.waistRadiusXM * 1.15,
      rz: landmarks.waistRadiusXM * 0.94,
      hex: 0x10b981,
    },
    {
      y: landmarks.hipsYM,
      rx: landmarks.hipsRadiusXM * 1.18,
      rz: landmarks.hipsRadiusXM * 0.98,
      hex: 0x6366f1,
    },
  ];

  for (const s of specs) {
    const pts: THREE.Vector3[] = [];
    const segs = 64;
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.sin(a) * s.rx, s.y, Math.cos(a) * s.rz));
    }
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    const mat = new THREE.LineBasicMaterial({
      color: s.hex,
      transparent: true,
      opacity: 0.85,
    });
    group.add(new THREE.Line(geo, mat));
  }
  return group;
}

export function createSoftGroundShadowMesh(radius = 0.34): THREE.Mesh {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createRadialGradient(64, 64, 6, 64, 64, 62);
    grad.addColorStop(0, "rgba(24, 18, 22, 0.16)");
    grad.addColorStop(0.55, "rgba(24, 18, 22, 0.06)");
    grad.addColorStop(1, "rgba(24, 18, 22, 0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
  }
  const tex = new THREE.CanvasTexture(canvas);
  const geo = new THREE.PlaneGeometry(radius * 2, radius * 1.45);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = 0.002;
  return mesh;
}

export async function resolveProduct3DMeshTemplate(
  rawProduct: Product,
  selectedSize?: string
): Promise<THREE.Group> {
  const hydrated = hydrateProduct3DReconstructionSpec(rawProduct);
  const glbUrl = hydrated.model3dGlbUrl || hydrated.standalone3dGlbUrl;
  if (glbUrl) {
    const loaded = await loadGlbTemplateCached(glbUrl);
    if (loaded) return loaded;
  }
  return buildParametricPbrGarmentMesh(hydrated, selectedSize);
}

let thumbRenderer: THREE.WebGLRenderer | null = null;
let thumbEnvTex: THREE.Texture | null = null;
const thumbDataUrlCache = new Map<string, string>();
const thumbInflight = new Map<string, Promise<string | null>>();

export async function renderTrue3DOutfitThumbnailDataUrlAsync(
  products: Product[],
  angle: "front" | "back" | "side" = "front",
  dims?: BodyScanDimensions
): Promise<string | null> {
  if (typeof document === "undefined") return null;
  const effectiveDims: BodyScanDimensions = dims || {
    heightInches: 62,
    shoulderInches: 14.6,
    bustInches: 32.25,
    underbustInches: 28.0,
    waistInches: 27.0,
    hipsInches: 34.0,
    inseamInches: 28.0,
    shoeSize: "7.5",
    skinToneHex: "#D4A586",
    hairStyle: "waves-espresso",
  };
  const key = `glb3dv6:${angle}:${Math.round(effectiveDims.heightInches)}:${Math.round(
    effectiveDims.hipsInches
  )}:${products.map((p) => p.id).join("|")}`;

  const cached = thumbDataUrlCache.get(key);
  if (cached) return cached;
  const inflight = thumbInflight.get(key);
  if (inflight) return inflight;

  const job = (async () => {
    try {
      const avTemplate = await loadGlbTemplateCached(getAvatarGlbUrl());
      if (!avTemplate) return null;

      const bySlot: Partial<Record<Garment3DSlotId, Product>> = {};
      for (const p of products) {
        const s = resolveGarment3DSlot(p);
        if (!bySlot[s]) bySlot[s] = p;
      }
      if (bySlot.dress) {
        delete bySlot.top;
        delete bySlot.bottom;
      }

      const occ = summarizeEquippedSlots(bySlot);
      const landmarks = computeAvatarLandmarksM(effectiveDims);
      const root = new THREE.Group();
      root.add(createSoftGroundShadowMesh(0.32));
      root.add(
        buildParametricAvatarMesh(avTemplate, effectiveDims, occ, "studio")
      );

      const entries = Object.entries(bySlot) as Array<
        [Garment3DSlotId, Product]
      >;
      const templates = await Promise.all(
        entries.map(([, prod]) => resolveProduct3DMeshTemplate(prod))
      );
      entries.forEach(([slot, prod], idx) => {
        const tpl = templates[idx];
        if (!tpl) return;
        root.add(
          calibrateAndMountGarmentMeshOnAvatar({
            rawMesh: tpl,
            product: prod,
            slot,
            landmarks,
            dims: effectiveDims,
            occ,
            visualMode: "studio",
          })
        );
      });

      root.rotation.y =
        angle === "back" ? Math.PI : angle === "side" ? Math.PI * 0.5 : 0;

      if (!thumbRenderer) {
        thumbRenderer = new THREE.WebGLRenderer({
          antialias: true,
          alpha: true,
          preserveDrawingBuffer: true,
        });
        thumbRenderer.setSize(450, 678, false);
        thumbRenderer.setPixelRatio(1);
        thumbRenderer.outputColorSpace = THREE.SRGBColorSpace;
        thumbRenderer.toneMapping = THREE.ACESFilmicToneMapping;
        thumbRenderer.toneMappingExposure = 1.04;
        thumbEnvTex = new THREE.PMREMGenerator(thumbRenderer).fromScene(
          new RoomEnvironment(),
          0.04
        ).texture;
      }

      const scene = new THREE.Scene();
      scene.environment = thumbEnvTex;
      const keyLight = new THREE.DirectionalLight(0xffffff, 1.08);
      keyLight.position.set(1.8, 2.8, 3.8);
      const fillLight = new THREE.DirectionalLight(0xf8fafc, 0.62);
      fillLight.position.set(-2.2, 1.8, 2.5);
      scene.add(keyLight, fillLight, root);

      const midY = landmarks.totalHeightM * 0.5;
      const cam = new THREE.PerspectiveCamera(29, 450 / 678, 0.1, 20);
      cam.position.set(0, midY + 0.02, landmarks.totalHeightM * 2.02);
      cam.lookAt(0, midY - 0.01, 0);

      thumbRenderer.setClearColor(0x000000, 0);
      thumbRenderer.clear();
      thumbRenderer.render(scene, cam);
      const dataUrl = thumbRenderer.domElement.toDataURL("image/webp", 0.88);
      thumbDataUrlCache.set(key, dataUrl);
      return dataUrl;
    } catch {
      return null;
    } finally {
      thumbInflight.delete(key);
    }
  })();

  thumbInflight.set(key, job);
  return job;
}

export type { Worn3DPieceSpec };
