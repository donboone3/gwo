import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import {
  buildTopLineAliExpressDropshipCatalog,
  parseScrapedAliExpressSearchHits,
} from "../src/lib/dropship/aliexpress-dropship";
import { parseProductFromHtml } from "../src/lib/catalog/url-ingest";
import { parseShopifyJsonProduct } from "../src/lib/catalog/client-url-scraper";
import { CURATED_100_OUTFIT_DESIGNS } from "../src/lib/stylist/curated-100-outfits";
import { normalizeAndCalibrateGlbBuffer } from "../src/lib/three/garment-3d-reconstructor";

describe("True 1-of-1 3D GLB Reconstruction Engine (Catalog, 100 Outfits, Store Pulls & URL Uploads)", () => {
  it("ships valid binary glTF v2 .glb files for the Base Avatar and all 54 catalog SKUs", () => {
    const publicDir = path.join(process.cwd(), "public");
    const avatarGlb = path.join(publicDir, "models", "glb", "avatar_character.glb");
    expect(fs.existsSync(avatarGlb)).toBe(true);
    const avHead = fs.readFileSync(avatarGlb).subarray(0, 12);
    expect(avHead.toString("ascii", 0, 4)).toBe("glTF");
    expect(avHead.readUInt32LE(4)).toBe(2);

    const catalog = buildTopLineAliExpressDropshipCatalog();
    expect(catalog.length).toBe(54);

    for (const product of catalog) {
      expect(product.model3dGlbUrl).toBeTruthy();
      expect(product.standalone3dGlbUrl).toBeTruthy();
      expect(product.reconstruction3dSpec?.provider).toBe("tripo_h3_1_glb");
      expect(product.reconstruction3dSpec?.metricDimensions.heightMeters).toBeGreaterThan(0.08);

      const relPath = product.model3dGlbUrl!.replace(/^\/gwo\//, "/").replace(/^\//, "");
      const fullPath = path.join(publicDir, relPath);
      expect(fs.existsSync(fullPath)).toBe(true);
      const stat = fs.statSync(fullPath);
      expect(stat.size).toBeGreaterThan(100_000);

      const buf = fs.readFileSync(fullPath);
      expect(buf.toString("ascii", 0, 4)).toBe("glTF");
      expect(buf.readUInt32LE(4)).toBe(2);
    }
  });

  it("maps 100% of the 100 curated Runway outfits to independent per-slot 1-of-1 .glb models", () => {
    const catalog = buildTopLineAliExpressDropshipCatalog();
    const byId = new Map(catalog.map((p) => [p.id, p]));
    expect(CURATED_100_OUTFIT_DESIGNS.length).toBe(100);

    for (const outfit of CURATED_100_OUTFIT_DESIGNS) {
      expect(outfit.productIds.length).toBeGreaterThan(0);
      for (const pid of outfit.productIds) {
        const prod = byId.get(pid);
        expect(prod).toBeDefined();
        expect(prod?.model3dGlbUrl).toContain(`/models/glb/items/${pid}.glb`);
        expect(prod?.reconstruction3dSpec?.slot).toBeTruthy();
      }
    }
  });

  it("extracts product images, model angles, customer review images, fabric PBR, and metric size charts during URL Upload", () => {
    const samplePdpHtml = `
      <!doctype html>
      <html>
        <head>
          <meta property="og:title" content="Sculpted Mulberry Silk Bias Midi Dress | Reformation" />
          <meta property="og:image" content="https://cdn.shopify.com/s/files/1/01/products/silk-dress-flat-lay.jpg" />
          <meta property="product:price:amount" content="248" />
          <meta name="description" content="100% Mulberry Silk Charmeuse bias-cut midi dress. Bust: 34 in, Waist: 27 in, Hips: 37 in. Length: 46 in." />
        </head>
        <body>
          <main>
            <img src="https://cdn.shopify.com/s/files/1/01/products/silk-dress-front.jpg" alt="Model Front View" />
            <img src="https://cdn.shopify.com/s/files/1/01/products/silk-dress-back.jpg" alt="Model Back View" />
            <div class="okendo-reviews">
              <img src="https://cdn.okendo.io/reviews/customer-photo-1.jpg" alt="Customer review photo" />
              <img src="https://cdn.okendo.io/reviews/customer-photo-2.jpg" alt="Verified buyer review" />
            </div>
            <p>100% Mulberry Silk. Model is 5'8" wearing size XS.</p>
          </main>
        </body>
      </html>
    `;

    const parsed = parseProductFromHtml(
      samplePdpHtml,
      "https://www.thereformation.com/products/sculpted-mulberry-silk-bias-midi-dress"
    );

    expect(parsed.reviewImages?.length).toBe(2);
    expect(parsed.reconstruction3dSpec).toBeDefined();
    expect(parsed.reconstruction3dSpec?.slot).toBe("dress");
    expect(parsed.reconstruction3dSpec?.pbrMaterial.fabricFinish).toBe("silk_satin");
    expect(parsed.reconstruction3dSpec?.multiSourcePack.productImages.length).toBeGreaterThan(0);
    expect(parsed.reconstruction3dSpec?.multiSourcePack.reviewImages.length).toBe(2);
    expect(parsed.reconstruction3dSpec?.metricDimensions.heightMeters).toBeGreaterThan(0.9);
  });

  it("hydrates Full Store Pulls (Shopify & AliExpress live feeds) with complete 1-of-1 3D reconstruction specs", () => {
    const shopifyPulled = parseShopifyJsonProduct(
      {
        id: 99123,
        title: "Atelier Double-Breasted Bouclé Tweed Cropped Jacket",
        handle: "atelier-boucle-cropped-jacket",
        product_type: "Jackets",
        body_html: "<p>72% Cotton Bouclé Tweed, 28% Satin Lining. Cropped 19\" fit.</p>",
        variants: [
          { id: 1, title: "XS", price: "98.00", available: true },
          { id: 2, title: "S", price: "98.00", available: true },
          { id: 3, title: "M", price: "98.00", available: true },
        ],
        images: [
          { src: "https://cdn.shopify.com/s/files/1/jacket_flat.jpg", alt: "Flat-lay product cutout" },
          { src: "https://cdn.shopify.com/s/files/1/jacket_back.jpg", alt: "Back view on model" },
        ],
      },
      "us.princesspolly.com",
      "https://us.princesspolly.com"
    );

    expect(shopifyPulled.reconstruction3dSpec).toBeDefined();
    expect(shopifyPulled.reconstruction3dSpec?.slot).toBe("outerwear");
    expect(shopifyPulled.reconstruction3dSpec?.pbrMaterial.fabricFinish).toBe("boucle_tweed");
    expect(
      shopifyPulled.reconstruction3dSpec?.metricDimensions.bustCircumferenceBySizeMeters?.["S"]
    ).toBeGreaterThan(0.75);

    const aeLive = parseScrapedAliExpressSearchHits([
      {
        url: "https://www.aliexpress.com/item/1005009988776655.html",
        title: "Luxury Calfskin Leather Belted Trench Coat",
        description: "US $38.00 • 100% Supple Calfskin Leather • S Bust: 88cm Waist: 70cm Hip: 94cm",
        imageUrl: "https://ae01.alicdn.com/kf/S123456789.jpg",
      },
    ]);
    expect(aeLive.length).toBe(1);
    expect(aeLive[0].reconstruction3dSpec?.slot).toBe("outerwear");
    expect(aeLive[0].reconstruction3dSpec?.pbrMaterial.fabricFinish).toBe("calfskin_leather");
  });

  it("calibrates raw binary .glb buffers to exact metric target heights in pure Node", () => {
    const sampleGlb = path.join(
      process.cwd(),
      "public",
      "models",
      "glb",
      "items",
      "prod-ae-ivory-tweed-blazer.glb"
    );
    const raw = fs.readFileSync(sampleGlb);
    const rescaled = normalizeAndCalibrateGlbBuffer(raw, {
      targetHeightMeters: 0.62,
      roughnessFactor: 0.84,
      metalnessFactor: 0.01,
    });
    expect(rescaled.toString("ascii", 0, 4)).toBe("glTF");
    const jLen = rescaled.readUInt32LE(12);
    const gltf = JSON.parse(rescaled.subarray(20, 20 + jLen).toString("utf8"));
    const posAcc = gltf.accessors[gltf.meshes[0].primitives[0].attributes.POSITION];
    const spanY = posAcc.max[1] - posAcc.min[1];
    expect(spanY).toBeCloseTo(0.62, 3);
    expect(gltf.materials[0].doubleSided).toBe(true);
  });
});
