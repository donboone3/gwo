"use client";

import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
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

// Exact pixel layout constants matching our 2048x2048 Dual-Hemisphere Studio Avatar Atlas
const AVATAR_ATLAS_W = 2048;
const AVATAR_ATLAS_H = 2048;
const AVATAR_HALF_W = 1024;
const AVATAR_TOP_PAD = 64;
const AVATAR_SPAN_H_PX = 1920;

const gltfLoader = new GLTFLoader();
const glbTemplateCache = new Map<string, THREE.Group>();
const glbInflightMap = new Map<string, Promise<THREE.Group | null>>();
const textureCache = new Map<string, Promise<THREE.Texture | null>>();
const avatarCustomTexCache = new Map<string, THREE.CanvasTexture>();
const htmlImgCache = new Map<string, Promise<HTMLImageElement | null>>();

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

export function loadHtmlImageSafe(url?: string | null): Promise<HTMLImageElement | null> {
  if (!url || typeof Image === "undefined") return Promise.resolve(null);
  const hit = htmlImgCache.get(url);
  if (hit) return hit;

  const p = new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    if (!url.startsWith("data:") && !url.startsWith("blob:")) {
      img.crossOrigin = "anonymous";
    }
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
  htmlImgCache.set(url, p);
  return p;
}

/**
 * Photorealistic Studio Albedo + 3D Contour & Fabric Micro-Sheen Material.
 * Preserves 100% of true-to-life studio photography colors (zero grey IBL hair washout,
 * zero greenish-yellow tone-mapping shift!) while adding subtle view-space 3D curvature
 * shading and physically-motivated sheen on silk satin, patent, and calfskin leather.
 */
export function createPhotorealStudioMaterial(params: {
  map?: THREE.Texture | null;
  fallbackHex?: string;
  contourStrength?: number;
  sheenStrength?: number;
  shininess?: number;
  wireframe?: boolean;
  heatColor?: THREE.Color | null;
  alphaTest?: number;
  transparent?: boolean;
}): THREE.MeshBasicMaterial {
  const {
    map,
    fallbackHex = "#F4EFEA",
    contourStrength = 0.08,
    sheenStrength = 0.0,
    shininess = 28.0,
    wireframe = false,
    heatColor = null,
    alphaTest = 0,
    transparent = false,
  } = params;

  const mat = new THREE.MeshBasicMaterial({
    color: map ? new THREE.Color(0xffffff) : new THREE.Color(fallbackHex),
    map: map || undefined,
    side: THREE.DoubleSide,
    wireframe,
    alphaTest,
    transparent,
  });

  if (heatColor) {
    mat.color.lerp(heatColor, 0.52);
  }

  mat.customProgramCacheKey = () =>
    `gwo-photoreal-v2-${contourStrength.toFixed(2)}-${sheenStrength.toFixed(2)}-${shininess.toFixed(0)}`;

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uContour = { value: contourStrength };
    shader.uniforms.uSheen = { value: sheenStrength };
    shader.uniforms.uShininess = { value: shininess };

    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
varying vec3 vGwoViewNormal;`
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
vGwoViewNormal = normalize(normalMatrix * normal);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
varying vec3 vGwoViewNormal;
uniform float uContour;
uniform float uSheen;
uniform float uShininess;`
      )
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
vec3 nrm = normalize(vGwoViewNormal);
if (!gl_FrontFacing) nrm = -nrm;
float keyDot = clamp(dot(nrm, normalize(vec3(0.22, 0.34, 0.91))) * 0.5 + 0.5, 0.0, 1.0);
float rimVal = pow(1.0 - abs(nrm.z), 2.4);
float studioShade = mix(1.0 - uContour, 1.0 + uContour * 0.42, keyDot) + rimVal * (uContour * 0.25);
diffuseColor.rgb *= studioShade;
if (uSheen > 0.001) {
  float spec = pow(max(dot(nrm, normalize(vec3(0.16, 0.38, 0.91))), 0.0), uShininess);
  diffuseColor.rgb += vec3(spec * uSheen);
}`
      );
  };

  return mat;
}

function isDefaultAvatarSkinHex(skinHex?: string): boolean {
  if (!skinHex) return true;
  const clean = skinHex.trim().toUpperCase();
  return (
    clean === "#D4A586" ||
    clean === "#C69076" ||
    clean === "#C89578" ||
    clean === "#D19E82"
  );
}

/**
 * Builds the 2K photorealistic avatar texture for the current garment & customer state:
 * 1) Replaces upper cream bandeau with natural skin when `hasAnyUpper` is equipped (so V-necks & corsets show real skin!).
 * 2) Replaces lower cream bike-shorts with natural skin when `hasBottom || hasDress` is equipped.
 * 3) Seamlessly projects customer's uploaded selfie (`faceOvalImg`) onto her 3D face region & gently adapts skin melanin (NEVER touching dark hair or eyes!).
 */
function getOrBuildPhotorealAvatarTexture(params: {
  avatarTemplate: THREE.Group;
  hasAnyUpper: boolean;
  hasBottomOrDress: boolean;
  faceOvalUrl?: string | null;
  faceOvalImg?: HTMLImageElement | null;
  skinToneHex?: string;
}): THREE.Texture | null {
  const {
    avatarTemplate,
    hasAnyUpper,
    hasBottomOrDress,
    faceOvalUrl,
    faceOvalImg,
    skinToneHex,
  } = params;

  let baseMap: THREE.Texture | null = null;
  avatarTemplate.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (m.isMesh && !baseMap) {
      const std = m.material as THREE.MeshStandardMaterial;
      if (std?.map?.image) {
        baseMap = std.map;
      }
    }
  });

  if (!baseMap || typeof document === "undefined") return baseMap;

  const customSkinActive = Boolean(
    skinToneHex && (faceOvalUrl || !isDefaultAvatarSkinHex(skinToneHex))
  );
  if (!hasAnyUpper && !hasBottomOrDress && !faceOvalImg && !customSkinActive) {
    (baseMap as THREE.Texture).colorSpace = THREE.SRGBColorSpace;
    return baseMap;
  }

  const cacheKey = `${hasAnyUpper ? "U1" : "U0"}:${hasBottomOrDress ? "B1" : "B0"}:${
    faceOvalUrl ? faceOvalUrl.slice(-36) : "defaultFace"
  }:${customSkinActive ? skinToneHex : "baseSkin"}`;

  const cached = avatarCustomTexCache.get(cacheKey);
  if (cached) return cached;

  const img = (baseMap as THREE.Texture).image as
    | HTMLImageElement
    | HTMLCanvasElement
    | ImageBitmap;
  const W = img.width || AVATAR_ATLAS_W;
  const H = img.height || AVATAR_ATLAS_H;
  if (!W || !H) return baseMap;

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return baseMap;
  ctx.drawImage(img as CanvasImageSource, 0, 0, W, H);

  const imgData = ctx.getImageData(0, 0, W, H);
  const px = imgData.data;

  const scaleY = H / AVATAR_ATLAS_H;
  const topPad = AVATAR_TOP_PAD * scaleY;
  const spanHPx = AVATAR_SPAN_H_PX * scaleY;

  const yfToPy = (yf: number) =>
    clamp(Math.round(topPad + spanHPx * (1.0 - yf)), 0, H - 1);

  // Sample natural collarbone skin median at yf=0.795 around Front panel midline (x = 512/2048 = W * 0.25)
  const sampleY0 = yfToPy(0.802);
  const sampleY1 = yfToPy(0.782);
  const sR: number[] = [];
  const sG: number[] = [];
  const sB: number[] = [];
  const frontMidX = Math.round(W * 0.25);
  for (let y = sampleY0; y <= sampleY1; y++) {
    for (let x = frontMidX - 38; x <= frontMidX + 38; x++) {
      const off = (y * W + clamp(x, 0, W - 1)) * 4;
      const r = px[off];
      const g = px[off + 1];
      const b = px[off + 2];
      if (r > 135 && r < 235 && r > g && g >= b) {
        sR.push(r);
        sG.push(g);
        sB.push(b);
      }
    }
  }
  sR.sort((a, b) => a - b);
  sG.sort((a, b) => a - b);
  sB.sort((a, b) => a - b);
  const mid = Math.floor(sR.length / 2);
  const skinR = sR[mid] ?? 210;
  const skinG = sG[mid] ?? 164;
  const skinB = sB[mid] ?? 134;

  // Replace neutral cream undergarment pixels in covered bands so necklines & slits show pure skin!
  const replaceCreamBand = (yfHigh: number, yfLow: number) => {
    const yStart = yfToPy(yfHigh);
    const yEnd = yfToPy(yfLow);
    for (let y = yStart; y <= yEnd; y++) {
      for (let x = 0; x < W; x++) {
        const off = (y * W + x) * 4;
        const r = px[off];
        const g = px[off + 1];
        const b = px[off + 2];
        const luma = (r + g + b) / 3;
        const sat = Math.max(r, g, b) - Math.min(r, g, b);
        // Neutral cream studio bandeau/shorts have high luma (>175) and low chroma (<44), whereas dark hair has luma < 75!
        if (luma > 172 && sat < 45) {
          const shade = clamp(luma / 236, 0.84, 1.01);
          px[off] = clamp(Math.round(skinR * shade), 0, 255);
          px[off + 1] = clamp(Math.round(skinG * shade), 0, 255);
          px[off + 2] = clamp(Math.round(skinB * shade), 0, 255);
        }
      }
    }
  };

  if (hasAnyUpper) {
    replaceCreamBand(0.785, 0.645);
  }
  if (hasBottomOrDress) {
    replaceCreamBand(0.644, 0.425);
  }

  // Gentle melanin-preserving skin adaptation ONLY when customer customized skinToneHex (never touches hair/eyes!)
  if (customSkinActive && skinToneHex) {
    const targetCol = new THREE.Color(skinToneHex);
    const tr = targetCol.r * 255;
    const tg = targetCol.g * 255;
    const tb = targetCol.b * 255;
    const gainR = clamp(tr / Math.max(60, skinR), 0.72, 1.24);
    const gainG = clamp(tg / Math.max(60, skinG), 0.72, 1.24);
    const gainB = clamp(tb / Math.max(60, skinB), 0.72, 1.24);

    for (let i = 0; i < px.length; i += 4) {
      const r = px[i];
      const g = px[i + 1];
      const b = px[i + 2];
      const luma = (r + g + b) / 3;
      const sat = Math.max(r, g, b) - Math.min(r, g, b);
      // Warm skin mask: r > g >= b, medium luma (excludes black hair <70 and white teeth/eyes >235)
      if (luma > 76 && luma < 232 && r > g + 10 && g >= b - 4 && sat > 22) {
        const w = 0.48;
        px[i] = clamp(Math.round(r * (1 - w + w * gainR)), 0, 255);
        px[i + 1] = clamp(Math.round(g * (1 - w + w * gainG)), 0, 255);
        px[i + 2] = clamp(Math.round(b * (1 - w + w * gainB)), 0, 255);
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);

  // Project customer's uploaded aligned selfie (`faceOvalImg`) onto the 3D Front head panel (cx = 512/2048 = W * 0.25)!
  if (faceOvalImg && faceOvalImg.width > 16 && faceOvalImg.height > 16) {
    const faceTopY = yfToPy(0.966);
    const faceBotY = yfToPy(0.858);
    const faceH = Math.max(24, faceBotY - faceTopY);
    const faceW = Math.round(faceH * 0.80);
    const faceCenterX = Math.round(W * 0.25);
    ctx.save();
    ctx.drawImage(
      faceOvalImg,
      Math.round(faceCenterX - faceW * 0.5),
      faceTopY,
      faceW,
      faceH
    );
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.flipY = (baseMap as THREE.Texture).flipY;
  tex.anisotropy = 8;
  tex.needsUpdate = true;

  if (avatarCustomTexCache.size > 18) {
    const oldestKey = avatarCustomTexCache.keys().next().value;
    if (oldestKey) {
      avatarCustomTexCache.get(oldestKey)?.dispose();
      avatarCustomTexCache.delete(oldestKey);
    }
  }
  avatarCustomTexCache.set(cacheKey, tex);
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
            if (std.map) {
              std.map.colorSpace = THREE.SRGBColorSpace;
              std.map.anisotropy = 8;
            }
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
        tex.anisotropy = 8;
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
    shoulderHalfWidthM: 0.188 * shScale,
    bustRadiusXM: 0.128 * bScale,
    waistRadiusXM: 0.118 * wScale,
    hipsRadiusXM: 0.132 * hipScale,
    wristXM: 0.178 * shScale,
  };
}

export interface EquippedSlotSummary {
  hasTop: boolean;
  topIsOverWaist: boolean;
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

export function isOverWaistStructuredTop(product?: Product | null): boolean {
  if (!product) return false;
  return /\b(corset|bustier|vest|ruched|off-shoulder|cardigan|peplum)\b/i.test(
    `${product.title} ${product.silhouette || ""}`
  );
}

export function summarizeEquippedSlots(
  slotMapOrRecord:
    | Map<Garment3DSlotId, Product>
    | Partial<Record<Garment3DSlotId, Product>>
): EquippedSlotSummary {
  const getSlot = (k: Garment3DSlotId): Product | undefined =>
    slotMapOrRecord instanceof Map ? slotMapOrRecord.get(k) : slotMapOrRecord[k];

  const top = getSlot("top");
  const bot = getSlot("bottom");
  const drs = getSlot("dress");
  const out = getSlot("outerwear");
  const sho = getSlot("shoes");

  const botTitle = (bot?.title || "").toLowerCase();
  const botHem = bot?.fitMetadata?.hemLanding;
  const bottomLengthType: EquippedSlotSummary["bottomLengthType"] =
    botHem === "full-length" ||
    botHem === "maxi" ||
    /\b(trouser|pant|denim|jean|legging|cargo)\b/.test(botTitle)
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
    topIsOverWaist: isOverWaistStructuredTop(top),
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
 * Clones `avatar_character.glb` (2K dual-hemisphere studio photo mesh), morphs its 3D anatomy
 * to the customer's 8-point `BodyScanDimensions`, projects any uploaded customer selfie (`faceOvalImg`),
 * and applies clean Triangle-Index Occlusion Culling (`geometry.setIndex`) for covered garment zones.
 */
export function buildParametricAvatarMesh(
  avatarTemplate: THREE.Group,
  dims: BodyScanDimensions,
  occ: EquippedSlotSummary,
  visualMode: Render3DVisualMode,
  faceOvalUrl?: string | null,
  faceOvalImg?: HTMLImageElement | null
): THREE.Group {
  const clone = avatarTemplate.clone(true);
  const totalHeightM = clamp(dims.heightInches, 56, 75) * INCH_TO_M;
  const hScale = totalHeightM / BASELINE_HEIGHT_M;
  const headUniformScale = clamp(hScale, 0.94, 1.06);

  const shScale = clamp((dims.shoulderInches || 14.6) / 14.6, 0.84, 1.24);
  const bScale = clamp(dims.bustInches / 32.25, 0.82, 1.38);
  const ubScale = clamp(
    (dims.underbustInches || dims.bustInches - 4.2) / 28.0,
    0.82,
    1.34
  );
  const wScale = clamp(dims.waistInches / 27.0, 0.76, 1.44);
  const hipScale = clamp(dims.hipsInches / 34.0, 0.82, 1.44);

  const hasLongSleeves = occ.hasOuterwear || occ.dressHasSleeves;
  const hasAnyUpper = occ.hasTop || occ.hasDress || occ.hasOuterwear;
  const hasBottomOrDress = occ.hasBottom || occ.hasDress;

  const avatarTex = getOrBuildPhotorealAvatarTexture({
    avatarTemplate,
    hasAnyUpper,
    hasBottomOrDress,
    faceOvalUrl,
    faceOvalImg,
    skinToneHex: dims.skinToneHex,
  });

  let legCullBottomYf = 1.0;
  if (occ.hasBottom) {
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

    mesh.material = createPhotorealStudioMaterial({
      map: avatarTex,
      fallbackHex: "#D4A586",
      contourStrength: 0.055,
      sheenStrength: 0.0,
      wireframe: visualMode === "xray",
    });

    const pos = mesh.geometry.attributes.position as THREE.BufferAttribute;
    const arr = pos.array as Float32Array;
    const vCount = pos.count;
    const culledFlags = new Uint8Array(vCount);

    for (let i = 0; i < vCount; i++) {
      let x = arr[i * 3];
      let y = arr[i * 3 + 1];
      let z = arr[i * 3 + 2];
      const yf = y / BASELINE_HEIGHT_M;

      let cull = false;

      // A) Footwear: cull default beige heel sole (`<0.068`); for tall knee boots, cull `<0.235` and center lower calf (`0.235..0.285`) into boot shafts!
      if (occ.hasShoes) {
        const shoeTopYf = occ.shoesIsTallBoot ? 0.235 : 0.068;
        if (yf < shoeTopYf) {
          cull = true;
        } else if (occ.shoesIsTallBoot && yf < 0.285) {
          const wBoot = 1.0 - smoothstep(0.235, 0.285, yf);
          const targetCalfX = x < 0 ? -0.078 : 0.082;
          x = THREE.MathUtils.lerp(x, targetCalfX, 0.65 * wBoot);
          z = THREE.MathUtils.lerp(z, -0.036, 0.65 * wBoot);
        }
      }

      // B) Long sleeves & outerwear shoulder seat
      if (hasLongSleeves) {
        const armInnerMinX = yf < 0.615 ? 0.156 : 0.102;
        if (Math.abs(x) > armInnerMinX && yf > 0.525 && yf < 0.785) {
          cull = true;
        }
        if (Math.abs(x) > 0.064 && yf > 0.742 && yf < 0.844) {
          const wCap = smoothstep(0.742, 0.775, yf) * (1.0 - smoothstep(0.818, 0.844, yf));
          y -= 0.058 * wCap;
          x *= 1.0 - 0.16 * wCap;
        }
      }

      // C) Covered mid-torso & back hair inside closed outerwear body (preserving front V-neck chest `z > 0.032, |x| < 0.085`!)
      if (occ.hasOuterwear) {
        if (yf > 0.605 && yf < 0.742 && !(z > 0.032 && Math.abs(x) < 0.085)) {
          cull = true;
        }
        if (z < -0.088 && yf > 0.605 && yf < 0.780) {
          cull = true;
        }
      }

      // C2) Covered upper-back spine behind tops/dresses (`yf in [0.615, 0.742], z < -0.035`) so corset/bodice backs stay 100% solid!
      if ((occ.hasTop || occ.hasDress) && yf > 0.615 && yf < 0.742 && z < -0.035 && Math.abs(x) < 0.112) {
        cull = true;
      }

      // D) Covered pelvis, outer hips, buttocks & legs inside bottoms or dresses (`|x| < 0.156` keeps bare arms/hands `|x| >= 0.160` 100% intact!)
      if ((occ.hasBottom || occ.hasDress) && Math.abs(x) < 0.156 && yf > legCullBottomYf && yf < 0.625) {
        cull = true;
      }

      if (cull) {
        culledFlags[i] = 1;
      }

      // --- Smooth Parametric 8-Point Body-Scan Anatomical Morphing ---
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
            wWaist * (wScale - 1.0) * 0.9 +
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
 * Builds a photorealistic, alpha-silhouette contoured 3D garment mesh for brand-new URL Uploads
 * ("One Piece Add") and Full Store Pulls from the product's front & back photography + sizeChartInches!
 */
export async function buildParametricPbrGarmentMesh(
  rawProduct: Product,
  selectedSize?: string
): Promise<THREE.Group> {
  const product = hydrateProduct3DReconstructionSpec(rawProduct);
  const spec = product.reconstruction3dSpec!;
  const slot = spec.slot;
  const dims = spec.metricDimensions;
  const pack = spec.multiSourcePack;

  const szKey = selectedSize || "S";
  const lengthM =
    dims.lengthBySizeMeters?.[szKey] ||
    dims.lengthBySizeMeters?.["S"] ||
    dims.heightMeters;
  const bustCircM =
    dims.bustCircumferenceBySizeMeters?.[szKey] ||
    dims.bustCircumferenceBySizeMeters?.["S"] ||
    0.86;
  const hipsCircM =
    dims.hipsCircumferenceBySizeMeters?.[szKey] ||
    dims.hipsCircumferenceBySizeMeters?.["S"] ||
    0.92;

  const frontUrl = pack.productImages[0] || product.imageUrl || pack.modelImages[0];
  const backGallery = product.fitMetadata?.galleryImages?.find((g) =>
    /\b(back|rear|reverse)\b/i.test(`${g.label} ${g.url}`)
  );
  const backUrl = backGallery?.url || frontUrl;

  const [frontTex, backTex, frontImg] = await Promise.all([
    loadTextureSafe(frontUrl),
    loadTextureSafe(backUrl),
    loadHtmlImageSafe(frontUrl),
  ]);

  const finish = spec.pbrMaterial.fabricFinish;
  const sheen =
    finish === "silk_satin"
      ? 0.08
      : finish === "patent_gloss" || finish === "metallic_foil"
      ? 0.14
      : finish === "calfskin_leather"
      ? 0.06
      : 0.0;

  // Build contoured 3D front + back shells with alpha-cutout precision so necklines, straps, buttons & hems match the exact product photo 1:1!
  if (frontTex && frontImg && typeof document !== "undefined") {
    const group = new THREE.Group();
    const widthM =
      slot === "bag"
        ? dims.widthMeters
        : slot === "shoes"
        ? 0.21
        : slot === "belt"
        ? 0.26
        : slot === "outerwear"
        ? 0.43
        : slot === "bottom"
        ? clamp((hipsCircM / Math.PI) * 1.02, 0.26, 0.32)
        : clamp((bustCircM / Math.PI) * 1.04, 0.27, 0.34);

    const depthM =
      slot === "bag"
        ? Math.max(0.08, dims.depthMeters)
        : slot === "belt"
        ? 0.19
        : slot === "shoes"
        ? 0.22
        : 0.21;

    const segX = 36;
    const segY = 44;

    const makeCurvedShell = (tex: THREE.Texture, signZ: number) => {
      const geo = new THREE.PlaneGeometry(widthM, lengthM, segX, segY);
      const pos = geo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const nx = clamp(x / Math.max(0.05, widthM * 0.5), -1, 1);
        const ny = y / Math.max(0.05, lengthM * 0.5); // -1..+1
        const waistDip = 1.0 - 0.10 * Math.exp(-ny * ny * 3.0);
        const curveZ =
          signZ *
          (depthM * 0.5) *
          waistDip *
          Math.sqrt(Math.max(0.04, 1.0 - 0.88 * nx * nx));
        pos.setZ(i, curveZ);
      }
      if (signZ < 0) {
        geo.rotateY(Math.PI);
      }
      geo.computeVertexNormals();
      const mat = createPhotorealStudioMaterial({
        map: tex,
        fallbackHex: product.colorHex || "#232122",
        contourStrength: 0.08,
        sheenStrength: sheen,
        alphaTest: 0.18,
        transparent: true,
      });
      return new THREE.Mesh(geo, mat);
    };

    group.add(makeCurvedShell(frontTex, 1));
    group.add(makeCurvedShell(backTex || frontTex, -1));
    return group;
  }

  // Pure procedural fallback if image URL could not load
  const fallbackMat = createPhotorealStudioMaterial({
    map: frontTex,
    fallbackHex: product.colorHex || "#232122",
    contourStrength: 0.1,
    sheenStrength: sheen,
  });
  const group = new THREE.Group();
  const geo = new THREE.CylinderGeometry(0.14, 0.15, lengthM, 40, 16, true);
  group.add(new THREE.Mesh(geo, fallbackMat));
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
 * Applies our Photorealistic Studio Albedo + Fabric Sheen Material to every `.glb` garment mesh
 * so fabric colors match the real studio product photo 1:1 with realistic silk/leather/matte finish!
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

  let contourStrength = 0.075;
  let sheenStrength = 0.0;
  let shininess = 28.0;

  if (finish === "metallic_foil" && (cat === "shoes" || cat === "accessory")) {
    contourStrength = 0.11;
    sheenStrength = 0.18;
    shininess = 36.0;
  } else if (finish === "patent_gloss") {
    contourStrength = 0.10;
    sheenStrength = 0.16;
    shininess = 42.0;
  } else if (finish === "calfskin_leather") {
    contourStrength = 0.09;
    sheenStrength = 0.07;
    shininess = 26.0;
  } else if (finish === "silk_satin") {
    contourStrength = 0.085;
    sheenStrength = 0.065;
    shininess = 22.0;
  } else if (finish === "boucle_tweed") {
    contourStrength = 0.065;
    sheenStrength = 0.0;
  } else {
    contourStrength = 0.075;
    sheenStrength = 0.0;
  }

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.material) return;
    const prevMat = mesh.material as THREE.MeshStandardMaterial;
    const prevMap = prevMat.map || null;
    if (prevMap) {
      prevMap.colorSpace = THREE.SRGBColorSpace;
      prevMap.anisotropy = 8;
    }
    mesh.material = createPhotorealStudioMaterial({
      map: prevMap,
      fallbackHex: product.colorHex || "#232122",
      contourStrength,
      sheenStrength,
      shininess,
      wireframe: visualMode === "xray",
      heatColor,
      alphaTest: prevMat.alphaTest || 0,
      transparent: prevMat.transparent || false,
    });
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

  const recSz = fitReport?.recommendedSize || "S";
  const sz = selectedSize || recSz;

  const refBustM =
    mDims.bustCircumferenceBySizeMeters?.[recSz] ||
    mDims.bustCircumferenceBySizeMeters?.["S"] ||
    0.87;
  const selBustM = mDims.bustCircumferenceBySizeMeters?.[sz] || refBustM;
  const refWaistM =
    mDims.waistCircumferenceBySizeMeters?.[recSz] ||
    mDims.waistCircumferenceBySizeMeters?.["S"] ||
    0.69;
  const selWaistM = mDims.waistCircumferenceBySizeMeters?.[sz] || refWaistM;
  const refHipsM =
    mDims.hipsCircumferenceBySizeMeters?.[recSz] ||
    mDims.hipsCircumferenceBySizeMeters?.["S"] ||
    0.94;
  const selHipsM = mDims.hipsCircumferenceBySizeMeters?.[sz] || refHipsM;
  const refLenM =
    mDims.lengthBySizeMeters?.[recSz] ||
    mDims.lengthBySizeMeters?.["S"] ||
    mDims.heightMeters;
  const selLenM = mDims.lengthBySizeMeters?.[sz] || refLenM;

  const sizeWidthRatio = clamp(
    slot === "bottom"
      ? selHipsM / Math.max(0.4, refHipsM)
      : slot === "belt"
      ? selWaistM / Math.max(0.4, refWaistM)
      : selBustM / Math.max(0.4, refBustM),
    0.88,
    1.20
  );
  const sizeLenRatio = clamp(selLenM / Math.max(0.1, refLenM), 0.92, 1.12);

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

  const isOverWaistTop = slot === "top" && isOverWaistStructuredTop(product);
  const needsUnderOuterwearTuck =
    occ.hasOuterwear && (slot === "top" || slot === "dress");
  const needsUnderWaistbandTuck =
    occ.hasBottom && slot === "top" && !isOverWaistTop;
  // Crucial: when a structured corset/vest sits OVER a trouser/skirt, tuck the top 20% waistband of the bottom cleanly UNDER the corset!
  const needsBottomWaistTuckUnderCorset =
    slot === "bottom" && occ.hasTop && occ.topIsOverWaist;

  if (
    needsUnderOuterwearTuck ||
    needsUnderWaistbandTuck ||
    needsBottomWaistTuckUnderCorset
  ) {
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
          x *= 1.0 - 0.13 * wTuck;
          z *= 1.0 - 0.14 * wTuck;
        }

        if (needsBottomWaistTuckUnderCorset && relY > 0.88 && Math.abs(x) < 0.105) {
          const wUnderCorset = smoothstep(0.88, 0.98, relY) * (1.0 - smoothstep(0.075, 0.105, Math.abs(x)));
          z *= 1.0 - 0.16 * wUnderCorset;
          z -= 0.012 * wUnderCorset;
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
    const targetOuterSpanX =
      0.455 *
      Math.max(shBodyScale, bustBodyScale * 0.95, hipsBodyScale * 0.90) *
      sizeWidthRatio;
    const minOuterDepthZ =
      0.320 *
      Math.max(bustBodyScale, waistBodyScale, hipsBodyScale * 0.95) *
      sizeWidthRatio;
    const sx =
      clamp(targetOuterSpanX / Math.max(0.12, size.x), 0.84, 1.16);
    const szScale =
      Math.max(size.z * 1.18, minOuterDepthZ) / Math.max(0.10, size.z);
    const sy = hScale * sizeLenRatio * 1.02;
    wrapper.scale.set(sx, sy, szScale);

    const topTargetY = landmarks.shoulderYM + 0.082 * hScale;
    const halfH = size.y * 0.5 * sy;
    wrapper.position.set(0, topTargetY - halfH, 0.014);
    if (isLongCoat) {
      wrapper.position.y = landmarks.shoulderYM + 0.076 * hScale - halfH;
    }
    return wrapper;
  }

  if (slot === "top") {
    const isOffShoulder = /\b(off-shoulder|ruched)\b/.test(titleLower);
    const bodyEnv = Math.max(bustBodyScale, waistBodyScale * 0.94);
    const targetTopWidthX =
      (isOffShoulder ? 0.415 : 0.294) * bodyEnv * sizeWidthRatio;
    const minTopDepthZ =
      (isOverWaistTop ? 0.332 : 0.302) * bodyEnv * sizeWidthRatio;
    const sx = clamp(targetTopWidthX / Math.max(0.12, size.x), 0.86, 1.14);
    const szScale =
      Math.max(size.z * 1.18, minTopDepthZ) / Math.max(0.10, size.z);
    const sy = hScale * sizeLenRatio * 1.01;
    wrapper.scale.set(sx, sy, szScale);

    const topAnchorY = isOffShoulder
      ? landmarks.bustYM + 0.110 * hScale
      : landmarks.shoulderYM + 0.048 * hScale;
    const halfH = size.y * 0.5 * sy;
    wrapper.position.set(
      0,
      topAnchorY - halfH,
      isOverWaistTop ? 0.018 : 0.010
    );
    return wrapper;
  }

  if (slot === "dress") {
    const hasShoulders = /\b(blazer|tuxedo)\b/.test(titleLower);
    const bodyEnv = Math.max(bustBodyScale, hipsBodyScale);
    const targetDressWidthX =
      (hasShoulders ? 0.448 : 0.324) * bodyEnv * sizeWidthRatio;
    const minDressDepthZ = 0.312 * bodyEnv * sizeWidthRatio;
    const sx = clamp(targetDressWidthX / Math.max(0.12, size.x), 0.88, 1.16);
    const szScale =
      Math.max(size.z * 1.16, minDressDepthZ) / Math.max(0.10, size.z);
    const sy = hScale * sizeLenRatio;
    wrapper.scale.set(sx, sy, szScale);

    const topAnchorY = hasShoulders
      ? landmarks.shoulderYM + 0.062 * hScale
      : landmarks.shoulderYM + 0.044 * hScale;
    const halfH = size.y * 0.5 * sy;
    wrapper.position.set(0, topAnchorY - halfH, 0.012);
    return wrapper;
  }

  if (slot === "bottom") {
    const lowEnv = Math.max(waistBodyScale * 0.92, hipsBodyScale);
    const targetBotWidthX = 0.318 * lowEnv * sizeWidthRatio;
    const minBotDepthZ = 0.295 * lowEnv * sizeWidthRatio;
    const sx = clamp(targetBotWidthX / Math.max(0.12, size.x), 0.78, 1.15);
    const szScale =
      Math.max(size.z * 1.14, minBotDepthZ) / Math.max(0.10, size.z);
    let sy = hScale * sizeLenRatio;
    const topWaistY = landmarks.waistYM + 0.012 * hScale;

    if (occ.bottomLengthType === "full") {
      const targetSpanM =
        Math.max(0.65, topWaistY - 0.042 * hScale) * sizeLenRatio;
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
      instance.position.set(0, 0, 0);
      instance.rotation.set(0, 0, 0);
      instance.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.geometry = mesh.geometry.clone();
        const pos = mesh.geometry.attributes.position as THREE.BufferAttribute;
        const arr = pos.array as Float32Array;
        let lSumX = 0,
          lSumZ = 0,
          lCnt = 0;
        let rSumX = 0,
          rSumZ = 0,
          rCnt = 0;
        let minY = Infinity;
        for (let i = 0; i < pos.count; i++) {
          const x = arr[i * 3];
          const y = arr[i * 3 + 1];
          const z = arr[i * 3 + 2];
          if (y < minY) minY = y;
          if (y > 0.24) {
            if (x < -0.002) {
              lSumX += x;
              lSumZ += z;
              lCnt++;
            } else {
              rSumX += x;
              rSumZ += z;
              rCnt++;
            }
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
            const dx = (x - lCx) * 1.18;
            const dz = (z - lCz) * 1.15;
            arr[i * 3] = -0.078 + dx;
            arr[i * 3 + 1] = y;
            arr[i * 3 + 2] = -0.036 + dz;
          } else {
            const dx = (x - rCx) * 1.18;
            const dz = (z - rCz) * 1.15;
            arr[i * 3] = 0.082 + dx;
            arr[i * 3 + 1] = y;
            arr[i * 3 + 2] = -0.036 + dz;
          }
        }
        pos.needsUpdate = true;
        mesh.geometry.computeVertexNormals();
      });
      const xzScale =
        clamp(hipsBodyScale, 0.94, 1.14) * clamp(sizeWidthRatio, 0.94, 1.08);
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

    const targetFootSpanX = 0.198 * clamp(hipsBodyScale, 0.92, 1.12);
    const sx = clamp(targetFootSpanX / Math.max(0.10, rotSize.x), 0.72, 1.38);
    const sy = clamp(sx, 0.85, 1.10);
    // When wearing full-length trousers, keep back heel counter tucked under trouser hem (`z = +0.006m`) so only pointed toes & stiletto tip peek out!
    const underFullPants = occ.hasBottom && occ.bottomLengthType === "full";
    const szScale = clamp((underFullPants ? 0.205 : 0.232) / Math.max(0.10, rotSize.z), 0.72, 1.32);
    wrapper.scale.set(sx, sy, szScale);
    wrapper.position.set(0, 0, underFullPants ? 0.008 : -0.010);
    return wrapper;
  }

  if (slot === "belt") {
    const targetW = landmarks.waistRadiusXM * 2.30 * sizeWidthRatio;
    const targetD = landmarks.waistRadiusXM * 2.02 * sizeWidthRatio;
    const sx = targetW / Math.max(0.10, size.x);
    const szScale = targetD / Math.max(0.10, size.z);
    wrapper.scale.set(sx, 0.42, szScale);
    wrapper.position.set(0, landmarks.waistYM + 0.008 * hScale, 0.008);
    return wrapper;
  }

  // `slot === "bag"`: Anchor directly onto her shoulder seam or into her manicured hand (NEVER floating in air!)
  const isHandCarry =
    /\b(tote|mini bag|top-handle|clutch)\b/.test(titleLower) &&
    !/\b(shoulder|crescent|crossbody)\b/.test(titleLower);
  const maxBagDim = Math.max(size.x, size.y);

  if (isHandCarry) {
    const handScale = maxBagDim > 0.34 ? 0.56 : 0.76;
    wrapper.scale.setScalar(handScale);
    instance.rotation.y = 0.22;
    wrapper.position.set(
      -(landmarks.wristXM * 0.92),
      landmarks.wristYM + 0.022 * hScale - size.y * handScale * 0.48,
      0.036
    );
  } else {
    const bagScale = maxBagDim > 0.35 ? 0.52 : 0.72;
    wrapper.scale.setScalar(bagScale);
    instance.rotation.y = -0.38;
    wrapper.position.set(
      -(landmarks.shoulderHalfWidthM * 0.77),
      landmarks.shoulderYM + 0.018 * hScale - size.y * bagScale * 0.48,
      0.030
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
      keyLight.color.setHex(0xfff4e4);
      keyLight.intensity = 1.05;
      fillLight.color.setHex(0xfef2f8);
      fillLight.intensity = 0.50;
      rimLight.color.setHex(0xffe4b5);
      rimLight.intensity = 0.55;
      renderer.toneMappingExposure = 1.02;
      break;
    case "runway_spotlight":
      keyLight.color.setHex(0xffffff);
      keyLight.intensity = 1.15;
      fillLight.color.setHex(0xf1f5f9);
      fillLight.intensity = 0.42;
      rimLight.color.setHex(0xffffff);
      rimLight.intensity = 0.65;
      renderer.toneMappingExposure = 1.03;
      break;
    case "evening_soiree":
      keyLight.color.setHex(0xffedd5);
      keyLight.intensity = 1.02;
      fillLight.color.setHex(0xfaf5ff);
      fillLight.intensity = 0.46;
      rimLight.color.setHex(0xfde68a);
      rimLight.intensity = 0.58;
      renderer.toneMappingExposure = 1.0;
      break;
    case "editorial_daylight":
    default:
      keyLight.color.setHex(0xffffff);
      keyLight.intensity = 1.0;
      fillLight.color.setHex(0xf8fafc);
      fillLight.intensity = 0.55;
      rimLight.color.setHex(0xfdf2f8);
      rimLight.intensity = 0.45;
      renderer.toneMappingExposure = 1.0;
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
      rx: landmarks.waistRadiusXM * 1.16,
      rz: landmarks.waistRadiusXM * 0.96,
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

export function createSoftGroundShadowMesh(radius = 0.30): THREE.Mesh {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createRadialGradient(64, 64, 6, 64, 64, 62);
    grad.addColorStop(0, "rgba(24, 18, 22, 0.14)");
    grad.addColorStop(0.55, "rgba(24, 18, 22, 0.05)");
    grad.addColorStop(1, "rgba(24, 18, 22, 0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
  }
  const tex = new THREE.CanvasTexture(canvas);
  const geo = new THREE.PlaneGeometry(radius * 2, radius * 1.40);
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
  const key = `glb3dv10:${angle}:${Math.round(effectiveDims.heightInches)}:${Math.round(
    effectiveDims.hipsInches
  )}:${products.map((p) => p.id).join("|")}`;

  const cached = thumbDataUrlCache.get(key);
  if (cached) return cached;
  const inflight = thumbInflight.get(key);
  if (inflight) return inflight;

  const job = (async () => {
    try {
      if (!thumbRenderer) {
        const offCanvas = document.createElement("canvas");
        thumbRenderer = new THREE.WebGLRenderer({
          canvas: offCanvas,
          antialias: true,
          alpha: true,
          preserveDrawingBuffer: true,
        });
        thumbRenderer.outputColorSpace = THREE.SRGBColorSpace;
        thumbRenderer.toneMapping = THREE.NoToneMapping;
      }

      const W = 440;
      const H = 680;
      thumbRenderer.setPixelRatio(1);
      thumbRenderer.setSize(W, H, false);

      const scene = new THREE.Scene();
      const turntable = new THREE.Group();
      scene.add(turntable);

      const avatarTpl = await loadGlbTemplateCached(getAvatarGlbUrl());
      if (!avatarTpl) return null;

      const slotMap = new Map<Garment3DSlotId, Product>();
      for (const raw of products) {
        const hyd = hydrateProduct3DReconstructionSpec(raw);
        const s = resolveGarment3DSlot(hyd);
        if (!slotMap.has(s)) slotMap.set(s, hyd);
      }
      if (slotMap.has("dress")) {
        slotMap.delete("top");
        slotMap.delete("bottom");
      }

      const occ = summarizeEquippedSlots(slotMap);
      const landmarks = computeAvatarLandmarksM(effectiveDims);
      const avatarMesh = buildParametricAvatarMesh(
        avatarTpl,
        effectiveDims,
        occ,
        "studio"
      );
      turntable.add(avatarMesh);
      turntable.add(createSoftGroundShadowMesh(0.28));

      for (const [slot, prod] of slotMap.entries()) {
        const rawMesh = await resolveProduct3DMeshTemplate(prod);
        const mounted = calibrateAndMountGarmentMeshOnAvatar({
          rawMesh,
          product: prod,
          slot,
          landmarks,
          dims: effectiveDims,
          occ,
          visualMode: "studio",
        });
        turntable.add(mounted);
      }

      if (angle === "back") turntable.rotation.y = Math.PI;
      else if (angle === "side") turntable.rotation.y = Math.PI * 0.5;

      // 15° Editorial Portrait Telephoto Lens (zero wide-angle barrel distortion!)
      const cam = new THREE.PerspectiveCamera(15, W / H, 0.1, 30);
      const centerY = landmarks.totalHeightM * 0.5;
      const fovRad = (15 * Math.PI) / 180;
      const fitDist = (landmarks.totalHeightM * 0.545) / Math.tan(fovRad * 0.5);
      cam.position.set(0, centerY, fitDist);
      cam.lookAt(0, centerY, 0);

      thumbRenderer.setClearColor(0x000000, 0);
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
