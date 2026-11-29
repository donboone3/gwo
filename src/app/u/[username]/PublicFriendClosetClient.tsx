"use client";

import React, { useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import {
  ArrowLeft,
  Check,
  HeartHandshake,
  Lock,
  Share2,
  ShoppingBag,
  Sparkles,
} from "lucide-react";
import { UnifiedGwoNav } from "@/components/layout/UnifiedGwoNav";
import { Interactive3DAvatarStage } from "@/components/three/Interactive3DAvatarStage";
import { useGwo } from "@/context/GwoAppContext";
import { ProductCard } from "@/components/shop/ProductCard";
import { calculateBodyTwinSimilarity } from "@/lib/catalog/sizing";
import { deriveFullBodyDimensionsFromProfile } from "@/lib/three/body-scan-analyzer";
import { Worn3DPieceSpec } from "@/lib/three/parametric-3d-engine";
import { Product } from "@/lib/types";

export default function PublicFriendClosetClient() {
  const params = useParams<{ username: string }>();
  const router = useRouter();
  const targetHandle = String(params?.username || "mila").toLowerCase();

  const {
    user,
    friends,
    myCloset,
    friendFeed,
    wearOutfitSet,
    shareMyClosetAndClaimBonus,
    addToBag,
  } = useGwo();

  const [copiedLink, setCopiedLink] = useState(false);
  const [previewOverrideIds, setPreviewOverrideIds] = useState<string[] | null>(
    null
  );

  const isSelf = user?.username.toLowerCase() === targetHandle;
  const owner = isSelf
    ? user
    : friends.find((f) => f.username.toLowerCase() === targetHandle) || null;

  const items = useMemo(() => {
    if (!owner) return [];
    return isSelf
      ? myCloset
      : friendFeed.filter((i) => i.userId === owner.id);
  }, [friendFeed, isSelf, myCloset, owner]);

  const ownerBodyDims = useMemo(() => {
    if (!owner) {
      return {
        heightInches: 62,
        shoulderInches: 14.6,
        bustInches: 32.25,
        underbustInches: 28,
        waistInches: 27,
        hipsInches: 34,
        inseamInches: 28,
        shoeSize: "7.5",
        skinToneHex: "#D4A586",
        hairStyle: "waves-espresso" as const,
      };
    }
    return deriveFullBodyDimensionsFromProfile(owner);
  }, [owner]);

  const activeWornSpecs: Worn3DPieceSpec[] = useMemo(() => {
    const sourceProducts: Product[] = previewOverrideIds
      ? items
          .filter((entry) => previewOverrideIds.includes(entry.product.id))
          .map((entry) => entry.product)
      : items.map((entry) => entry.product);

    return sourceProducts.map((p) => {
      const matchedItem = items.find((i) => i.product.id === p.id);
      return {
        product: p,
        selectedSize: matchedItem?.purchasedSize || "S",
      };
    });
  }, [items, previewOverrideIds]);

  if (!owner) {
    return (
      <div className="min-h-svh bg-[#FAF8FA]">
        <UnifiedGwoNav />
        <div className="max-w-3xl mx-auto px-6 py-12 space-y-4">
          <p className="text-sm text-[#6E6762]">
            Closet @{targetHandle} not found.
          </p>
          <Link href="/friends" className="text-xs font-semibold underline">
            Back to Friends&apos; Closets
          </Link>
        </div>
      </div>
    );
  }

  const twinScore =
    user && !isSelf ? calculateBodyTwinSimilarity(user, owner) : 100;

  const handleShareProfile = async () => {
    if (isSelf) {
      await shareMyClosetAndClaimBonus();
    } else if (typeof window !== "undefined") {
      const url = window.location.href;
      await navigator.clipboard?.writeText(url).catch(() => undefined);
    }
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2600);
  };

  return (
    <div className="min-h-svh bg-[#FAF7F9] text-[#181615] flex flex-col">
      <UnifiedGwoNav />

      <div className="max-w-6xl w-full mx-auto px-4 sm:px-8 py-6 sm:py-8 space-y-6">
        <div className="flex items-center justify-between gap-3">
          <Link
            href={isSelf ? "/closet" : "/friends"}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#6E6762] hover:text-[#181615]"
          >
            <ArrowLeft className="w-3.5 h-3.5" />{" "}
            {isSelf ? "Back to My 3D Studio" : "Back to Community Closets"}
          </Link>

          <button
            type="button"
            onClick={() => void handleShareProfile()}
            className="px-4 py-2 rounded-full bg-white border border-[#E6DFD7] hover:border-[#9E2A5B] text-xs font-bold text-[#181615] inline-flex items-center gap-1.5 cursor-pointer transition shadow-2xs"
          >
            {copiedLink ? (
              <>
                <Check className="w-3.5 h-3.5 text-[#15803D]" /> Copied Closet Link ✓
              </>
            ) : (
              <>
                <Share2 className="w-3.5 h-3.5 text-[#9E2A5B]" /> Share @{owner.username}&apos;s Closet
              </>
            )}
          </button>
        </div>

        {/* Social Closet Header + Interactive 3D Showcase */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          {/* Left: Live 360° 3D Avatar Wearing Owned Closet Pieces */}
          <div className="lg:col-span-5 rounded-3xl bg-white border border-[#EADAE2] overflow-hidden flex flex-col shadow-2xs">
            <div className="px-5 pt-4 pb-2 flex items-center justify-between border-b border-black/[0.04]">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#9E2A5B]">
                @{owner.username} • Live 3D Closet Look
              </span>
              {previewOverrideIds && (
                <button
                  type="button"
                  onClick={() => setPreviewOverrideIds(null)}
                  className="text-[11px] font-semibold text-[#6E6762] hover:text-[#181615] underline cursor-pointer"
                >
                  Show Full Closet Outfit
                </button>
              )}
            </div>
            <div className="relative h-[470px] sm:h-[520px] w-full bg-white">
              <Interactive3DAvatarStage
                mode="avatar"
                dimensions={ownerBodyDims}
                wornPieces={activeWornSpecs}
                showHud
                compactHud
              />
            </div>
          </div>

          {/* Right: Social Profile Bio, Owned Stats & Quick Actions */}
          <div className="lg:col-span-7 rounded-3xl bg-white border border-[#EADAE2] p-6 sm:p-8 flex flex-col justify-between gap-6 shadow-2xs">
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3.5">
                  <span
                    className="w-14 h-14 rounded-full border-2 border-[#EADAE2] flex items-center justify-center text-lg font-bold text-[#181615] shrink-0"
                    style={{ backgroundColor: owner.skinTone }}
                  >
                    {owner.displayName[0]}
                  </span>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h1 className="font-editorial text-2xl sm:text-3xl font-semibold text-[#181615]">
                        {owner.displayName}&apos;s Closet
                      </h1>
                      <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#FCECF3] text-[#9E2A5B]">
                        {items.length} {items.length === 1 ? "Piece" : "Pieces"} Owned
                      </span>
                      {!isSelf && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#E7F1EC] text-[#2B5942]">
                          <HeartHandshake className="w-3.5 h-3.5" /> {twinScore}% Body Twin
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-[#6E6762] mt-0.5">
                      @{owner.username} • {Math.floor(owner.heightInches / 12)}&apos;
                      {Math.round(owner.heightInches % 12)}&quot; • {owner.bustInches}&quot; Bust •{" "}
                      {owner.waistInches}&quot; Waist • {owner.hipsInches}&quot; Hips • Shoe {owner.shoeSize}
                    </p>
                  </div>
                </div>
              </div>

              <p className="text-sm text-[#4A4440] leading-relaxed">
                {owner.bio}
              </p>

              <div className="grid grid-cols-3 gap-3 pt-1">
                <div className="p-3.5 rounded-2xl bg-[#FAF7F9] border border-[#EADAE2]">
                  <p className="text-lg font-extrabold text-[#181615]">
                    {items.length}
                  </p>
                  <p className="text-[11px] font-medium text-[#6E6762]">
                    Owned Pieces
                  </p>
                </div>
                <div className="p-3.5 rounded-2xl bg-[#FAF7F9] border border-[#EADAE2]">
                  <p className="text-lg font-extrabold text-[#9E2A5B]">
                    {twinScore}%
                  </p>
                  <p className="text-[11px] font-medium text-[#6E6762]">
                    {isSelf ? "Verified Scan" : "Body-Twin Match"}
                  </p>
                </div>
                <div className="p-3.5 rounded-2xl bg-[#FAF7F9] border border-[#EADAE2]">
                  <p className="text-sm font-extrabold text-[#181615] truncate pt-0.5">
                    {owner.referralCode}
                  </p>
                  <p className="text-[11px] font-medium text-[#6E6762]">
                    10% Friend Code
                  </p>
                </div>
              </div>
            </div>

            {owner.isClosetPublic && items.length > 0 && (
              <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-black/[0.06]">
                <button
                  type="button"
                  onClick={() => {
                    wearOutfitSet(
                      items.map((i) => i.product),
                      owner.referralCode
                    );
                    router.push("/closet");
                  }}
                  className="px-5 py-3 rounded-full text-xs font-bold bg-[#9E2A5B] hover:bg-[#84204B] text-white inline-flex items-center gap-1.5 cursor-pointer transition"
                >
                  <Sparkles className="w-3.5 h-3.5" />{" "}
                  {isSelf
                    ? "Open & Style in My 3D Closet"
                    : "Try Her Closet Outfit On My Body"}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    items.slice(0, 4).forEach((entry) => {
                      addToBag({
                        productId: entry.product.id,
                        brand: entry.product.brand || "GWO Boutique",
                        title: entry.product.title,
                        price: entry.product.price,
                        size: entry.purchasedSize || "S",
                        imageUrl: entry.product.imageUrl,
                        slot:
                          entry.product.category === "bottom"
                            ? "pants"
                            : entry.product.category === "dress"
                            ? "full"
                            : entry.product.category === "shoes"
                            ? "shoes"
                            : entry.product.category === "accessory"
                            ? "accessory"
                            : "top",
                      });
                    });
                    router.push("/checkout");
                  }}
                  className="px-5 py-3 rounded-full text-xs font-bold bg-[#181615] hover:bg-[#2F2B29] text-white inline-flex items-center gap-1.5 cursor-pointer transition"
                >
                  <ShoppingBag className="w-3.5 h-3.5" /> Buy Full Closet Look
                </button>
              </div>
            )}
          </div>
        </section>

        {/* Owned Closet Collection Grid */}
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base sm:text-lg font-bold text-[#181615]">
              Owned & Purchased Pieces ({items.length})
            </h2>
            <span className="text-xs text-[#6E6762]">
              Tap any piece to preview on @{owner.username}&apos;s 3D avatar or try on yours
            </span>
          </div>

          {!owner.isClosetPublic && !isSelf ? (
            <div className="rounded-2xl bg-white border border-[#E6DFD7] p-10 text-center space-y-2">
              <Lock className="w-6 h-6 mx-auto text-[#8C837B]" />
              <p className="text-sm font-semibold text-[#181615]">
                @{owner.username}&apos;s closet is currently set to Private.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-5">
              {items.map((entry) => (
                <div key={entry.id} className="space-y-2">
                  <ProductCard
                    product={entry.product}
                    referrerCode={owner.referralCode}
                    friendBadgeText={`Owned • Size ${entry.purchasedSize} (Worn ${entry.timesWorn}x)`}
                    friendNote={entry.reviewNote}
                  />
                  <button
                    type="button"
                    onClick={() => setPreviewOverrideIds([entry.product.id])}
                    className="w-full py-2 px-3 rounded-xl bg-white hover:bg-[#FCECF3] border border-[#EADAE2] text-[11px] font-bold text-[#9E2A5B] cursor-pointer transition"
                  >
                    Solo Preview on @{owner.username}&apos;s 3D Avatar ↑
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
