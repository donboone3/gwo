export type GarmentCategory =
  | "top"
  | "bottom"
  | "dress"
  | "outerwear"
  | "shoes"
  | "accessory";

export type GarmentSilhouette =
  | "crop-tank"
  | "sports-bra"
  | "oversized-hoodie"
  | "baby-tee"
  | "cardigan"
  | "leggings"
  | "cargo-pants"
  | "mini-skirt"
  | "wide-denim"
  | "slip-dress"
  | "mini-dress"
  | "cropped-jacket"
  | "sneakers"
  | "ballet-flats"
  | "shoulder-bag";

export type FitRating = "runs_small" | "true_to_size" | "runs_large";

export type FabricStretchLevel = "rigid" | "low" | "medium" | "high";

export type GarmentCutType = "body-hugging" | "fitted" | "regular" | "oversized";

export type HemLandingType =
  | "cropped"
  | "natural-waist"
  | "hip"
  | "mini"
  | "midi"
  | "maxi"
  | "ankle"
  | "full-length";

export interface StoreModelStats {
  rawText?: string;
  heightInches?: number;
  heightDisplay?: string;
  wornSize?: string;
  bustInches?: number;
  waistInches?: number;
  hipsInches?: number;
}

export interface ProductGalleryAngle {
  url: string;
  label: string;
}

export interface ProductFitMetadata {
  descriptionSummary?: string;
  fitNotes: string[];
  fabricComposition?: string;
  fabricWeightGsm?: number;
  elastanePct?: number;
  stretchMaxPct?: number;
  stretchLevel: FabricStretchLevel;
  cutType: GarmentCutType;
  storeFitTendency: FitRating;
  hemLanding?: HemLandingType;
  inseamInches?: number;
  riseInches?: number;
  heelHeightInches?: number;
  strapDropInches?: number;
  hasAdjustableBack?: boolean;
  garmentLengthBySizeInches?: Record<string, number>;
  shoulderWidthBySizeInches?: Record<string, number>;
  modelStats?: StoreModelStats;
  galleryImages?: ProductGalleryAngle[];
}

export interface SizeMeasurementSpec {
  bustMin?: number;
  bustMax?: number;
  waistMin?: number;
  waistMax?: number;
  hipsMin?: number;
  hipsMax?: number;
  /** Physical flat-doubled garment circumference & length specs (in inches) */
  garmentBustIn?: number;
  garmentWaistIn?: number;
  garmentHipsIn?: number;
  shoulderWidthIn?: number;
  lengthIn?: number;
  inseamIn?: number;
  riseIn?: number;
  sleeveIn?: number;
  /** Footwear & Accessory physical measurements (in inches) */
  footLengthIn?: number;
  heelHeightIn?: number;
  widthIn?: number;
  heightIn?: number;
  depthIn?: number;
  strapDropIn?: number;
}

export interface DropshipListingSpec {
  supplierPlatform: "aliexpress";
  aliexpressItemId: string;
  supplierName: string;
  supplierUrl: string;
  supplierRating: number; // e.g. 4.9
  ordersCount: number; // e.g. 2450
  qualityTier: "Top 1% Gold Boutique" | "AliExpress Choice Verified";
  wholesaleCostUsd: number;
  shippingCostUsd: number;
  profitMarginUsd: number;
  marginPct: number;
  shippingMethod: string;
  /** Maps Customer US Size (e.g. "S") -> AliExpress Supplier Tag (e.g. "M") when boutique uses Asian sizing */
  cnSizeTagMap?: Record<string, string>;
}

export type Garment3DSlotId =
  | "top"
  | "bottom"
  | "dress"
  | "outerwear"
  | "shoes"
  | "bag"
  | "belt";

export interface Garment3DPbrMaterialSpec {
  roughness: number;
  metalness: number;
  sheen: number;
  clearcoat: number;
  doubleSided: boolean;
  fabricFinish:
    | "matte_weave"
    | "silk_satin"
    | "boucle_tweed"
    | "calfskin_leather"
    | "patent_gloss"
    | "metallic_foil"
    | "denim_twill"
    | "knit_rib";
}

export interface Garment3DMetricDimensions {
  /** Baseline (Size S / default size) bounding width, height, and depth in physical meters */
  widthMeters: number;
  heightMeters: number;
  depthMeters: number;
  /** Calibrated per-size physical circumferences & lengths in meters */
  bustCircumferenceBySizeMeters?: Record<string, number>;
  waistCircumferenceBySizeMeters?: Record<string, number>;
  hipsCircumferenceBySizeMeters?: Record<string, number>;
  lengthBySizeMeters?: Record<string, number>;
  shoulderWidthBySizeMeters?: Record<string, number>;
  inseamMeters?: number;
  riseMeters?: number;
  heelHeightMeters?: number;
  strapDropMeters?: number;
}

export interface Garment3DMultiSourcePack {
  /** Isolated studio cutout / flat-lay product images */
  productImages: string[];
  /** On-model front, side, and back lookbook images */
  modelImages: string[];
  /** Customer review images extracted from listing / PDP */
  reviewImages: string[];
  /** Product construction description & fit notes */
  descriptionText: string;
  /** Fabric composition, GSM weight, and stretch metadata */
  fabricSpecText: string;
  /** Provenance of sizing table */
  sizeChartSource: "scraped_table" | "supplier_calibrated" | "category_graded";
}

export interface Garment3DReconstructionSpec {
  specVersion: "gwo-1of1-3d-v1";
  provider: "tripo_h3_1_glb" | "parametric_pbr_3d_mesh";
  status: "ready" | "reconstructing";
  slot: Garment3DSlotId;
  metricDimensions: Garment3DMetricDimensions;
  pbrMaterial: Garment3DPbrMaterialSpec;
  multiSourcePack: Garment3DMultiSourcePack;
}

export interface Product {
  id: string;
  canonicalUrl: string;
  brand: string;
  storeDomain: string;
  title: string;
  category: GarmentCategory;
  silhouette: GarmentSilhouette;
  colorName: string;
  colorHex: string;
  accentHex: string;
  price: number;
  currency: string;
  imageUrl?: string;
  studioLookIndex?: number;
  /** Reconstructed 1-of-1 wearable 3D .glb URL calibrated in metric avatar coordinates */
  model3dGlbUrl?: string;
  /** Standalone 1-of-1 3D .glb URL for Item 360° showroom inspection */
  standalone3dGlbUrl?: string;
  /** Customer review photos extracted from PDP / supplier listing */
  reviewImages?: string[];
  /** Complete multi-source 1-of-1 3D reconstruction spec (images, model angles, reviews, fabric PBR, metric size chart) */
  reconstruction3dSpec?: Garment3DReconstructionSpec;
  /** Optional dedicated All-Intra 360° Higgsfield MP4 turntable URL */
  turntableMp4Url?: string;
  turntablePosterUrl?: string;
  fitMetadata?: ProductFitMetadata;
  dropship?: DropshipListingSpec;
  occasions: string[];
  vibes: string[];
  availableSizes: string[];
  sizeChartInches: Record<string, SizeMeasurementSpec>;
  estDeliveryDays: number;
  inStock: boolean;
  sourceType: "affiliate_feed" | "scraped_url" | "aliexpress_dropship";
  addedByUsername?: string;
  lastScrapedAt: string;
  staleAfter: string;
}

export interface UserProfile {
  id: string;
  username: string;
  displayName: string;
  bio: string;
  avatarPhotoUrl?: string;
  skinTone: string;
  hairStyle: "waves-espresso" | "sleek-bun-blonde" | "curls-warm" | "straight-auburn";
  heightInches: number;
  bustInches: number;
  underbustInches?: number;
  waistInches: number;
  hipsInches: number;
  shoulderInches?: number;
  inseamInches?: number;
  shoeSize: string;
  pinterestVibe: string;
  isClosetPublic: boolean;
  referralCode: string;
  dailyTryonsUsed: number;
  bonusTryons: number;
  quotaResetDate: string;
}

export interface ClosetItem {
  id: string;
  userId: string;
  productId: string;
  purchasedSize: string;
  fitRating: FitRating;
  reviewNote: string;
  isPublic: boolean;
  timesWorn: number;
  createdAt: string;
}

export interface EnrichedClosetItem extends ClosetItem {
  product: Product;
  owner: UserProfile;
}

export interface BodyTwinMatch {
  friend: UserProfile;
  similarityScore: number; // 0-100
  closetItem?: ClosetItem;
  summary: string;
}

export interface SizeRecommendation {
  recommendedSize: string;
  confidence: "high" | "medium";
  chartNote: string;
  bodyTwin?: BodyTwinMatch;
}

export interface WornOutfitState {
  topId?: string;
  bottomId?: string;
  dressId?: string;
  outerwearId?: string;
  shoesId?: string;
  accessoryId?: string;
  referrerCode?: string;
}

export interface TryOnRender {
  id: string;
  cacheKey: string;
  userId: string;
  productIds: string[];
  renderedImageUrl?: string;
  fitPromptUsed?: string;
  provider: "fashn_fal" | "studio_composite";
  costUsd: number;
  cached: boolean;
  createdAt: string;
}

export interface ComputeBudgetLedger {
  monthKey: string;
  capUsd: number;
  spentUsd: number;
  paidRenders: number;
  cacheHits: number;
  updatedAt: string;
}

export interface AffiliateClick {
  id: string;
  productId: string;
  referrerCode?: string;
  clickedByUserId?: string;
  destinationUrl: string;
  createdAt: string;
}

export interface OutfitSuggestion {
  id: string;
  title: string;
  occasion: string;
  vibe: string;
  items: Product[];
  ownedItemIds: string[];
  netCostToBuy: number;
  totalValue: number;
  maxDeliveryDays: number;
  stylistRationale: string;
}

export type SocialStyleArchetype =
  | "siren_glam"
  | "model_off_duty"
  | "old_money_tailored"
  | "clean_athleisure"
  | "coquette_romantic"
  | "streetwear_luxe";

export interface SocialStyleDNA {
  instagramHandle?: string;
  tiktokHandle?: string;
  pinterestBoard?: string;
  archetypeScores: Record<SocialStyleArchetype, number>;
  primaryArchetype: SocialStyleArchetype;
  secondaryArchetype: SocialStyleArchetype;
  extractedPaletteHex: string[];
  glamSlider: number; // 0 = Daylight Casual, 100 = Night-Out Glam
  edgeSlider: number; // 0 = Soft Romantic, 100 = Sculpted Siren/Edge
  likedProductIds: string[];
  likedOutfitIds: string[];
  uploadedGridThumbs?: string[];
  styleSummary: string;
  updatedAt: string;
}

export interface EndlessAiOutfit extends OutfitSuggestion {
  sequenceNumber: number;
  socialDnaMatchPct: number;
  colorHarmonyScore: number;
  matchedArchetype: SocialStyleArchetype;
  petiteProportionNote: string;
  perItemSizes: Record<string, { usSize: string; supplierTag?: string }>;
  dropshipPieceCount: number;
  totalWholesaleCostUsd: number;
  totalStoreProfitUsd: number;
}

export interface LocalDatabaseSchema {
  profiles: UserProfile[];
  friendships: Array<{ userId: string; friendId: string }>;
  products: Product[];
  closetItems: ClosetItem[];
  tryonRenders: TryOnRender[];
  budgetLedgers: ComputeBudgetLedger[];
  affiliateClicks: AffiliateClick[];
}
