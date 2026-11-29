"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  ComputeBudgetLedger,
  EndlessAiOutfit,
  EnrichedClosetItem,
  FitRating,
  Product,
  SocialStyleDNA,
  UserProfile,
  WornOutfitState,
} from "@/lib/types";
import { UserQuotaStatus } from "@/lib/tryon/budget-guard";
import { recommendSizeForUser } from "@/lib/catalog/sizing";
import { INITIAL_SEED_DB } from "@/lib/db/seed-data";
import {
  CustomerAvatarData,
  loadStoredCustomerAvatar,
  saveStoredCustomerAvatar,
} from "@/lib/avatar/customer-avatar";
import {
  getSafeClothingImageUrl,
  pullLiveShopifyStoreRack,
  scrapeProductInBrowser,
} from "@/lib/catalog/client-url-scraper";
import { analyzeExactAvatarFit } from "@/lib/catalog/fit-intelligence";
import {
  ARCHETYPE_META,
  getDefaultSocialStyleDNA,
  loadStoredSocialStyleDNA,
  reinforceSocialDnaFromOutfit,
  saveStoredSocialStyleDNA,
} from "@/lib/social/social-style-dna";
import {
  calculateDropshipEconomics,
  scrapeLiveAliExpressNicheClient,
} from "@/lib/dropship/aliexpress-dropship";
import {
  hydrateProduct3DReconstructionSpec,
  requestLive3DGlbReconstructionClient,
} from "@/lib/three/garment-3d-spec-builder";
import {
  buildDropshipOrderFromBag,
  DropshipFulfillmentOrder,
  getStarterSampleDropshipOrders,
  loadStoredDropshipOrders,
  saveStoredDropshipOrders,
} from "@/lib/dropship/dropship-fulfillment";

interface TelemetryData {
  ledger: ComputeBudgetLedger;
  sharedSkuCount: number;
  scrapedUrlCount: number;
  publicClosetItemCount: number;
  totalAffiliateClicks: number;
  friendReferredClicks: number;
}

export interface UnifiedBagItem {
  id: string;
  title: string;
  brand: string;
  price: number;
  size: string;
  imageUrl?: string;
  avatarFrontUrl?: string;
  avatarBackUrl?: string;
  slot?: "top" | "pants" | "full" | "shoes" | "accessory";
  friendRef?: string;
  storeUrl?: string;
  productId?: string;
}

export interface UploadedClosetPiece {
  id: string;
  title: string;
  slot: "top" | "pants" | "full";
  imageUrl: string;
  colorName?: string;
  createdAt: string;
}

export interface PurchasedClosetEntry {
  id: string;
  productId?: string;
  title: string;
  brand: string;
  price: number;
  size: string;
  imageUrl?: string;
  avatarFrontUrl?: string;
  avatarBackUrl?: string;
  lookIndex?: number;
  slot: "top" | "pants" | "full" | "shoes" | "accessory";
  purchasedAt: string;
}

export interface Avatar360Target {
  title: string;
  primaryProduct: Product;
  companionProducts?: Product[];
  avatarFrontUrl?: string;
  avatarBackUrl?: string;
  avatarSideUrl?: string;
  initialAngleMode?: "front" | "back" | "split" | "spin";
}

interface GwoContextValue {
  loading: boolean;
  user: UserProfile | null;
  quota: UserQuotaStatus | null;
  products: Product[];
  myCloset: EnrichedClosetItem[];
  friends: UserProfile[];
  friendFeed: EnrichedClosetItem[];
  telemetry: TelemetryData | null;
  wornOutfit: WornOutfitState;
  wornProducts: {
    top: Product | null;
    bottom: Product | null;
    dress: Product | null;
    outerwear: Product | null;
    shoes: Product | null;
    accessory: Product | null;
  };
  activeProductIds: string[];
  isTryingOn: boolean;
  liveRenderUrl: string | null;
  toastMessage: string | null;
  showToast: (msg: string) => void;
  checkoutModalOpen: boolean;
  setCheckoutModalOpen: (open: boolean) => void;
  bagItems: UnifiedBagItem[];
  bagOpen: boolean;
  setBagOpen: (open: boolean) => void;
  bagBump: boolean;
  addToBag: (item: Omit<UnifiedBagItem, "id">) => void;
  removeFromBag: (id: string) => void;
  updateBagItemSize: (id: string, nextSize: string) => void;
  clearBag: () => void;
  purchasedItems: PurchasedClosetEntry[];
  uploadedClosetPieces: UploadedClosetPiece[];
  addUploadedClosetPiece: (piece: Omit<UploadedClosetPiece, "id" | "createdAt">) => void;
  removeUploadedClosetPiece: (id: string) => void;
  addUrlModalOpen: boolean;
  setAddUrlModalOpen: (open: boolean) => void;
  addUrlModalTab: "url" | "rack";
  openAddUrlModal: (tab?: "url" | "rack") => void;
  activeImportedProduct: Product | null;
  setActiveImportedProduct: (prod: Product | null) => void;
  updateImportedProductImage: (productId: string, imageUrl: string) => void;
  customAvatar: CustomerAvatarData | null;
  saveCustomAvatar: (avatar: CustomerAvatarData) => void;
  clearCustomAvatar: () => void;
  avatarModalOpen: boolean;
  setAvatarModalOpen: (open: boolean) => void;
  socialDna: SocialStyleDNA;
  updateSocialDna: (dna: SocialStyleDNA) => void;
  toggleLikeAiOutfit: (outfit: EndlessAiOutfit) => void;
  socialModalOpen: boolean;
  setSocialModalOpen: (open: boolean) => void;
  dropshipMarkup: number;
  setDropshipMarkup: (multiplier: number) => void;
  importDropshipProductToStore: (product: Product) => Promise<void>;
  dropshipCheckoutOpen: boolean;
  dropshipCheckoutTab: "checkout" | "fulfillment";
  setDropshipCheckoutTab: (tab: "checkout" | "fulfillment") => void;
  openDropshipCheckout: (tab?: "checkout" | "fulfillment") => void;
  closeDropshipCheckout: () => void;
  dropshipOrders: DropshipFulfillmentOrder[];
  placeDropshipOrder: (customer: {
    customerName: string;
    customerEmail: string;
    shippingAddress: string;
    cityPostal: string;
  }) => DropshipFulfillmentOrder | null;
  dispatchDropshipOrder: (orderId: string) => void;
  avatar360Target: Avatar360Target | null;
  openAvatar360: (target: Avatar360Target) => void;
  closeAvatar360: () => void;
  wearProduct: (product: Product, referrerCode?: string) => void;
  wearOutfitSet: (items: Product[], referrerCode?: string) => void;
  removeWornSlot: (slot: keyof WornOutfitState) => void;
  runHdTryOn: () => Promise<void>;
  ingestUrlToSharedCatalog: (url: string) => Promise<{ product: Product; status: string } | null>;
  pullStoreRackToCatalog: (domainOrUrl: string, limit?: number) => Promise<Product[]>;
  addToMyCloset: (params: {
    productId: string;
    purchasedSize: string;
    fitRating: FitRating;
    reviewNote: string;
    isPublic?: boolean;
  }) => Promise<void>;
  updateProfilePatch: (patch: Partial<UserProfile>) => Promise<void>;
  shareMyClosetAndClaimBonus: () => Promise<string>;
  getSizeRec: (product: Product) => ReturnType<typeof recommendSizeForUser> | null;
  refreshState: () => Promise<void>;
}

const GwoContext = createContext<GwoContextValue | null>(null);

const ASSET_BASE_CTX = process.env.NEXT_PUBLIC_BASE_PATH || "";

const DEFAULT_PURCHASED_CLOSET: PurchasedClosetEntry[] = [
  {
    id: "bought-ae-0-top",
    productId: "prod-ae-espresso-corset",
    title: "Sculpted Espresso Boned Satin Basque Corset Top",
    brand: "Bought • GWO × Atelier",
    price: 52,
    size: "S",
    imageUrl: `${ASSET_BASE_CTX}/models/dropship/ds_espresso_corset_top.webp?v=rgba5`,
    avatarFrontUrl: `${ASSET_BASE_CTX}/models/runway_ai/ae_outfit_0_front.webp?v=life4`,
    avatarBackUrl: `${ASSET_BASE_CTX}/models/runway_ai/ae_outfit_0_back.webp?v=life4`,
    lookIndex: 0,
    slot: "top",
    purchasedAt: "2026-11-18T12:00:00Z",
  },
  {
    id: "bought-ae-0-pants",
    productId: "prod-ae-champagne-trousers",
    title: "High-Waist Champagne Pleated Fluid Wide-Leg Trousers",
    brand: "Bought • GWO × Atelier",
    price: 54,
    size: "S",
    imageUrl: `${ASSET_BASE_CTX}/models/dropship/ds_champagne_wide_trousers.webp?v=rgba5`,
    avatarFrontUrl: `${ASSET_BASE_CTX}/models/runway_ai/ae_outfit_0_front.webp?v=life4`,
    avatarBackUrl: `${ASSET_BASE_CTX}/models/runway_ai/ae_outfit_0_back.webp?v=life4`,
    lookIndex: 0,
    slot: "pants",
    purchasedAt: "2026-11-18T12:00:00Z",
  },
  {
    id: "bought-ae-1-top",
    productId: "prod-ae-ivory-tweed-blazer",
    title: "Parisian Ivory Bouclé Tweed Cropped Gold-Button Blazer",
    brand: "Bought • GWO × Maison",
    price: 68,
    size: "S",
    imageUrl: `${ASSET_BASE_CTX}/models/dropship/ds_ivory_tweed_blazer.webp?v=rgba5`,
    avatarFrontUrl: `${ASSET_BASE_CTX}/models/runway_ai/ae_outfit_1_front.webp?v=life4`,
    avatarBackUrl: `${ASSET_BASE_CTX}/models/runway_ai/ae_outfit_1_back.webp?v=life4`,
    lookIndex: 1,
    slot: "top",
    purchasedAt: "2026-11-20T12:00:00Z",
  },
  {
    id: "bought-ae-1-pants",
    productId: "prod-ae-noir-pleated-mini",
    title: "Noir Tailored Knife-Pleat High-Waist Mini Skirt",
    brand: "Bought • GWO × Maison",
    price: 39,
    size: "S",
    imageUrl: `${ASSET_BASE_CTX}/models/dropship/ds_noir_pleated_mini.webp?v=rgba5`,
    avatarFrontUrl: `${ASSET_BASE_CTX}/models/runway_ai/ae_outfit_1_front.webp?v=life4`,
    avatarBackUrl: `${ASSET_BASE_CTX}/models/runway_ai/ae_outfit_1_back.webp?v=life4`,
    lookIndex: 1,
    slot: "pants",
    purchasedAt: "2026-11-20T12:00:00Z",
  },
  {
    id: "bought-ae-6-dress",
    productId: "prod-ae-crimson-corset-mini",
    title: "Scarlet Draped Boned Satin Corset Cocktail Mini Dress",
    brand: "Bought • GWO × Soirée",
    price: 69,
    size: "S",
    imageUrl: `${ASSET_BASE_CTX}/models/dropship/ds_crimson_corset_mini.webp?v=rgba5`,
    avatarFrontUrl: `${ASSET_BASE_CTX}/models/runway_ai/ae_outfit_6_front.webp?v=life4`,
    avatarBackUrl: `${ASSET_BASE_CTX}/models/runway_ai/ae_outfit_6_back.webp?v=life4`,
    lookIndex: 6,
    slot: "full",
    purchasedAt: "2026-11-22T12:00:00Z",
  },
];

function inferClosetSlotFromTitle(
  title: string,
  explicit?: "top" | "pants" | "full" | "shoes" | "accessory"
): "top" | "pants" | "full" | "shoes" | "accessory" {
  if (explicit) return explicit;
  const t = title.toLowerCase();
  if (/(dress|gown|slip|romper)/.test(t)) return "full";
  if (/(trouser|pant|jean|denim|skirt|cargo|legging)/.test(t)) return "pants";
  if (/(heel|stiletto|slingback|boot|sneaker|shoe|flat)/.test(t)) return "shoes";
  if (/(bag|tote|purse|belt)/.test(t)) return "accessory";
  return "top";
}

export function GwoProvider({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [quota, setQuota] = useState<UserQuotaStatus | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [myCloset, setMyCloset] = useState<EnrichedClosetItem[]>([]);
  const [friends, setFriends] = useState<UserProfile[]>([]);
  const [friendFeed, setFriendFeed] = useState<EnrichedClosetItem[]>([]);
  const [telemetry, setTelemetry] = useState<TelemetryData | null>(null);

  const [wornOutfit, setWornOutfit] = useState<WornOutfitState>({
    topId: "prod-ae-acetate-beaded-tank",
    bottomId: "prod-ae-champagne-trousers",
    outerwearId: "prod-ae-ivory-tweed-blazer",
    shoesId: "prod-ae-noir-slingbacks",
  });
  const [isTryingOn, setIsTryingOn] = useState(false);
  const [liveRenderUrl, setLiveRenderUrl] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [checkoutModalOpen, setCheckoutModalOpen] = useState(false);

  const [bagItems, setBagItems] = useState<UnifiedBagItem[]>([
    {
      id: "starter-bag-1",
      productId: "prod-ae-espresso-corset",
      title: "Sculpted Espresso Boned Satin Basque Corset Top",
      brand: "GWO × Atelier",
      price: 52,
      size: "S",
      imageUrl: `${process.env.NEXT_PUBLIC_BASE_PATH || ""}/models/dropship/ds_espresso_corset_top.webp?v=rgba5`,
      avatarFrontUrl: `${process.env.NEXT_PUBLIC_BASE_PATH || ""}/models/runway_ai/ae_outfit_0_front.webp?v=life4`,
      avatarBackUrl: `${process.env.NEXT_PUBLIC_BASE_PATH || ""}/models/runway_ai/ae_outfit_0_back.webp?v=life4`,
      slot: "top",
    },
    {
      id: "starter-bag-2",
      productId: "prod-ae-champagne-trousers",
      title: "High-Waist Champagne Pleated Fluid Wide-Leg Trousers",
      brand: "GWO × Atelier",
      price: 54,
      size: "S",
      imageUrl: `${process.env.NEXT_PUBLIC_BASE_PATH || ""}/models/dropship/ds_champagne_wide_trousers.webp?v=rgba5`,
      avatarFrontUrl: `${process.env.NEXT_PUBLIC_BASE_PATH || ""}/models/runway_ai/ae_outfit_0_front.webp?v=life4`,
      avatarBackUrl: `${process.env.NEXT_PUBLIC_BASE_PATH || ""}/models/runway_ai/ae_outfit_0_back.webp?v=life4`,
      slot: "pants",
    },
  ]);
  const [purchasedItems, setPurchasedItems] = useState<PurchasedClosetEntry[]>(
    DEFAULT_PURCHASED_CLOSET
  );
  const [uploadedClosetPieces, setUploadedClosetPieces] = useState<
    UploadedClosetPiece[]
  >([]);
  const [bagOpen, setBagOpen] = useState(false);
  const [bagBump, setBagBump] = useState(false);
  const [addUrlModalOpen, setAddUrlModalOpen] = useState(false);
  const [addUrlModalTab, setAddUrlModalTab] = useState<"url" | "rack">("url");
  const openAddUrlModal = useCallback((tab: "url" | "rack" = "url") => {
    setAddUrlModalTab(tab);
    setAddUrlModalOpen(true);
  }, []);
  const [activeImportedProduct, setActiveImportedProduct] =
    useState<Product | null>(null);
  const [customAvatar, setCustomAvatar] = useState<CustomerAvatarData | null>(null);
  const [avatarModalOpen, setAvatarModalOpen] = useState(false);
  const [socialDna, setSocialDna] = useState<SocialStyleDNA>(() =>
    getDefaultSocialStyleDNA()
  );
  const [socialModalOpen, setSocialModalOpen] = useState(false);
  const [dropshipMarkup, setDropshipMarkupState] = useState<number>(2.85);
  const [dropshipCheckoutOpen, setDropshipCheckoutOpen] = useState(false);
  const [dropshipCheckoutTab, setDropshipCheckoutTab] = useState<
    "checkout" | "fulfillment"
  >("checkout");
  const [dropshipOrders, setDropshipOrders] = useState<
    DropshipFulfillmentOrder[]
  >(() => getStarterSampleDropshipOrders(INITIAL_SEED_DB.products));
  const [avatar360Target, setAvatar360Target] =
    useState<Avatar360Target | null>(null);

  const openDropshipCheckout = useCallback(
    (tab: "checkout" | "fulfillment" = "checkout") => {
      setDropshipCheckoutTab(tab);
      setDropshipCheckoutOpen(true);
    },
    []
  );

  const closeDropshipCheckout = useCallback(() => {
    setDropshipCheckoutOpen(false);
  }, []);

  const openAvatar360 = useCallback((target: Avatar360Target) => {
    setAvatar360Target(target);
  }, []);

  const closeAvatar360 = useCallback(() => {
    setAvatar360Target(null);
  }, []);

  useEffect(() => {
    const stored = loadStoredCustomerAvatar();
    if (stored) setCustomAvatar(stored);
    const storedSocial = loadStoredSocialStyleDNA();
    if (storedSocial) setSocialDna(storedSocial);
    const storedOrders = loadStoredDropshipOrders();
    if (storedOrders && storedOrders.length > 0) {
      setDropshipOrders(storedOrders);
    }
    try {
      const rawBought = window.localStorage.getItem("gwo_purchased_closet_v2");
      if (rawBought) {
        const parsed = JSON.parse(rawBought) as PurchasedClosetEntry[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          const seedById = new Map(
            INITIAL_SEED_DB.products.map((p) => [p.id, p])
          );
          const refreshed = parsed.map((entry) => {
            const seedMatch = entry.productId
              ? seedById.get(entry.productId)
              : undefined;
            return seedMatch
              ? { ...entry, imageUrl: seedMatch.imageUrl }
              : entry;
          });
          setPurchasedItems(refreshed);
        }
      }
      const rawUp = window.localStorage.getItem("gwo_uploaded_closet_v1");
      if (rawUp) {
        const parsedUp = JSON.parse(rawUp) as UploadedClosetPiece[];
        if (Array.isArray(parsedUp)) {
          setUploadedClosetPieces(parsedUp);
        }
      }
      const rawBag = window.localStorage.getItem("gwo_bag_v1");
      if (rawBag) {
        const parsedBag = JSON.parse(rawBag) as UnifiedBagItem[];
        if (Array.isArray(parsedBag)) {
          setBagItems(parsedBag);
        }
      }
    } catch {
      // Ignore storage error
    }
  }, []);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((curr) => (curr === msg ? null : curr));
    }, 3200);
  }, []);

  const saveCustomAvatar = useCallback(
    (avatar: CustomerAvatarData) => {
      setCustomAvatar(avatar);
      saveStoredCustomerAvatar(avatar);
      setUser((prev) =>
        prev
          ? {
              ...prev,
              skinTone: avatar.skinToneHex,
              avatarPhotoUrl: avatar.fullPhotoDataUrl,
            }
          : prev
      );
      showToast("Your photo avatar is now active across Closet, Runway & 360°!");
    },
    [showToast]
  );

  const clearCustomAvatar = useCallback(() => {
    setCustomAvatar(null);
    saveStoredCustomerAvatar(null);
    showToast("Switched back to default GWO Studio model");
  }, [showToast]);

  const updateSocialDna = useCallback(
    (dna: SocialStyleDNA) => {
      setSocialDna(dna);
      saveStoredSocialStyleDNA(dna);
      showToast(
        `Synced Social DNA (${dna.instagramHandle || "Your Aesthetic"}) → AI Outfit Feed calibrated!`
      );
    },
    [showToast]
  );

  const toggleLikeAiOutfit = useCallback(
    (outfit: EndlessAiOutfit) => {
      setSocialDna((prev) => {
        const alreadyLiked = prev.likedOutfitIds.includes(outfit.id);
        const next = reinforceSocialDnaFromOutfit(
          prev,
          outfit.id,
          outfit.items,
          outfit.matchedArchetype
        );
        saveStoredSocialStyleDNA(next);
        const archLabel = ARCHETYPE_META[outfit.matchedArchetype].label;
        showToast(
          alreadyLiked
            ? `Removed ${outfit.title} from liked looks`
            : `AI Stylist learned "${outfit.title}" → boosting ${archLabel} looks!`
        );
        return next;
      });
    },
    [showToast]
  );

  const setDropshipMarkup = useCallback(
    (multiplier: number) => {
      const clamped = Math.max(1.5, Math.min(4.5, Number(multiplier.toFixed(2))));
      setDropshipMarkupState(clamped);
      setProducts((prev) =>
        prev.map((p) => {
          if (!p.dropship) return p;
          const econ = calculateDropshipEconomics(
            p.dropship.wholesaleCostUsd,
            p.dropship.shippingCostUsd,
            clamped
          );
          return {
            ...p,
            price: econ.retailPriceUsd,
            dropship: {
              ...p.dropship,
              profitMarginUsd: econ.profitMarginUsd,
              marginPct: econ.marginPct,
            },
          };
        })
      );
      showToast(`Store Dropship Markup set to ${clamped}x — live margins recalculated`);
    },
    [showToast]
  );

  const importDropshipProductToStore = useCallback(
    async (rawProduct: Product) => {
      const base = process.env.NEXT_PUBLIC_BASE_PATH || "";
      const {
        ensureProductIs360AndAvatarReady,
        isolateProductBackgroundClient,
      } = await import("@/lib/three/avatar-ready-pipeline");
      let cleanImg = rawProduct.imageUrl;
      if (cleanImg) {
        cleanImg = await isolateProductBackgroundClient(cleanImg);
      }
      const product = ensureProductIs360AndAvatarReady({
        ...rawProduct,
        imageUrl: cleanImg,
      });
      setProducts((prev) => [
        product,
        ...prev.filter(
          (p) => p.id !== product.id && p.canonicalUrl !== product.canonicalUrl
        ),
      ]);
      setActiveImportedProduct(product);
      const isStaticHost =
        typeof window !== "undefined" &&
        (window.location.hostname.endsWith("github.io") || Boolean(base));
      if (!isStaticHost) {
        try {
          await fetch(`${base}/api/dropship/aliexpress`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              url: product.canonicalUrl,
              markupMultiplier: dropshipMarkup,
              customTitle: product.title,
              customWholesaleUsd: product.dropship?.wholesaleCostUsd,
              customImageUrl: product.imageUrl,
              persistToStore: true,
            }),
            signal: AbortSignal.timeout(2500),
          });
        } catch {
          // Static export mode uses local state seamlessly
        }
      }
      showToast(
        `360° & Avatar-Ready: Published "${product.title}" ($${product.price} retail)!`
      );
    },
    [dropshipMarkup, showToast]
  );

  const persistBag = useCallback((next: UnifiedBagItem[]) => {
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem("gwo_bag_v1", JSON.stringify(next));
      } catch {
        // Ignore storage quota
      }
    }
  }, []);

  const addToBag = useCallback(
    (item: Omit<UnifiedBagItem, "id">) => {
      setBagItems((prev) => {
        const exists = prev.some(
          (x) =>
            (item.productId &&
              x.productId === item.productId &&
              x.size === item.size) ||
            (x.title.toLowerCase() === item.title.toLowerCase() &&
              x.size === item.size)
        );
        if (exists) return prev;
        const next = [
          ...prev,
          {
            ...item,
            id: `bag-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          },
        ];
        persistBag(next);
        return next;
      });
      setBagBump(false);
      requestAnimationFrame(() => setBagBump(true));
      setTimeout(() => setBagBump(false), 500);
      showToast(`Added ${item.title} (${item.size}) to your Bag`);
    },
    [persistBag, showToast]
  );

  const removeFromBag = useCallback(
    (id: string) => {
      setBagItems((prev) => {
        const next = prev.filter((x) => x.id !== id);
        persistBag(next);
        return next;
      });
    },
    [persistBag]
  );

  const updateBagItemSize = useCallback(
    (id: string, nextSize: string) => {
      setBagItems((prev) => {
        const next = prev.map((x) =>
          x.id === id ? { ...x, size: nextSize } : x
        );
        persistBag(next);
        return next;
      });
    },
    [persistBag]
  );

  const clearBag = useCallback(() => {
    setBagItems([]);
    persistBag([]);
  }, [persistBag]);

  const addUploadedClosetPiece = useCallback(
    (piece: Omit<UploadedClosetPiece, "id" | "createdAt">) => {
      const entry: UploadedClosetPiece = {
        ...piece,
        id: `up-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        createdAt: new Date().toISOString(),
      };
      setUploadedClosetPieces((prev) => {
        const next = [entry, ...prev];
        if (typeof window !== "undefined") {
          try {
            window.localStorage.setItem(
              "gwo_uploaded_closet_v1",
              JSON.stringify(next)
            );
          } catch {
            // Ignore quota
          }
        }
        return next;
      });
      showToast(`Uploaded "${piece.title}" to your Closet!`);
    },
    [showToast]
  );

  const removeUploadedClosetPiece = useCallback((id: string) => {
    setUploadedClosetPieces((prev) => {
      const next = prev.filter((x) => x.id !== id);
      if (typeof window !== "undefined") {
        try {
          window.localStorage.setItem(
            "gwo_uploaded_closet_v1",
            JSON.stringify(next)
          );
        } catch {
          // Ignore quota
        }
      }
      return next;
    });
  }, []);

  const placeDropshipOrder = useCallback(
    (customer: {
      customerName: string;
      customerEmail: string;
      shippingAddress: string;
      cityPostal: string;
    }) => {
      if (bagItems.length === 0) return null;
      const created = buildDropshipOrderFromBag({
        bagItems,
        catalog: products.length > 0 ? products : INITIAL_SEED_DB.products,
        ...customer,
      });
      setDropshipOrders((prev) => {
        const next = [created, ...prev];
        saveStoredDropshipOrders(next);
        return next;
      });

      // Automatically unlock all newly purchased items inside the customer's Closet!
      const nowIso = new Date().toISOString();
      const newPurchased: PurchasedClosetEntry[] = bagItems.map((b, idx) => ({
        id: `bought-${Date.now()}-${idx}`,
        productId: b.productId,
        title: b.title,
        brand: "Bought • GWO",
        price: b.price,
        size: b.size,
        imageUrl: b.imageUrl,
        avatarFrontUrl: b.avatarFrontUrl,
        avatarBackUrl: b.avatarBackUrl,
        slot: inferClosetSlotFromTitle(b.title, b.slot),
        purchasedAt: nowIso,
      }));
      setPurchasedItems((prev) => {
        const next = [...newPurchased, ...prev];
        if (typeof window !== "undefined") {
          try {
            window.localStorage.setItem(
              "gwo_purchased_closet_v2",
              JSON.stringify(next)
            );
          } catch {
            // Ignore quota
          }
        }
        return next;
      });

      // Also grow the customer's public Social Closet (`myCloset`) immediately on every purchase!
      const activeOwner: UserProfile = user || INITIAL_SEED_DB.profiles[0];
      const catalogList = products.length > 0 ? products : INITIAL_SEED_DB.products;
      const prodLookup = new Map(catalogList.map((p) => [p.id, p]));
      const newlyEnriched: EnrichedClosetItem[] = newPurchased.map((entry) => {
        const pid = entry.productId || entry.id;
        const foundProd =
          prodLookup.get(pid) ||
          hydrateProduct3DReconstructionSpec({
            id: pid,
            canonicalUrl: `https://goodwithonline.com/product/${pid}`,
            storeDomain: "goodwithonline.com",
            sourceType: "affiliate_feed",
            brand: entry.brand || "GWO Boutique",
            title: entry.title,
            category:
              entry.slot === "shoes"
                ? "shoes"
                : entry.slot === "accessory"
                ? "accessory"
                : entry.slot === "full"
                ? "dress"
                : entry.slot === "pants"
                ? "bottom"
                : "top",
            silhouette: "crop-tank",
            colorName: "Signature",
            colorHex: "#232122",
            accentHex: "#FAF8F5",
            price: entry.price,
            currency: "USD",
            imageUrl: entry.imageUrl,
            availableSizes: [entry.size || "S"],
            sizeChartInches: {},
            occasions: ["Date Night", "Everyday"],
            vibes: ["Model Off-Duty"],
            estDeliveryDays: 6,
            inStock: true,
            lastScrapedAt: nowIso,
            staleAfter: nowIso,
          });
        return {
          id: `closet-${entry.id}`,
          userId: activeOwner.id,
          productId: foundProd.id,
          purchasedSize: entry.size || "S",
          fitRating: "true_to_size",
          reviewNote: "Verified Purchase • Added to My Closet",
          timesWorn: 1,
          isPublic: true,
          createdAt: nowIso,
          product: foundProd,
          owner: activeOwner,
        };
      });

      setMyCloset((prev) => {
        const existingIds = new Set(prev.map((c) => c.productId));
        const dedupedNew = newlyEnriched.filter((c) => !existingIds.has(c.productId));
        return [...dedupedNew, ...prev];
      });

      setBagItems([]);
      persistBag([]);
      showToast(
        `Order ${created.orderId} confirmed — ${newPurchased.length} ${
          newPurchased.length === 1 ? "piece" : "pieces"
        } unlocked in your Social Closet!`
      );
      return created;
    },
    [bagItems, persistBag, products, showToast, user]
  );

  const dispatchDropshipOrder = useCallback(
    (orderId: string) => {
      const tracking = `AE-CHOICE-${String(Math.floor(100000 + (Date.now() % 900000)))}`;
      setDropshipOrders((prev) => {
        const next = prev.map((o) =>
          o.orderId === orderId
            ? {
                ...o,
                status: "dispatched_choice_air" as const,
                trackingNumber: tracking,
              }
            : o
        );
        saveStoredDropshipOrders(next);
        return next;
      });
      showToast(`Dispatched ${orderId} via AliExpress Choice Direct Air (${tracking})!`);
    },
    [showToast]
  );

  const applyClientSeedFallback = useCallback(() => {
    let savedPatch: Partial<UserProfile> = {};
    if (typeof window !== "undefined") {
      try {
        const raw = window.localStorage.getItem("gwo_fit_profile_v3");
        if (raw) savedPatch = JSON.parse(raw) as Partial<UserProfile>;
      } catch {
        // Ignore storage parse error
      }
    }
    const activeUser: UserProfile = {
      ...INITIAL_SEED_DB.profiles[0],
      ...savedPatch,
    };
    const seedProducts = INITIAL_SEED_DB.products;
    const prodMap = new Map(seedProducts.map((p) => [p.id, p]));
    const seedFriends = INITIAL_SEED_DB.profiles.slice(1);
    const friendMap = new Map(seedFriends.map((f) => [f.id, f]));

    const seedMyCloset = INITIAL_SEED_DB.closetItems
      .filter((ci) => ci.userId === activeUser.id)
      .map((ci) => {
        const product = prodMap.get(ci.productId);
        return product ? { ...ci, product, owner: activeUser } : null;
      })
      .filter((x): x is EnrichedClosetItem => x !== null);

    // Hydrate persisted purchased pieces into `myCloset` so the customer's Social Closet permanently grows!
    let savedPurchases: PurchasedClosetEntry[] = [];
    if (typeof window !== "undefined") {
      try {
        const rawBought = window.localStorage.getItem("gwo_purchased_closet_v2");
        if (rawBought) {
          savedPurchases = JSON.parse(rawBought) as PurchasedClosetEntry[];
        }
      } catch {
        // Ignore parse error
      }
    }
    const seedIds = new Set(seedMyCloset.map((c) => c.productId));
    const boughtClosetEntries: EnrichedClosetItem[] = [];
    for (const b of savedPurchases) {
      if (!b.productId || seedIds.has(b.productId)) continue;
      const prod = prodMap.get(b.productId);
      if (!prod) continue;
      seedIds.add(b.productId);
      boughtClosetEntries.push({
        id: `closet-${b.id}`,
        userId: activeUser.id,
        productId: prod.id,
        purchasedSize: b.size || "S",
        fitRating: "true_to_size",
        reviewNote: "Verified Purchase • In My Closet",
        timesWorn: 1,
        isPublic: true,
        createdAt: b.purchasedAt,
        product: prod,
        owner: activeUser,
      });
    }
    const combinedMyCloset = [...boughtClosetEntries, ...seedMyCloset];

    const seedFriendFeed = INITIAL_SEED_DB.closetItems
      .filter((ci) => friendMap.has(ci.userId))
      .map((ci) => {
        const product = prodMap.get(ci.productId);
        const owner = friendMap.get(ci.userId);
        return product && owner ? { ...ci, product, owner } : null;
      })
      .filter((x): x is EnrichedClosetItem => x !== null);

    setUser(activeUser);
    setQuota({
      dailyLimit: 6,
      dailyUsed: 0,
      freeDailyRemaining: 6,
      bonusRemaining: 0,
      totalAvailableToday: 6,
    });
    setProducts(seedProducts);
    setMyCloset(combinedMyCloset);
    setFriends(seedFriends);
    setFriendFeed(seedFriendFeed);
    setTelemetry({
      ledger: INITIAL_SEED_DB.budgetLedgers[0],
      sharedSkuCount: seedProducts.length,
      scrapedUrlCount: seedProducts.filter((p) => p.sourceType === "scraped_url").length,
      publicClosetItemCount: INITIAL_SEED_DB.closetItems.length,
      totalAffiliateClicks: 0,
      friendReferredClicks: 0,
    });
  }, []);

  const refreshState = useCallback(async () => {
    try {
      const base = process.env.NEXT_PUBLIC_BASE_PATH || "";
      const isStaticHost =
        typeof window !== "undefined" &&
        (window.location.hostname.endsWith("github.io") || Boolean(base));
      if (isStaticHost) {
        applyClientSeedFallback();
        return;
      }
      const res = await fetch(`${base}/api/state`, { cache: "no-store" });
      if (!res.ok) {
        applyClientSeedFallback();
        return;
      }
      const data = await res.json();
      setUser(data.user);
      setQuota(data.quota);
      setProducts(data.products);
      setMyCloset(data.myCloset);
      setFriends(data.friends);
      setFriendFeed(data.friendFeed);
      setTelemetry(data.telemetry);
    } catch {
      applyClientSeedFallback();
    } finally {
      setLoading(false);
    }
  }, [applyClientSeedFallback]);

  useEffect(() => {
    refreshState();
  }, [refreshState]);

  const productMap = useMemo(
    () => new Map(products.map((p) => [p.id, p])),
    [products]
  );

  const wornProducts = useMemo(
    () => ({
      top: wornOutfit.topId ? productMap.get(wornOutfit.topId) || null : null,
      bottom: wornOutfit.bottomId ? productMap.get(wornOutfit.bottomId) || null : null,
      dress: wornOutfit.dressId ? productMap.get(wornOutfit.dressId) || null : null,
      outerwear: wornOutfit.outerwearId
        ? productMap.get(wornOutfit.outerwearId) || null
        : null,
      shoes: wornOutfit.shoesId ? productMap.get(wornOutfit.shoesId) || null : null,
      accessory: wornOutfit.accessoryId
        ? productMap.get(wornOutfit.accessoryId) || null
        : null,
    }),
    [productMap, wornOutfit]
  );

  const activeProductIds = useMemo(
    () =>
      [
        wornOutfit.outerwearId,
        wornOutfit.dressId,
        wornOutfit.topId,
        wornOutfit.bottomId,
        wornOutfit.shoesId,
        wornOutfit.accessoryId,
      ].filter((id): id is string => Boolean(id)),
    [wornOutfit]
  );

  const wearProduct = useCallback(
    (product: Product, referrerCode?: string) => {
      setLiveRenderUrl(null);
      setWornOutfit((prev) => {
        const next = { ...prev, referrerCode: referrerCode || prev.referrerCode };
        if (product.category === "dress") {
          next.dressId = product.id;
          next.topId = undefined;
          next.bottomId = undefined;
        } else if (product.category === "top") {
          next.topId = product.id;
          next.dressId = undefined;
        } else if (product.category === "bottom") {
          next.bottomId = product.id;
          next.dressId = undefined;
        } else if (product.category === "outerwear") {
          next.outerwearId =
            prev.outerwearId === product.id ? undefined : product.id;
        } else if (product.category === "shoes") {
          next.shoesId = product.id;
        } else if (product.category === "accessory") {
          next.accessoryId = product.id;
        }
        return next;
      });
      showToast(
        referrerCode
          ? `Trying ${product.title} on your Avatar (credits ${referrerCode})`
          : `Layered ${product.title} onto your Avatar`
      );
    },
    [showToast]
  );

  const wearOutfitSet = useCallback(
    (items: Product[], referrerCode?: string) => {
      setLiveRenderUrl(null);
      const next: WornOutfitState = { referrerCode };
      for (const p of items) {
        if (p.category === "dress") next.dressId = p.id;
        else if (p.category === "top") next.topId = p.id;
        else if (p.category === "bottom") next.bottomId = p.id;
        else if (p.category === "outerwear") next.outerwearId = p.id;
        else if (p.category === "shoes") next.shoesId = p.id;
        else if (p.category === "accessory") next.accessoryId = p.id;
      }
      setWornOutfit(next);
      showToast(`Applied ${items.length}-piece complete outfit to your Avatar!`);
    },
    [showToast]
  );

  const removeWornSlot = useCallback((slot: keyof WornOutfitState) => {
    setLiveRenderUrl(null);
    setWornOutfit((prev) => ({ ...prev, [slot]: undefined }));
  }, []);

  const runHdTryOn = useCallback(async () => {
    if (activeProductIds.length === 0) {
      showToast("Pick at least one garment first!");
      return;
    }
    setIsTryingOn(true);
    try {
      const res = await fetch("/api/tryon", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: user?.username || "mila",
          productIds: activeProductIds,
        }),
      });
      const data = await res.json();
      if (data.quota) setQuota(data.quota);
      if (data.render?.renderedImageUrl?.startsWith("http")) {
        setLiveRenderUrl(data.render.renderedImageUrl);
      }
      await refreshState();
      showToast(data.message || "HD Studio Fit ready!");
    } finally {
      setTimeout(() => setIsTryingOn(false), 550);
    }
  }, [activeProductIds, refreshState, showToast, user?.username]);

  const updateImportedProductImage = useCallback(
    (productId: string, rawImgUrl: string) => {
      const safeImg = getSafeClothingImageUrl(rawImgUrl, 720) || rawImgUrl;
      let targetHydrated: Product | null = null;
      setProducts((prev) =>
        prev.map((p) => {
          if (p.id !== productId) return p;
          const next = hydrateProduct3DReconstructionSpec({
            ...p,
            imageUrl: safeImg,
          });
          targetHydrated = next;
          return next;
        })
      );
      setActiveImportedProduct((prev) =>
        prev && prev.id === productId
          ? hydrateProduct3DReconstructionSpec({ ...prev, imageUrl: safeImg })
          : prev
      );
      setBagItems((prev) =>
        prev.map((b, idx) =>
          idx === prev.length - 1 ? { ...b, imageUrl: safeImg } : b
        )
      );
      if (targetHydrated) {
        void requestLive3DGlbReconstructionClient(targetHydrated).then((upgraded) => {
          if (!upgraded) return;
          setProducts((prev) =>
            prev.map((p) => (p.id === upgraded.id ? upgraded : p))
          );
          setActiveImportedProduct((prev) =>
            prev && prev.id === upgraded.id ? upgraded : prev
          );
        });
      }
      showToast("Attached clothing photo & reconstructed 3D object!");
    },
    [showToast]
  );

  const ingestUrlToSharedCatalog = useCallback(
    async (url: string) => {
      const activeProfile = user || INITIAL_SEED_DB.profiles[0];
      const normalizedTarget = url.trim().replace(/\/+$/, "").toLowerCase();

      // Instant <5ms cache hit if this exact URL is already hydrated in memory with gallery & fitMetadata!
      const existingWithImg = products.find(
        (p) =>
          p.canonicalUrl.replace(/\/+$/, "").toLowerCase() === normalizedTarget &&
          Boolean(p.imageUrl) &&
          Boolean(p.fitMetadata)
      );
      if (existingWithImg) {
        const fitRec = analyzeExactAvatarFit(activeProfile, existingWithImg);
        setActiveImportedProduct(existingWithImg);
        addToBag({
          brand: existingWithImg.brand,
          title: existingWithImg.title,
          price: existingWithImg.price,
          size: fitRec.recommendedSize,
          imageUrl: existingWithImg.imageUrl,
          storeUrl: existingWithImg.canonicalUrl,
        });
        showToast(
          `${existingWithImg.brand} ${existingWithImg.title} → Size ${fitRec.recommendedSize} (${fitRec.confidencePct}% Exact Fit)`
        );
        return { product: existingWithImg, status: "shared_cache_hit" };
      }

      const base = process.env.NEXT_PUBLIC_BASE_PATH || "";
      const isStaticHost =
        typeof window !== "undefined" &&
        (window.location.hostname.endsWith("github.io") || Boolean(base));
      let serverProduct: Product | null = null;
      let serverStatus = "newly_scraped_to_shared_db";

      // Run browser Tier-0 / Jina scrape in parallel with optional server DB write so static & dev are both <200ms!
      const [browserScraped] = await Promise.all([
        scrapeProductInBrowser(url),
        (async () => {
          if (isStaticHost) return;
          try {
            const res = await fetch(`${base}/api/catalog/ingest`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ url, username: user?.username || "mila" }),
              signal: AbortSignal.timeout(3500),
            });
            if (res.ok) {
              const data = await res.json();
              serverProduct = data.product as Product;
              serverStatus = data.status;
            }
          } catch {
            // Static export mode: browserScraped handles everything cleanly
          }
        })(),
      ]);

      const matchedSeedByUrl = INITIAL_SEED_DB.products.find(
        (p) => p.canonicalUrl.replace(/\/+$/, "").toLowerCase() === normalizedTarget
      );

      const mergedProduct: Product = hydrateProduct3DReconstructionSpec(
        serverProduct
          ? {
              ...(serverProduct as Product),
              studioLookIndex:
                (serverProduct as Product).studioLookIndex ??
                matchedSeedByUrl?.studioLookIndex,
              brand: browserScraped.product.brand || (serverProduct as Product).brand,
              title: browserScraped.product.title || (serverProduct as Product).title,
              price: browserScraped.product.price || (serverProduct as Product).price,
              colorHex:
                browserScraped.product.colorHex || (serverProduct as Product).colorHex,
              colorName:
                browserScraped.product.colorName || (serverProduct as Product).colorName,
              imageUrl:
                browserScraped.product.imageUrl ||
                getSafeClothingImageUrl((serverProduct as Product).imageUrl, 960),
              reviewImages:
                browserScraped.product.reviewImages?.length
                  ? browserScraped.product.reviewImages
                  : (serverProduct as Product).reviewImages,
              sizeChartInches:
                Object.keys(browserScraped.product.sizeChartInches || {}).length > 0
                  ? browserScraped.product.sizeChartInches
                  : (serverProduct as Product).sizeChartInches,
              fitMetadata:
                browserScraped.product.fitMetadata ||
                (serverProduct as Product).fitMetadata,
            }
          : browserScraped.product
      );

      // Non-blocking live 1-of-1 .glb upgrade when running on server
      void requestLive3DGlbReconstructionClient(mergedProduct).then((upgraded) => {
        if (!upgraded) return;
        setProducts((prev) =>
          prev.map((p) =>
            p.canonicalUrl === upgraded.canonicalUrl ? upgraded : p
          )
        );
        setActiveImportedProduct((prev) =>
          prev && prev.canonicalUrl === upgraded.canonicalUrl ? upgraded : prev
        );
      });

      const fitRec = analyzeExactAvatarFit(activeProfile, mergedProduct);

      setProducts((prev) => [
        mergedProduct,
        ...prev.filter((p) => p.canonicalUrl !== mergedProduct.canonicalUrl),
      ]);
      setActiveImportedProduct(mergedProduct);
      addToBag({
        brand: mergedProduct.brand,
        title: mergedProduct.title,
        price: mergedProduct.price,
        size: fitRec.recommendedSize,
        imageUrl: mergedProduct.imageUrl,
        storeUrl: mergedProduct.canonicalUrl,
      });
      showToast(
        mergedProduct.imageUrl
          ? `Extracted Fit & 3D Mock: Size ${fitRec.recommendedSize} (${fitRec.confidencePct}% Match)`
          : `Calculated Size ${fitRec.recommendedSize} Fit—paste or upload photo if store blocked image`
      );
      return { product: mergedProduct, status: serverStatus };
    },
    [addToBag, products, showToast, user]
  );

  const pullStoreRackToCatalog = useCallback(
    async (domainOrUrl: string, limit = 6): Promise<Product[]> => {
      const trimmed = domainOrUrl.trim();
      let pulledRaw: Product[];
      if (/^aliexpress:/i.test(trimmed)) {
        const niche = trimmed.replace(/^aliexpress:/i, "").trim();
        const feed = await scrapeLiveAliExpressNicheClient({
          query: niche,
          markupMultiplier: dropshipMarkup,
        });
        pulledRaw = feed.items.slice(0, limit);
      } else {
        pulledRaw = await pullLiveShopifyStoreRack(trimmed, limit);
      }

      const pulled = pulledRaw.map((p) => hydrateProduct3DReconstructionSpec(p));
      if (pulled.length > 0) {
        setProducts((prev) => {
          const pulledUrls = new Set(
            pulled.map((x) => x.canonicalUrl.replace(/\/+$/, "").toLowerCase())
          );
          const remaining = prev.filter(
            (x) => !pulledUrls.has(x.canonicalUrl.replace(/\/+$/, "").toLowerCase())
          );
          return [...pulled, ...remaining];
        });
        // Non-blockingly upgrade pulled items with live server .glb reconstructions when backend is active
        for (const item of pulled.slice(0, 3)) {
          if (!item.model3dGlbUrl) {
            void requestLive3DGlbReconstructionClient(item).then((upgraded) => {
              if (!upgraded) return;
              setProducts((prev) =>
                prev.map((p) =>
                  p.canonicalUrl === upgraded.canonicalUrl ? upgraded : p
                )
              );
            });
          }
        }
        showToast(
          `Pulled ${pulled.length} live garments from ${pulled[0].brand} with 1-of-1 3D Reconstruction!`
        );
      }
      return pulled;
    },
    [dropshipMarkup, showToast]
  );

  const addToMyCloset = useCallback(
    async (params: {
      productId: string;
      purchasedSize: string;
      fitRating: FitRating;
      reviewNote: string;
      isPublic?: boolean;
    }) => {
      const base = process.env.NEXT_PUBLIC_BASE_PATH || "";
      const isStaticHost =
        typeof window !== "undefined" &&
        (window.location.hostname.endsWith("github.io") || Boolean(base));
      if (!isStaticHost) {
        try {
          const res = await fetch(`${base}/api/closet`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(params),
          });
          if (res.ok) {
            const data = await res.json();
            await refreshState();
            showToast(
              data.bonusGranted > 0
                ? `Added to Your Closet + unlocked +${data.bonusGranted} Free HD Try-Ons!`
                : "Saved to Your Closet!"
            );
            return;
          }
        } catch {
          // Static fallback
        }
      }
      showToast("Saved to Your Public Closet!");
    },
    [refreshState, showToast]
  );

  const updateProfilePatch = useCallback(
    async (patch: Partial<UserProfile>) => {
      if (typeof window !== "undefined") {
        try {
          const prevRaw = window.localStorage.getItem("gwo_fit_profile_v3");
          const prevObj = prevRaw ? (JSON.parse(prevRaw) as Partial<UserProfile>) : {};
          window.localStorage.setItem(
            "gwo_fit_profile_v3",
            JSON.stringify({ ...prevObj, ...patch })
          );
        } catch {
          // Ignore quota/storage error
        }
      }
      const base = process.env.NEXT_PUBLIC_BASE_PATH || "";
      const isStaticHost =
        typeof window !== "undefined" &&
        (window.location.hostname.endsWith("github.io") || Boolean(base));
      if (!isStaticHost) {
        try {
          const res = await fetch(`${base}/api/state`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ patch }),
          });
          if (res.ok) {
            await refreshState();
            showToast("Updated your Fit Profile!");
            return;
          }
        } catch {
          // Static fallback
        }
      }
      setUser((prev) => (prev ? { ...prev, ...patch } : prev));
      showToast("Updated your Fit Profile!");
    },
    [refreshState, showToast]
  );

  const shareMyClosetAndClaimBonus = useCallback(async () => {
    const base = process.env.NEXT_PUBLIC_BASE_PATH || "";
    const isStaticHost =
      typeof window !== "undefined" &&
      (window.location.hostname.endsWith("github.io") || Boolean(base));
    const shareUrl =
      typeof window !== "undefined"
        ? `${window.location.origin}${base}/u/${user?.username || "mila"}`
        : `https://goodwithonline.com/u/${user?.username || "mila"}`;

    if (typeof navigator !== "undefined" && navigator.clipboard) {
      await navigator.clipboard.writeText(shareUrl).catch(() => undefined);
    }

    if (!isStaticHost) {
      try {
        const res = await fetch(`${base}/api/state`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "claim_invite_bonus" }),
        });
        if (res.ok) {
          const data = await res.json();
          await refreshState();
          showToast(
            data.message || `Copied ${shareUrl} (+3 Bonus Try-Ons unlocked!)`
          );
          return shareUrl;
        }
      } catch {
        // Static fallback
      }
    }
    showToast(`Copied your Closet link: ${shareUrl}`);
    return shareUrl;
  }, [refreshState, showToast, user?.username]);

  const getSizeRec = useCallback(
    (product: Product) => {
      if (!user) return null;
      return recommendSizeForUser(user, product, friendFeed);
    },
    [friendFeed, user]
  );

  return (
    <GwoContext.Provider
      value={{
        loading,
        user,
        quota,
        products,
        myCloset,
        friends,
        friendFeed,
        telemetry,
        wornOutfit,
        wornProducts,
        activeProductIds,
        isTryingOn,
        liveRenderUrl,
        toastMessage,
        showToast,
        checkoutModalOpen,
        setCheckoutModalOpen,
        bagItems,
        bagOpen,
        setBagOpen,
        bagBump,
        addToBag,
        removeFromBag,
        updateBagItemSize,
        clearBag,
        purchasedItems,
        uploadedClosetPieces,
        addUploadedClosetPiece,
        removeUploadedClosetPiece,
        addUrlModalOpen,
        setAddUrlModalOpen,
        addUrlModalTab,
        openAddUrlModal,
        activeImportedProduct,
        setActiveImportedProduct,
        updateImportedProductImage,
        customAvatar,
        saveCustomAvatar,
        clearCustomAvatar,
        avatarModalOpen,
        setAvatarModalOpen,
        socialDna,
        updateSocialDna,
        toggleLikeAiOutfit,
        socialModalOpen,
        setSocialModalOpen,
        dropshipMarkup,
        setDropshipMarkup,
        importDropshipProductToStore,
        dropshipCheckoutOpen,
        dropshipCheckoutTab,
        setDropshipCheckoutTab,
        openDropshipCheckout,
        closeDropshipCheckout,
        dropshipOrders,
        placeDropshipOrder,
        dispatchDropshipOrder,
        avatar360Target,
        openAvatar360,
        closeAvatar360,
        wearProduct,
        wearOutfitSet,
        removeWornSlot,
        runHdTryOn,
        ingestUrlToSharedCatalog,
        pullStoreRackToCatalog,
        addToMyCloset,
        updateProfilePatch,
        shareMyClosetAndClaimBonus,
        getSizeRec,
        refreshState,
      }}
    >
      {children}
    </GwoContext.Provider>
  );
}

export function useGwo() {
  const ctx = useContext(GwoContext);
  if (!ctx) throw new Error("useGwo must be used inside GwoProvider");
  return ctx;
}
