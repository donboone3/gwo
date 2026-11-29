"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  CreditCard,
  Loader2,
  Lock,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Tag,
  Trash2,
  Truck,
} from "lucide-react";
import { UnifiedGwoNav } from "@/components/layout/UnifiedGwoNav";
import { UnifiedBagItem, useGwo } from "@/context/GwoAppContext";
import { formatCompactProductTitle } from "@/lib/catalog/compact-title";

interface ConfirmedReceipt {
  orderId: string;
  transactionId?: string;
  gatewayLabel: string;
  paymentSummary: string;
  customerName: string;
  customerEmail: string;
  shippingDestination: string;
  estimatedDelivery: string;
  items: UnifiedBagItem[];
  subtotalUsd: number;
  discountUsd: number;
  shippingUsd: number;
  totalUsd: number;
}

const PROMO_RATES: Record<string, number> = {
  GWO10: 0.1,
  WELCOME10: 0.1,
  "MILA-GWO": 0.1,
  "MAYA-GWO": 0.1,
  "CHLOE-GWO": 0.1,
  "SOFIA-GWO": 0.1,
};

function isFootwearItem(title: string, slot?: string): boolean {
  return (
    slot === "shoes" ||
    /\b(boot|heel|stiletto|slingback|sneaker|shoe|sandal|pump|loafer|flat|mule|wedge|platform)(?:s|es)?\b/i.test(
      title
    )
  );
}

function isAccessoryOneSize(title: string, slot?: string): boolean {
  return (
    slot === "accessory" ||
    /\b(bag|tote|clutch|purse|crossbody|shoulder|belt|wallet|scarf)(?:s|es)?\b/i.test(
      title
    )
  );
}

function detectCardBrand(digits: string): string {
  if (digits.startsWith("4")) return "Visa";
  if (/^5[1-5]/.test(digits) || /^2[2-7]/.test(digits)) return "Mastercard";
  if (/^3[47]/.test(digits)) return "Amex";
  if (digits.startsWith("6")) return "Discover";
  return "Card";
}

function formatCardInput(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(0, 16);
  return digits.replace(/(\d{4})(?=\d)/g, "$1 ");
}

function formatExpiryInput(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(0, 4);
  if (digits.length <= 2) return digits;
  return `${digits.slice(0, 2)}/${digits.slice(2)}`;
}

export function GwoCheckoutExperience() {
  const router = useRouter();
  const {
    bagItems,
    addToBag,
    removeFromBag,
    updateBagItemSize,
    placeDropshipOrder,
    shareMyClosetAndClaimBonus,
    wearOutfitSet,
    products,
    wornProducts,
    getSizeRec,
    user,
  } = useGwo();
  const [sharedPurchaseCopied, setSharedPurchaseCopied] = useState(false);

  const [activeGateway, setActiveGateway] = useState<
    "square" | "stripe" | "direct"
  >("direct");
  const [gatewayEnv, setGatewayEnv] = useState<"production" | "sandbox">(
    "sandbox"
  );

  // Customer & Shipping state
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [addressLine1, setAddressLine1] = useState("");
  const [addressLine2, setAddressLine2] = useState("");
  const [city, setCity] = useState("");
  const [stateCode, setStateCode] = useState("");
  const [postalCode, setPostalCode] = useState("");
  const [shippingMethod, setShippingMethod] = useState<
    "standard_free" | "express_air"
  >("standard_free");

  // Promo & Payment state
  const [promoInput, setPromoInput] = useState("");
  const [appliedPromo, setAppliedPromo] = useState<string | null>(null);
  const [promoError, setPromoError] = useState<string | null>(null);

  const [paymentTab, setPaymentTab] = useState<"card" | "hosted">("card");
  const [cardNumber, setCardNumber] = useState("");
  const [cardExpiry, setCardExpiry] = useState("");
  const [cardCvc, setCardCvc] = useState("");
  const [cardName, setCardName] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [confirmedReceipt, setConfirmedReceipt] =
    useState<ConfirmedReceipt | null>(null);

  // Hydrate saved shipping defaults & detect live gateway on mount
  useEffect(() => {
    if (user?.displayName && !fullName) {
      setFullName(user.displayName);
      setCardName(user.displayName);
    }
    if (typeof window !== "undefined") {
      try {
        const savedShip = window.localStorage.getItem("gwo_checkout_ship_v1");
        if (savedShip) {
          const parsed = JSON.parse(savedShip) as Record<string, string>;
          if (parsed.fullName) setFullName(parsed.fullName);
          if (parsed.email) setEmail(parsed.email);
          if (parsed.phone) setPhone(parsed.phone);
          if (parsed.addressLine1) setAddressLine1(parsed.addressLine1);
          if (parsed.addressLine2) setAddressLine2(parsed.addressLine2);
          if (parsed.city) setCity(parsed.city);
          if (parsed.stateCode) setStateCode(parsed.stateCode);
          if (parsed.postalCode) setPostalCode(parsed.postalCode);
        }
      } catch {
        // ignore
      }

      // Check if returning from Square or Stripe hosted checkout redirect (?success=1&order=...)
      const params = new URLSearchParams(window.location.search);
      if (params.get("success") === "1") {
        const returnedOrder = params.get("order") || "GWO-PAID";
        const returnedGw = params.get("gateway") || "square";
        try {
          const pendingRaw = window.sessionStorage.getItem(
            "gwo_pending_checkout_v1"
          );
          if (pendingRaw) {
            const pending = JSON.parse(pendingRaw) as ConfirmedReceipt & {
              addressLine1: string;
              cityPostal: string;
            };
            window.sessionStorage.removeItem("gwo_pending_checkout_v1");
            placeDropshipOrder({
              customerName: pending.customerName,
              customerEmail: pending.customerEmail,
              shippingAddress: pending.addressLine1,
              cityPostal: pending.cityPostal,
            });
            setConfirmedReceipt({
              ...pending,
              orderId: returnedOrder,
              gatewayLabel:
                returnedGw === "stripe"
                  ? "Stripe Verified Payment"
                  : "Square Verified Payment",
            });
          }
        } catch {
          // ignore
        }
      }
      if (params.get("canceled") === "1") {
        setSubmitError(
          "Payment window was closed before completion — your outfit items are still saved below."
        );
      }
    }

    const base = process.env.NEXT_PUBLIC_BASE_PATH || "";
    const isStaticHost =
      typeof window !== "undefined" &&
      (window.location.hostname.endsWith("github.io") || Boolean(base));
    if (!isStaticHost) {
      fetch(`${base}/api/checkout`)
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data?.activeGateway) {
            setActiveGateway(data.activeGateway);
            setGatewayEnv(data.environment || "production");
            if (
              data.activeGateway === "square" ||
              data.activeGateway === "stripe"
            ) {
              setPaymentTab("hosted");
            }
          }
        })
        .catch(() => undefined);
    }
  }, [user?.displayName]);

  const subtotalUsd = useMemo(
    () => bagItems.reduce((sum, item) => sum + item.price, 0),
    [bagItems]
  );

  const discountRate = appliedPromo ? PROMO_RATES[appliedPromo] || 0 : 0;
  const discountUsd = Number((subtotalUsd * discountRate).toFixed(2));
  const shippingUsd = shippingMethod === "express_air" ? 14 : 0;
  const totalUsd = Number(
    Math.max(0, subtotalUsd - discountUsd + shippingUsd).toFixed(2)
  );

  const activeWornList = useMemo(
    () =>
      [
        wornProducts.outerwear,
        wornProducts.dress,
        wornProducts.top,
        wornProducts.bottom,
        wornProducts.shoes,
        wornProducts.accessory,
      ].filter((p): p is NonNullable<typeof p> => Boolean(p)),
    [wornProducts]
  );

  const handleLoadWornOutfit = () => {
    activeWornList.forEach((p) => {
      const rec = getSizeRec(p);
      addToBag({
        productId: p.id,
        title: p.title,
        brand: p.brand,
        price: p.price,
        size: rec?.recommendedSize || "S",
        imageUrl: p.imageUrl,
      });
    });
  };

  const handleApplyPromo = () => {
    const code = promoInput.trim().toUpperCase();
    if (!code) return;
    if (PROMO_RATES[code]) {
      setAppliedPromo(code);
      setPromoError(null);
    } else {
      setPromoError("Try GWO10 or a friend code (e.g. MILA-GWO)");
    }
  };

  const saveShippingToLocal = () => {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(
        "gwo_checkout_ship_v1",
        JSON.stringify({
          fullName,
          email,
          phone,
          addressLine1,
          addressLine2,
          city,
          stateCode,
          postalCode,
        })
      );
    } catch {
      // ignore
    }
  };

  const validateShippingFields = (): string | null => {
    if (bagItems.length === 0) return "Your bag is empty.";
    if (fullName.trim().length < 2) return "Please enter your full name.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      return "Please enter a valid email address for your receipt & tracking.";
    }
    if (addressLine1.trim().length < 3) {
      return "Please enter your street delivery address.";
    }
    if (city.trim().length < 2 || !stateCode.trim() || postalCode.trim().length < 3) {
      return "Please enter your city, state, and ZIP / postal code.";
    }
    return null;
  };

  const processCheckoutPayment = async (
    requestedMethod: "hosted_gateway" | "card" | "apple_pay" | "google_pay"
  ) => {
    setSubmitError(null);
    const shipErr = validateShippingFields();
    if (shipErr) {
      setSubmitError(shipErr);
      return;
    }

    const rawDigits = cardNumber.replace(/\D/g, "");
    const useHosted =
      requestedMethod === "hosted_gateway" ||
      ((activeGateway === "square" || activeGateway === "stripe") &&
        paymentTab === "hosted");

    if (!useHosted && requestedMethod === "card") {
      if (rawDigits.length < 15) {
        setSubmitError("Please enter a valid 15 or 16-digit card number.");
        return;
      }
      if (!/^\d{2}\/\d{2}$/.test(cardExpiry)) {
        setSubmitError("Please enter your card expiration date (MM/YY).");
        return;
      }
      if (cardCvc.replace(/\D/g, "").length < 3) {
        setSubmitError("Please enter your 3 or 4-digit security code (CVC).");
        return;
      }
    }

    setSubmitting(true);
    saveShippingToLocal();

    const cityPostal = `${city.trim()}, ${stateCode.trim()} ${postalCode.trim()}`;
    const fullStreet = addressLine2.trim()
      ? `${addressLine1.trim()}, ${addressLine2.trim()}`
      : addressLine1.trim();
    const detectedBrand = detectCardBrand(rawDigits);
    const last4 = rawDigits.slice(-4) || "4242";
    const snapshotItems = [...bagItems];

    const estimatedDelivery =
      shippingMethod === "express_air"
        ? "2–3 Business Days (Priority Air)"
        : "5–7 Business Days (Free Boutique Air)";

    const base = process.env.NEXT_PUBLIC_BASE_PATH || "";
    const isStaticHost =
      typeof window !== "undefined" &&
      (window.location.hostname.endsWith("github.io") || Boolean(base));

    try {
      if (!isStaticHost) {
        const res = await fetch(`${base}/api/checkout`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            items: snapshotItems.map((it) => ({
              id: it.id,
              productId: it.productId,
              title: it.title,
              brand: it.brand,
              size: it.size,
              price: it.price,
              quantity: 1,
              imageUrl: it.imageUrl,
            })),
            customer: {
              fullName: fullName.trim(),
              email: email.trim(),
              phone: phone.trim() || undefined,
              addressLine1: fullStreet,
              city: city.trim(),
              state: stateCode.trim(),
              postalCode: postalCode.trim(),
              country: "US",
            },
            shippingMethod,
            promoCode: appliedPromo || undefined,
            paymentMethod: useHosted ? "hosted_gateway" : requestedMethod,
            cardLast4: last4,
            cardBrand: detectedBrand,
            originUrl:
              typeof window !== "undefined" ? window.location.origin : undefined,
          }),
        });

        const data = (await res.json()) as {
          ok: boolean;
          mode?: "redirect" | "instant_confirmed";
          gateway?: string;
          checkoutUrl?: string;
          orderId?: string;
          transactionId?: string;
          paymentSummary?: string;
          error?: string;
        };

        if (!res.ok || !data.ok) {
          throw new Error(data.error || "Payment authorization declined.");
        }

        // Hosted Square or Stripe redirect flow
        if (data.mode === "redirect" && data.checkoutUrl) {
          if (typeof window !== "undefined") {
            window.sessionStorage.setItem(
              "gwo_pending_checkout_v1",
              JSON.stringify({
                orderId: data.orderId || "GWO-ORDER",
                gatewayLabel:
                  data.gateway === "square"
                    ? "Square Online Checkout"
                    : "Stripe Checkout",
                paymentSummary:
                  data.gateway === "square"
                    ? "Square Verified Payment"
                    : "Stripe Verified Payment",
                customerName: fullName.trim(),
                customerEmail: email.trim(),
                addressLine1: fullStreet,
                cityPostal,
                shippingDestination: `${fullStreet}, ${cityPostal}`,
                estimatedDelivery,
                items: snapshotItems,
                subtotalUsd,
                discountUsd,
                shippingUsd,
                totalUsd,
              })
            );
            window.location.href = data.checkoutUrl;
          }
          return;
        }

        // Instant server-confirmed order
        const localCreated = placeDropshipOrder({
          customerName: fullName.trim(),
          customerEmail: email.trim(),
          shippingAddress: fullStreet,
          cityPostal,
        });

        setConfirmedReceipt({
          orderId: data.orderId || localCreated?.orderId || "GWO-CONFIRMED",
          transactionId: data.transactionId,
          gatewayLabel: "GWO Secure Payment",
          paymentSummary:
            data.paymentSummary ||
            (requestedMethod === "apple_pay"
              ? "Apple Pay Express"
              : requestedMethod === "google_pay"
              ? "Google Pay Express"
              : `${detectedBrand} •••• ${last4}`),
          customerName: fullName.trim(),
          customerEmail: email.trim(),
          shippingDestination: `${fullStreet}, ${cityPostal}`,
          estimatedDelivery,
          items: snapshotItems,
          subtotalUsd,
          discountUsd,
          shippingUsd,
          totalUsd,
        });
        setSubmitting(false);
        return;
      }

      // Static host fallback (e.g. GitHub Pages preview)
      await new Promise((r) => setTimeout(r, 450));
      const created = placeDropshipOrder({
        customerName: fullName.trim(),
        customerEmail: email.trim(),
        shippingAddress: fullStreet,
        cityPostal,
      });

      setConfirmedReceipt({
        orderId: created?.orderId || `GWO-${Date.now().toString(36).toUpperCase().slice(-5)}`,
        transactionId: `TXN-${Date.now().toString(36).toUpperCase()}`,
        gatewayLabel: "GWO Checkout",
        paymentSummary:
          requestedMethod === "apple_pay"
            ? "Apple Pay Express"
            : requestedMethod === "google_pay"
            ? "Google Pay Express"
            : `${detectedBrand} •••• ${last4}`,
        customerName: fullName.trim(),
        customerEmail: email.trim(),
        shippingDestination: `${fullStreet}, ${cityPostal}`,
        estimatedDelivery,
        items: snapshotItems,
        subtotalUsd,
        discountUsd,
        shippingUsd,
        totalUsd,
      });
    } catch (err) {
      setSubmitError(
        err instanceof Error
          ? err.message
          : "Unable to process payment right now. Please try again."
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-svh bg-[#FAF7F9] text-[#141518] flex flex-col">
      <UnifiedGwoNav />

      {/* Subheader Bar */}
      <div className="bg-white border-b border-[#EADAE2]">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-2.5 flex items-center justify-between gap-3 text-xs">
          <Link
            href="/shop"
            className="inline-flex items-center gap-1.5 font-semibold text-[#5C4752] hover:text-[#141518] transition"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Keep Shopping
          </Link>

          <div className="inline-flex items-center gap-1.5 font-semibold text-[#1D4232]">
            <Lock className="w-3.5 h-3.5 text-[#244B3B]" />
            <span>256-Bit SSL Encrypted Checkout</span>
            {activeGateway === "square" && (
              <span className="ml-1 px-2 py-0.5 rounded-full bg-[#E7F3EE] text-[#1D4232] text-[10px] font-bold">
                Square {gatewayEnv === "production" ? "Live" : "Sandbox"}
              </span>
            )}
            {activeGateway === "stripe" && (
              <span className="ml-1 px-2 py-0.5 rounded-full bg-[#EEF0FF] text-[#3730A3] text-[10px] font-bold">
                Stripe {gatewayEnv === "production" ? "Live" : "Test"}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Main Content */}
      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8">
        {confirmedReceipt ? (
          <div className="max-w-2xl mx-auto rounded-3xl bg-white border border-[#EADAE2] shadow-lg p-6 sm:p-8 space-y-6">
            <div className="text-center space-y-2">
              <div className="w-14 h-14 rounded-full bg-[#E7F3EE] text-[#244B3B] flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-8 h-8" />
              </div>
              <span className="inline-flex items-center gap-1 px-3 py-0.5 rounded-full bg-[#FCECF3] text-[#962953] text-[11px] font-bold">
                {confirmedReceipt.gatewayLabel} • Paid ${confirmedReceipt.totalUsd.toFixed(2)}
              </span>
              <h1 className="text-xl sm:text-2xl font-bold text-[#141518]">
                Order {confirmedReceipt.orderId} Confirmed
              </h1>
              <p className="text-xs sm:text-sm text-[#5C6068] max-w-md mx-auto">
                Receipt sent to <strong>{confirmedReceipt.customerEmail}</strong>. Every piece in this order is now unlocked inside your personal <strong>3D Closet</strong>.
              </p>
            </div>

            {/* Shipping & Payment Details */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="p-3.5 rounded-2xl bg-[#FAF7F9] border border-[#EADAE2] space-y-1">
                <p className="text-[10.5px] font-bold uppercase tracking-wider text-[#7A626E]">
                  Delivery Destination
                </p>
                <p className="font-bold text-[#141518]">
                  {confirmedReceipt.customerName}
                </p>
                <p className="text-[#5C6068]">
                  {confirmedReceipt.shippingDestination}
                </p>
                <p className="text-[#244B3B] font-semibold pt-0.5">
                  Est. Arrival: {confirmedReceipt.estimatedDelivery}
                </p>
              </div>

              <div className="p-3.5 rounded-2xl bg-[#FAF7F9] border border-[#EADAE2] space-y-1">
                <p className="text-[10.5px] font-bold uppercase tracking-wider text-[#7A626E]">
                  Payment Summary
                </p>
                <p className="font-bold text-[#141518]">
                  {confirmedReceipt.paymentSummary}
                </p>
                {confirmedReceipt.transactionId && (
                  <p className="text-[#5C6068]">
                    Ref: {confirmedReceipt.transactionId}
                  </p>
                )}
                <p className="text-[#141518] font-bold pt-0.5">
                  Total Charged: ${confirmedReceipt.totalUsd.toFixed(2)} USD
                </p>
              </div>
            </div>

            {/* Purchased Items List */}
            <div className="space-y-2">
              <p className="text-xs font-bold uppercase tracking-wider text-[#7A626E]">
                Items Unlocked in Your Closet ({confirmedReceipt.items.length})
              </p>
              <div className="divide-y divide-black/[0.06] rounded-2xl border border-black/[0.07] bg-white overflow-hidden">
                {confirmedReceipt.items.map((item) => (
                  <div
                    key={item.id}
                    className="p-3 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {item.imageUrl ? (
                        <img
                          src={item.imageUrl}
                          alt={item.title}
                          className="w-12 h-14 rounded-xl object-contain bg-[#FAF7F9] border border-black/[0.05] shrink-0"
                        />
                      ) : (
                        <div className="w-12 h-14 rounded-xl bg-[#F1F2F5] shrink-0" />
                      )}
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-[#141518] truncate">
                          {formatCompactProductTitle(item.title, 38)}
                        </p>
                        <p className="text-[11px] text-[#244B3B] font-semibold">
                          Size {item.size} • Added to Closet ✓
                        </p>
                      </div>
                    </div>
                    <span className="text-xs font-bold text-[#141518] shrink-0">
                      ${item.price.toFixed(2)}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Social Closet Share Card: Share What You Bought & View Growing Closet */}
            <div className="p-4 rounded-2xl bg-gradient-to-r from-[#FDF4F8] via-[#FAF7F9] to-[#F3F8F5] border border-[#EADAE2] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-bold text-[#141518]">
                    Your Social Closet Just Leveled Up (+{confirmedReceipt.items.length}{" "}
                    {confirmedReceipt.items.length === 1 ? "Piece" : "Pieces"} Owned)
                  </p>
                  <p className="text-[11px] text-[#5C6068]">
                    Share what you just bought with friends or show off your growing 3D Closet (@{user?.username || "mila"}).
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  id="gwo-share-purchase-btn"
                  onClick={async () => {
                    const url = await shareMyClosetAndClaimBonus();
                    const summaryNames = confirmedReceipt.items
                      .slice(0, 3)
                      .map((i) => formatCompactProductTitle(i.title, 26))
                      .join(" + ");
                    if (typeof navigator !== "undefined" && navigator.share) {
                      await navigator
                        .share({
                          title: `${user?.displayName || "My"} 3D Closet on GWO`,
                          text: `Just added ${summaryNames} to my 3D Closet on GWO — try my closet on your body:`,
                          url,
                        })
                        .catch(() => undefined);
                    }
                    setSharedPurchaseCopied(true);
                    setTimeout(() => setSharedPurchaseCopied(false), 3000);
                  }}
                  className="px-4 py-2 rounded-full bg-[#141518] hover:bg-[#27292E] text-white text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
                >
                  <Sparkles className="w-3.5 h-3.5 text-[#F9A8D4]" />
                  {sharedPurchaseCopied
                    ? "Copied Closet Share Link ✓"
                    : "Share What I Bought"}
                </button>

                <Link
                  href={`/u/${user?.username || "mila"}`}
                  className="px-4 py-2 rounded-full bg-white hover:bg-[#FAF7F9] border border-[#DFC8D4] text-[#141518] text-[11px] font-bold inline-flex items-center gap-1.5 transition"
                >
                  View My Social Closet (@{user?.username || "mila"}) →
                </Link>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => {
                  const prodMap = new Map(products.map((p) => [p.id, p]));
                  const boughtProds = confirmedReceipt.items
                    .map((i) => (i.productId ? prodMap.get(i.productId) : undefined))
                    .filter((p): p is NonNullable<typeof p> => Boolean(p));
                  if (boughtProds.length > 0) {
                    wearOutfitSet(boughtProds);
                  }
                  router.push("/closet");
                }}
                className="w-full sm:w-auto px-6 py-3 rounded-full bg-[#9E2A5B] hover:bg-[#84204B] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition"
              >
                <Sparkles className="w-3.5 h-3.5" /> Wear New Pieces in 3D Closet{" "}
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => router.push("/shop")}
                className="w-full sm:w-auto px-5 py-3 rounded-full bg-[#F1F2F5] hover:bg-[#E5E7EB] text-[#141518] text-xs font-bold cursor-pointer transition"
              >
                Continue Shopping Runway
              </button>
            </div>
          </div>
        ) : bagItems.length === 0 ? (
          <div className="max-w-lg mx-auto rounded-3xl bg-white border border-[#EADAE2] shadow-sm p-8 text-center space-y-4">
            <div className="w-12 h-12 rounded-full bg-[#FCECF3] text-[#9E2A5B] flex items-center justify-center mx-auto">
              <ShoppingBag className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <h1 className="text-lg font-bold text-[#141518]">
                Your Bag is Empty
              </h1>
              <p className="text-xs text-[#686D76]">
                Add individual pieces or a complete curated outfit from Runway or Closet to check out.
              </p>
            </div>
            <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-1">
              {activeWornList.length > 0 && (
                <button
                  type="button"
                  onClick={handleLoadWornOutfit}
                  className="w-full sm:w-auto px-5 py-2.5 rounded-full bg-[#9E2A5B] hover:bg-[#84204B] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition"
                >
                  <Sparkles className="w-3.5 h-3.5" /> Load Current Worn Outfit (
                  {activeWornList.length} Pieces)
                </button>
              )}
              <Link
                href="/shop"
                className="w-full sm:w-auto px-5 py-2.5 rounded-full bg-[#141518] hover:bg-[#27292E] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition"
              >
                Explore Runway Outfits <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,0.95fr)] gap-6 items-start">
            {/* LEFT: Express + Delivery + Payment */}
            <div className="space-y-5 order-2 lg:order-1">
              {/* Express Checkout Box */}
              <div className="rounded-3xl bg-white border border-[#EADAE2] p-5 space-y-3 shadow-2xs">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#7A626E]">
                    Express Outfit Checkout
                  </span>
                  <span className="text-[11px] text-[#686D76]">
                    1-Tap Instant Pay
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void processCheckoutPayment("apple_pay")}
                    className="py-3 px-4 rounded-2xl bg-black hover:bg-[#1C1D21] text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition disabled:opacity-50"
                  >
                    <span className="text-sm leading-none"></span> Pay
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void processCheckoutPayment("google_pay")}
                    className="py-3 px-4 rounded-2xl bg-[#141518] hover:bg-[#2A2C32] text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition disabled:opacity-50"
                  >
                    G Pay
                  </button>
                </div>
              </div>

              {/* Delivery Information */}
              <div className="rounded-3xl bg-white border border-[#EADAE2] p-5 sm:p-6 space-y-4 shadow-2xs">
                <h2 className="text-sm font-bold text-[#141518]">
                  1. Contact &amp; Shipping Address
                </h2>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block text-xs font-semibold text-[#3C3F46] sm:col-span-2">
                    Full Name
                    <input
                      id="gwo-checkout-name"
                      type="text"
                      required
                      placeholder="Mila Vance"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      className="mt-1 w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8FA] border border-black/10 text-xs sm:text-sm font-medium text-[#141518] focus:outline-none focus:border-[#9E2A5B]"
                    />
                  </label>

                  <label className="block text-xs font-semibold text-[#3C3F46]">
                    Email for Receipt &amp; Tracking
                    <input
                      id="gwo-checkout-email"
                      type="email"
                      required
                      placeholder="you@example.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="mt-1 w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8FA] border border-black/10 text-xs sm:text-sm font-medium text-[#141518] focus:outline-none focus:border-[#9E2A5B]"
                    />
                  </label>

                  <label className="block text-xs font-semibold text-[#3C3F46]">
                    Phone (Optional SMS Updates)
                    <input
                      id="gwo-checkout-phone"
                      type="tel"
                      placeholder="(555) 234-5678"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      className="mt-1 w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8FA] border border-black/10 text-xs sm:text-sm font-medium text-[#141518] focus:outline-none focus:border-[#9E2A5B]"
                    />
                  </label>

                  <label className="block text-xs font-semibold text-[#3C3F46] sm:col-span-2">
                    Street Address
                    <input
                      id="gwo-checkout-address1"
                      type="text"
                      required
                      placeholder="458 Mercer St"
                      value={addressLine1}
                      onChange={(e) => setAddressLine1(e.target.value)}
                      className="mt-1 w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8FA] border border-black/10 text-xs sm:text-sm font-medium text-[#141518] focus:outline-none focus:border-[#9E2A5B]"
                    />
                  </label>

                  <label className="block text-xs font-semibold text-[#3C3F46] sm:col-span-2">
                    Apt, Suite, Unit (Optional)
                    <input
                      id="gwo-checkout-address2"
                      type="text"
                      placeholder="Apt 4B"
                      value={addressLine2}
                      onChange={(e) => setAddressLine2(e.target.value)}
                      className="mt-1 w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8FA] border border-black/10 text-xs sm:text-sm font-medium text-[#141518] focus:outline-none focus:border-[#9E2A5B]"
                    />
                  </label>

                  <label className="block text-xs font-semibold text-[#3C3F46]">
                    City
                    <input
                      id="gwo-checkout-city"
                      type="text"
                      required
                      placeholder="New York"
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="mt-1 w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8FA] border border-black/10 text-xs sm:text-sm font-medium text-[#141518] focus:outline-none focus:border-[#9E2A5B]"
                    />
                  </label>

                  <div className="grid grid-cols-2 gap-2.5">
                    <label className="block text-xs font-semibold text-[#3C3F46]">
                      State
                      <input
                        id="gwo-checkout-state"
                        type="text"
                        required
                        placeholder="NY"
                        value={stateCode}
                        onChange={(e) => setStateCode(e.target.value)}
                        className="mt-1 w-full px-3 py-2.5 rounded-xl bg-[#FAF8FA] border border-black/10 text-xs sm:text-sm font-medium text-[#141518] focus:outline-none focus:border-[#9E2A5B]"
                      />
                    </label>
                    <label className="block text-xs font-semibold text-[#3C3F46]">
                      ZIP Code
                      <input
                        id="gwo-checkout-zip"
                        type="text"
                        required
                        placeholder="10013"
                        value={postalCode}
                        onChange={(e) => setPostalCode(e.target.value)}
                        className="mt-1 w-full px-3 py-2.5 rounded-xl bg-[#FAF8FA] border border-black/10 text-xs sm:text-sm font-medium text-[#141518] focus:outline-none focus:border-[#9E2A5B]"
                      />
                    </label>
                  </div>
                </div>

                {/* Shipping Method Selector */}
                <div className="pt-2 space-y-2">
                  <p className="text-xs font-bold text-[#141518]">
                    Delivery Speed
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => setShippingMethod("standard_free")}
                      className={`p-3 rounded-2xl border text-left transition cursor-pointer ${
                        shippingMethod === "standard_free"
                          ? "border-[#9E2A5B] bg-[#FDF5F8]"
                          : "border-black/10 bg-white hover:bg-[#FAF8FA]"
                      }`}
                    >
                      <div className="flex items-center justify-between text-xs font-bold text-[#141518]">
                        <span className="inline-flex items-center gap-1.5">
                          <Truck className="w-3.5 h-3.5 text-[#9E2A5B]" />
                          Boutique Air
                        </span>
                        <span className="text-[#15803D]">FREE</span>
                      </div>
                      <p className="text-[11px] text-[#686D76] mt-0.5">
                        5–7 business days • Tracked
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setShippingMethod("express_air")}
                      className={`p-3 rounded-2xl border text-left transition cursor-pointer ${
                        shippingMethod === "express_air"
                          ? "border-[#9E2A5B] bg-[#FDF5F8]"
                          : "border-black/10 bg-white hover:bg-[#FAF8FA]"
                      }`}
                    >
                      <div className="flex items-center justify-between text-xs font-bold text-[#141518]">
                        <span className="inline-flex items-center gap-1.5">
                          <Sparkles className="w-3.5 h-3.5 text-[#9E2A5B]" />
                          Priority Express
                        </span>
                        <span>$14</span>
                      </div>
                      <p className="text-[11px] text-[#686D76] mt-0.5">
                        2–3 business days • Direct courier
                      </p>
                    </button>
                  </div>
                </div>
              </div>

              {/* Payment Method */}
              <div className="rounded-3xl bg-white border border-[#EADAE2] p-5 sm:p-6 space-y-4 shadow-2xs">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-[#141518]">
                    2. Payment Method
                  </h2>
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#244B3B]">
                    <ShieldCheck className="w-3.5 h-3.5" /> Buyer Protection
                  </span>
                </div>

                {(activeGateway === "square" || activeGateway === "stripe") && (
                  <div className="grid grid-cols-2 gap-2 p-1 rounded-2xl bg-[#F4F5F7]">
                    <button
                      type="button"
                      onClick={() => setPaymentTab("hosted")}
                      className={`py-2 px-3 rounded-xl text-xs font-bold cursor-pointer transition ${
                        paymentTab === "hosted"
                          ? "bg-white text-[#141518] shadow-2xs"
                          : "text-[#686D76]"
                      }`}
                    >
                      {activeGateway === "square"
                        ? "Square Secure Pay"
                        : "Stripe Checkout"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setPaymentTab("card")}
                      className={`py-2 px-3 rounded-xl text-xs font-bold cursor-pointer transition ${
                        paymentTab === "card"
                          ? "bg-white text-[#141518] shadow-2xs"
                          : "text-[#686D76]"
                      }`}
                    >
                      Direct Card
                    </button>
                  </div>
                )}

                {paymentTab === "hosted" &&
                (activeGateway === "square" || activeGateway === "stripe") ? (
                  <div className="p-4 rounded-2xl bg-[#FAF7F9] border border-[#EADAE2] space-y-2 text-xs text-[#5C4752]">
                    <p className="font-bold text-[#141518]">
                      {activeGateway === "square"
                        ? "Square Encrypted Checkout (Card, Apple Pay, Google Pay, Cash App Pay)"
                        : "Stripe Encrypted Checkout (Card, Apple Pay, Google Pay, Link)"}
                    </p>
                    <p>
                      Click below to complete your ${totalUsd.toFixed(2)} outfit payment securely and automatically unlock these pieces in your 3D Closet.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <label className="block text-xs font-semibold text-[#3C3F46]">
                      Card Number
                      <div className="mt-1 relative">
                        <CreditCard className="w-4 h-4 text-[#8A9099] absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <input
                          id="gwo-checkout-card-number"
                          type="text"
                          inputMode="numeric"
                          autoComplete="cc-number"
                          placeholder="4242 •••• •••• 4242"
                          value={cardNumber}
                          onChange={(e) =>
                            setCardNumber(formatCardInput(e.target.value))
                          }
                          className="w-full pl-10 pr-20 py-2.5 rounded-xl bg-[#FAF8FA] border border-black/10 text-xs sm:text-sm font-medium text-[#141518] focus:outline-none focus:border-[#9E2A5B]"
                        />
                        <span className="absolute right-3 top-1/2 -translate-y-1/2 px-2 py-0.5 rounded-md bg-white border border-black/10 text-[10px] font-bold text-[#141518]">
                          {detectCardBrand(cardNumber.replace(/\D/g, ""))}
                        </span>
                      </div>
                    </label>

                    <div className="grid grid-cols-2 gap-3">
                      <label className="block text-xs font-semibold text-[#3C3F46]">
                        Expiration (MM/YY)
                        <input
                          id="gwo-checkout-card-expiry"
                          type="text"
                          inputMode="numeric"
                          autoComplete="cc-exp"
                          placeholder="08/29"
                          value={cardExpiry}
                          onChange={(e) =>
                            setCardExpiry(formatExpiryInput(e.target.value))
                          }
                          className="mt-1 w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8FA] border border-black/10 text-xs sm:text-sm font-medium text-[#141518] focus:outline-none focus:border-[#9E2A5B]"
                        />
                      </label>

                      <label className="block text-xs font-semibold text-[#3C3F46]">
                        Security Code (CVC)
                        <input
                          id="gwo-checkout-card-cvc"
                          type="text"
                          inputMode="numeric"
                          autoComplete="cc-csc"
                          placeholder="123"
                          maxLength={4}
                          value={cardCvc}
                          onChange={(e) =>
                            setCardCvc(e.target.value.replace(/\D/g, "").slice(0, 4))
                          }
                          className="mt-1 w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8FA] border border-black/10 text-xs sm:text-sm font-medium text-[#141518] focus:outline-none focus:border-[#9E2A5B]"
                        />
                      </label>
                    </div>

                    <label className="block text-xs font-semibold text-[#3C3F46]">
                      Name on Card
                      <input
                        id="gwo-checkout-card-name"
                        type="text"
                        autoComplete="cc-name"
                        placeholder="Mila Vance"
                        value={cardName}
                        onChange={(e) => setCardName(e.target.value)}
                        className="mt-1 w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8FA] border border-black/10 text-xs sm:text-sm font-medium text-[#141518] focus:outline-none focus:border-[#9E2A5B]"
                      />
                    </label>
                  </div>
                )}

                {submitError && (
                  <div className="p-3 rounded-xl bg-[#FDECEB] border border-[#F5C6C2] text-xs font-semibold text-[#9E2A22]">
                    {submitError}
                  </div>
                )}

                <button
                  type="button"
                  id="gwo-complete-payment-btn"
                  disabled={submitting}
                  onClick={() =>
                    void processCheckoutPayment(
                      paymentTab === "hosted" &&
                        (activeGateway === "square" || activeGateway === "stripe")
                        ? "hosted_gateway"
                        : "card"
                    )
                  }
                  className="w-full py-3.5 px-6 rounded-full bg-[#9E2A5B] hover:bg-[#84204B] text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer transition shadow-[0_8px_20px_rgba(158,42,91,0.25)] disabled:opacity-60"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" /> Processing Outfit Payment...
                    </>
                  ) : (
                    <>
                      <Lock className="w-4 h-4" /> Pay ${totalUsd.toFixed(2)} • Complete Order
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* RIGHT: Outfit Order Summary */}
            <div className="rounded-3xl bg-white border border-[#EADAE2] p-5 sm:p-6 space-y-4 shadow-2xs order-1 lg:order-2 lg:sticky lg:top-20">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-[#141518]">
                  Outfit Order ({bagItems.length}{" "}
                  {bagItems.length === 1 ? "Piece" : "Pieces"})
                </h2>
                <span className="text-[11px] font-semibold text-[#244B3B]">
                  Exact-Fit Calibrated
                </span>
              </div>

              <div className="divide-y divide-black/[0.06] max-h-[360px] overflow-y-auto pr-1">
                {bagItems.map((item) => {
                  const isShoe = isFootwearItem(item.title, item.slot);
                  const isOneSize = isAccessoryOneSize(item.title, item.slot);
                  const sizeOptions = isOneSize
                    ? ["One Size"]
                    : isShoe
                    ? ["6", "6.5", "7", "7.5", "8", "8.5", "9"]
                    : ["XS", "S", "M", "L", "XL"];

                  return (
                    <div
                      key={item.id}
                      className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        {item.imageUrl ? (
                          <img
                            src={item.imageUrl}
                            alt={item.title}
                            className="w-14 h-16 rounded-xl object-contain bg-[#FAF7F9] border border-black/[0.06] shrink-0"
                          />
                        ) : (
                          <div className="w-14 h-16 rounded-xl bg-[#F1F2F5] shrink-0" />
                        )}

                        <div className="min-w-0 space-y-1">
                          <p className="text-xs font-bold text-[#141518] truncate">
                            {formatCompactProductTitle(item.title, 30)}
                          </p>
                          <div className="flex items-center gap-2">
                            {isOneSize ? (
                              <span className="text-[11px] font-semibold text-[#686D76]">
                                One Size
                              </span>
                            ) : (
                              <label className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#244B3B]">
                                Size:
                                <select
                                  aria-label={`Select size for ${item.title}`}
                                  value={
                                    sizeOptions.includes(item.size)
                                      ? item.size
                                      : sizeOptions[1] || "S"
                                  }
                                  onChange={(e) =>
                                    updateBagItemSize(item.id, e.target.value)
                                  }
                                  className="px-1.5 py-0.5 rounded-md bg-[#F4F8F5] border border-[#CBE2D4] text-[11px] font-bold text-[#141518] cursor-pointer"
                                >
                                  {sizeOptions.map((sz) => (
                                    <option key={sz} value={sz}>
                                      {sz}
                                    </option>
                                  ))}
                                </select>
                              </label>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-xs font-extrabold text-[#141518]">
                          ${item.price}
                        </span>
                        <button
                          type="button"
                          onClick={() => removeFromBag(item.id)}
                          aria-label={`Remove ${item.title}`}
                          className="p-1.5 rounded-full hover:bg-black/[0.06] text-[#8A9099] hover:text-[#141518] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Promo / Friend Referral Code */}
              <div className="pt-2 border-t border-black/[0.06] space-y-1.5">
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <Tag className="w-3.5 h-3.5 text-[#8A9099] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      placeholder="Promo or friend code (e.g. GWO10)"
                      value={promoInput}
                      onChange={(e) => setPromoInput(e.target.value)}
                      className="w-full pl-8 pr-3 py-2 rounded-xl bg-[#FAF8FA] border border-black/10 text-xs font-medium text-[#141518]"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleApplyPromo}
                    className="px-3.5 py-2 rounded-xl bg-[#141518] hover:bg-[#27292E] text-white text-xs font-bold cursor-pointer transition"
                  >
                    Apply
                  </button>
                </div>
                {appliedPromo && (
                  <p className="text-[11px] font-semibold text-[#15803D]">
                    Code <strong>{appliedPromo}</strong> applied (10% off)!
                  </p>
                )}
                {promoError && (
                  <p className="text-[11px] text-[#9E2A22]">{promoError}</p>
                )}
              </div>

              {/* Price Totals */}
              <div className="pt-3 border-t border-black/[0.08] space-y-2 text-xs">
                <div className="flex items-center justify-between text-[#5C6068]">
                  <span>Subtotal</span>
                  <span className="font-semibold text-[#141518]">
                    ${subtotalUsd.toFixed(2)}
                  </span>
                </div>
                {discountUsd > 0 && (
                  <div className="flex items-center justify-between text-[#15803D]">
                    <span>Discount ({appliedPromo})</span>
                    <span className="font-bold">-${discountUsd.toFixed(2)}</span>
                  </div>
                )}
                <div className="flex items-center justify-between text-[#5C6068]">
                  <span>Shipping</span>
                  <span className="font-bold text-[#15803D]">
                    {shippingUsd === 0 ? "FREE" : `$${shippingUsd.toFixed(2)}`}
                  </span>
                </div>
                <div className="pt-2 border-t border-black/[0.06] flex items-center justify-between text-sm font-bold text-[#141518]">
                  <span>Total</span>
                  <span className="text-lg">${totalUsd.toFixed(2)} USD</span>
                </div>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
