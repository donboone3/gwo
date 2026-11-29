import crypto from "crypto";
import fs from "fs/promises";
import os from "os";
import path from "path";
import { spawn } from "child_process";
import { Product } from "../types";
import { hydrateProduct3DReconstructionSpec } from "./garment-3d-spec-builder";
import { upsertSharedProduct } from "../db/repository";

/**
 * Pure TypeScript GLB v2 binary normalizer:
 * - Rotates Tripo H3.1 vertices & normals -90° around Y so canonical Front faces +Z (0°).
 * - Scales mesh in physical meters (`targetHeightMeters`) calibrated from `sizeChartInches`.
 * - Centers X & Z at 0 (and grounds Y=0 for footwear or centers Y=0 for garments/bags).
 * - Enforces `doubleSided: true` and fabric PBR `roughnessFactor` / `metalnessFactor`.
 */
export function normalizeAndCalibrateGlbBuffer(
  rawGlb: Buffer,
  options: {
    targetHeightMeters: number;
    groundY0?: boolean;
    roughnessFactor?: number;
    metalnessFactor?: number;
  }
): Buffer {
  if (rawGlb.length < 28 || rawGlb.toString("ascii", 0, 4) !== "glTF") {
    return rawGlb;
  }
  const jLen = rawGlb.readUInt32LE(12);
  const jStr = rawGlb.subarray(20, 20 + jLen).toString("utf8");
  const gltf = JSON.parse(jStr);

  const bHeaderOffset = 20 + jLen;
  if (bHeaderOffset + 8 > rawGlb.length) return rawGlb;
  const bLen = rawGlb.readUInt32LE(bHeaderOffset);
  const binBuf = Buffer.from(
    rawGlb.subarray(bHeaderOffset + 8, bHeaderOffset + 8 + bLen)
  );

  const prim = gltf?.meshes?.[0]?.primitives?.[0];
  if (prim && prim.attributes?.POSITION !== undefined) {
    const posAcc = gltf.accessors[prim.attributes.POSITION];
    const posBv = gltf.bufferViews[posAcc.bufferView];
    const posOff = (posBv.byteOffset || 0) + (posAcc.byteOffset || 0);
    const count: number = posAcc.count;

    const minXyz = [Infinity, Infinity, Infinity];
    const maxXyz = [-Infinity, -Infinity, -Infinity];

    const rotatedPos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const off = posOff + i * 12;
      const x = binBuf.readFloatLE(off);
      const y = binBuf.readFloatLE(off + 4);
      const z = binBuf.readFloatLE(off + 8);
      // R_y(-pi/2): x' = -z, y' = y, z' = x
      const rx = -z;
      const ry = y;
      const rz = x;
      rotatedPos[i * 3] = rx;
      rotatedPos[i * 3 + 1] = ry;
      rotatedPos[i * 3 + 2] = rz;
      if (rx < minXyz[0]) minXyz[0] = rx;
      if (ry < minXyz[1]) minXyz[1] = ry;
      if (rz < minXyz[2]) minXyz[2] = rz;
      if (rx > maxXyz[0]) maxXyz[0] = rx;
      if (ry > maxXyz[1]) maxXyz[1] = ry;
      if (rz > maxXyz[2]) maxXyz[2] = rz;
    }

    const curH = maxXyz[1] - minXyz[1];
    const scale =
      options.targetHeightMeters > 0 && curH > 1e-5
        ? options.targetHeightMeters / curH
        : 1.0;

    const cx = ((minXyz[0] + maxXyz[0]) * 0.5) * scale;
    const cz = ((minXyz[2] + maxXyz[2]) * 0.5) * scale;
    const cy = options.groundY0
      ? minXyz[1] * scale
      : ((minXyz[1] + maxXyz[1]) * 0.5) * scale;

    const finalMin = [Infinity, Infinity, Infinity];
    const finalMax = [-Infinity, -Infinity, -Infinity];

    for (let i = 0; i < count; i++) {
      const fx = rotatedPos[i * 3] * scale - cx;
      const fy = rotatedPos[i * 3 + 1] * scale - cy;
      const fz = rotatedPos[i * 3 + 2] * scale - cz;
      const off = posOff + i * 12;
      binBuf.writeFloatLE(fx, off);
      binBuf.writeFloatLE(fy, off + 4);
      binBuf.writeFloatLE(fz, off + 8);
      if (fx < finalMin[0]) finalMin[0] = fx;
      if (fy < finalMin[1]) finalMin[1] = fy;
      if (fz < finalMin[2]) finalMin[2] = fz;
      if (fx > finalMax[0]) finalMax[0] = fx;
      if (fy > finalMax[1]) finalMax[1] = fy;
      if (fz > finalMax[2]) finalMax[2] = fz;
    }
    posAcc.min = finalMin.map((v) => Number(v.toFixed(6)));
    posAcc.max = finalMax.map((v) => Number(v.toFixed(6)));

    if (prim.attributes?.NORMAL !== undefined) {
      const normAcc = gltf.accessors[prim.attributes.NORMAL];
      const normBv = gltf.bufferViews[normAcc.bufferView];
      const normOff = (normBv.byteOffset || 0) + (normAcc.byteOffset || 0);
      const nCount: number = normAcc.count;
      const nMin = [Infinity, Infinity, Infinity];
      const nMax = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < nCount; i++) {
        const off = normOff + i * 12;
        const nx = binBuf.readFloatLE(off);
        const ny = binBuf.readFloatLE(off + 4);
        const nz = binBuf.readFloatLE(off + 8);
        const rnx = -nz;
        const rny = ny;
        const rnz = nx;
        binBuf.writeFloatLE(rnx, off);
        binBuf.writeFloatLE(rny, off + 4);
        binBuf.writeFloatLE(rnz, off + 8);
        if (rnx < nMin[0]) nMin[0] = rnx;
        if (rny < nMin[1]) nMin[1] = rny;
        if (rnz < nMin[2]) nMin[2] = rnz;
        if (rnx > nMax[0]) nMax[0] = rnx;
        if (rny > nMax[1]) nMax[1] = rny;
        if (rnz > nMax[2]) nMax[2] = rnz;
      }
      normAcc.min = nMin.map((v) => Number(v.toFixed(6)));
      normAcc.max = nMax.map((v) => Number(v.toFixed(6)));
    }
  }

  for (const mat of gltf.materials || []) {
    mat.doubleSided = true;
    mat.pbrMetallicRoughness = mat.pbrMetallicRoughness || {};
    if (typeof options.roughnessFactor === "number") {
      mat.pbrMetallicRoughness.roughnessFactor = options.roughnessFactor;
      delete mat.pbrMetallicRoughness.metallicRoughnessTexture;
    }
    if (typeof options.metalnessFactor === "number") {
      mat.pbrMetallicRoughness.metalnessFactor = options.metalnessFactor;
    }
  }

  let newJsonBytes = Buffer.from(JSON.stringify(gltf), "utf8");
  const jsonPad = (4 - (newJsonBytes.length % 4)) % 4;
  if (jsonPad > 0) {
    newJsonBytes = Buffer.concat([newJsonBytes, Buffer.alloc(jsonPad, 0x20)]);
  }
  let paddedBin = binBuf;
  const binPad = (4 - (paddedBin.length % 4)) % 4;
  if (binPad > 0) {
    paddedBin = Buffer.concat([paddedBin, Buffer.alloc(binPad, 0x00)]);
  }

  const totalLen = 12 + 8 + newJsonBytes.length + 8 + paddedBin.length;
  const header = Buffer.alloc(20);
  header.write("glTF", 0, 4, "ascii");
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLen, 8);
  header.writeUInt32LE(newJsonBytes.length, 12);
  header.write("JSON", 16, 4, "ascii");

  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(paddedBin.length, 0);
  binHeader.write("BIN\x00", 4, 4, "ascii");

  return Buffer.concat([header, newJsonBytes, binHeader, paddedBin]);
}

function runProcessClosedStdin(
  cmd: string,
  args: string[],
  timeoutMs = 240000
): Promise<{ stdout: string; stderr: string; code: number | null }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`Command timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    child.stdout.on("data", (d) => {
      stdout += d.toString();
    });
    child.stderr.on("data", (d) => {
      stderr += d.toString();
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ stdout, stderr, code });
    });
  });
}

async function prepareCleanSquarePng(
  imageSourceUrl: string,
  tmpPngPath: string
): Promise<boolean> {
  let rawBytes: Buffer;
  if (imageSourceUrl.startsWith("data:image/")) {
    const commaIdx = imageSourceUrl.indexOf(",");
    rawBytes = Buffer.from(imageSourceUrl.slice(commaIdx + 1), "base64");
  } else {
    const fetchUrl = imageSourceUrl.includes("wsrv.nl")
      ? `${imageSourceUrl.replace(/&output=webp/gi, "")}&output=png`
      : `https://wsrv.nl/?url=${encodeURIComponent(imageSourceUrl)}&w=768&h=768&fit=contain&output=png`;
    const res = await fetch(fetchUrl, { signal: AbortSignal.timeout(12000) });
    if (!res.ok) return false;
    rawBytes = Buffer.from(await res.arrayBuffer());
  }
  await fs.writeFile(tmpPngPath, rawBytes);
  return rawBytes.length > 512;
}

/**
 * Reconstructs a 1-of-1 `.glb` 3D object for any scraped URL / Store Pull product
 * using Higgsfield Tripo H3.1 (`tripo_h3_1_image_to_3d`) when available, caching
 * permanently in `public/models/glb/custom/<hash>.glb` and calibrating exact metric
 * dimensions from `product.sizeChartInches` and `product.fitMetadata`.
 */
export async function reconstructProduct3DGlbOnServer(
  rawProduct: Product
): Promise<Product> {
  const hydrated = hydrateProduct3DReconstructionSpec(rawProduct);
  if (hydrated.model3dGlbUrl) {
    return hydrated;
  }

  const basePrefix = process.env.NEXT_PUBLIC_BASE_PATH || "";
  const hashKey = crypto
    .createHash("sha1")
    .update(hydrated.canonicalUrl || hydrated.id || hydrated.title)
    .digest("hex")
    .slice(0, 16);

  const customDir = path.join(process.cwd(), "public", "models", "glb", "custom");
  const diskGlbPath = path.join(customDir, `${hashKey}.glb`);
  const publicGlbUrl = `${basePrefix}/models/glb/custom/${hashKey}.glb`;

  try {
    const stat = await fs.stat(diskGlbPath);
    if (stat.size > 20000) {
      const cachedProd = hydrateProduct3DReconstructionSpec({
        ...hydrated,
        model3dGlbUrl: publicGlbUrl,
        standalone3dGlbUrl: publicGlbUrl,
      });
      await upsertSharedProduct(cachedProd).catch(() => undefined);
      return cachedProd;
    }
  } catch {
    // Not cached yet
  }

  if (process.env.VITEST) {
    return hydrated;
  }

  const pack = hydrated.reconstruction3dSpec?.multiSourcePack;
  const bestImg =
    pack?.productImages[0] ||
    hydrated.imageUrl ||
    pack?.modelImages[0] ||
    pack?.reviewImages[0];

  if (!bestImg) {
    return hydrated;
  }

  const tmpPng = path.join(os.tmpdir(), `gwo_3d_in_${hashKey}.png`);
  try {
    const okPng = await prepareCleanSquarePng(bestImg, tmpPng);
    if (!okPng) return hydrated;

    const isWin = process.platform === "win32";
    const cmd = isWin ? "cmd.exe" : "higgsfield";
    const cliArgs = [
      "generate",
      "create",
      "tripo_h3_1_image_to_3d",
      "--image",
      tmpPng,
      "--face_limit",
      "20000",
      "--geometry_quality",
      "standard",
      "--texture_quality",
      "detailed",
      "--pbr",
      "true",
      "--texture",
      "true",
      "--wait",
      "--json",
    ];
    const fullArgs = isWin
      ? ["/d", "/s", "/c", "higgsfield.cmd", ...cliArgs]
      : cliArgs;

    const { stdout, code } = await runProcessClosedStdin(cmd, fullArgs, 210000);
    if (code !== 0) return hydrated;

    const jStart = stdout.indexOf("[");
    if (jStart < 0) return hydrated;
    const parsed = JSON.parse(stdout.slice(jStart));
    const resultUrl = parsed?.[0]?.result_url;
    if (typeof resultUrl !== "string" || !resultUrl.startsWith("http")) {
      return hydrated;
    }

    const glbRes = await fetch(resultUrl, { signal: AbortSignal.timeout(30000) });
    if (!glbRes.ok) return hydrated;
    const rawGlbBuf = Buffer.from(await glbRes.arrayBuffer());

    const spec = hydrated.reconstruction3dSpec!;
    const calibratedGlb = normalizeAndCalibrateGlbBuffer(rawGlbBuf, {
      targetHeightMeters: spec.metricDimensions.heightMeters,
      groundY0: spec.slot === "shoes",
      roughnessFactor: spec.pbrMaterial.roughness,
      metalnessFactor: spec.pbrMaterial.metalness,
    });

    await fs.mkdir(customDir, { recursive: true });
    await fs.writeFile(diskGlbPath, calibratedGlb);

    const upgraded = hydrateProduct3DReconstructionSpec({
      ...hydrated,
      model3dGlbUrl: publicGlbUrl,
      standalone3dGlbUrl: publicGlbUrl,
    });
    await upsertSharedProduct(upgraded).catch(() => undefined);
    return upgraded;
  } catch {
    return hydrated;
  } finally {
    await fs.unlink(tmpPng).catch(() => undefined);
  }
}
