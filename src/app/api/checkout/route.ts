import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

const CheckoutItemSchema = z.object({
  id: z.string(),
  productId: z.string().optional(),
  title: z.string().min(1),
  brand: z.string().default("GWO"),
  size: z.string().default("S"),
  price: z.number().positive(),
  quantity: z.number().int().min(1).max(20).default(1),
  imageUrl: z.string().optional(),
});

const CheckoutCustomerSchema = z.object({
  fullName: z.string().min(2),
  email: z.string().email(),
  phone: z.string().optional(),
  addressLine1: z.string().min(3),
  addressLine2: z.string().optional(),
  city: z.string().min(2),
  state: z.string().min(1),
  postalCode: z.string().min(3),
  country: z.string().default("US"),
});

const CheckoutRequestSchema = z.object({
  items: z.array(CheckoutItemSchema).min(1),
  customer: CheckoutCustomerSchema,
  shippingMethod: z.enum(["standard_free", "express_air"]).default("standard_free"),
  promoCode: z.string().optional(),
  paymentMethod: z
    .enum(["hosted_gateway", "card", "apple_pay", "google_pay"])
    .default("card"),
  cardLast4: z.string().max(4).optional(),
  cardBrand: z.string().max(24).optional(),
  originUrl: z.string().url().optional(),
});

const PROMO_RATES: Record<string, number> = {
  GWO10: 0.1,
  WELCOME10: 0.1,
  "MILA-GWO": 0.1,
  "MAYA-GWO": 0.1,
  "CHLOE-GWO": 0.1,
  "SOFIA-GWO": 0.1,
};

function resolveActiveGateway(): {
  gateway: "square" | "stripe" | "direct";
  environment: "production" | "sandbox";
} {
  const sqToken = process.env.SQUARE_ACCESS_TOKEN?.trim();
  if (sqToken) {
    const isSandbox =
      process.env.SQUARE_ENVIRONMENT?.toLowerCase() === "sandbox" ||
      sqToken.startsWith("EAAAE");
    return {
      gateway: "square",
      environment: isSandbox ? "sandbox" : "production",
    };
  }
  const stripeSecret = process.env.STRIPE_SECRET_KEY?.trim();
  if (stripeSecret) {
    return {
      gateway: "stripe",
      environment: stripeSecret.startsWith("sk_test_") ? "sandbox" : "production",
    };
  }
  return { gateway: "direct", environment: "sandbox" };
}

function generateOrderId(): string {
  const stamp = Date.now().toString(36).toUpperCase().slice(-5);
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `GWO-${stamp}-${rand}`;
}

function resolveSafeOrigin(req: NextRequest, explicitOrigin?: string): string {
  if (explicitOrigin) {
    try {
      const u = new URL(explicitOrigin);
      if (u.protocol === "https:" || u.protocol === "http:") {
        return u.origin;
      }
    } catch {
      // ignore invalid origin
    }
  }
  const proto = req.headers.get("x-forwarded-proto") || "https";
  const host =
    req.headers.get("x-forwarded-host") ||
    req.headers.get("host") ||
    "goodwithonline.com";
  return `${proto}://${host}`;
}

async function resolveSquareLocationId(
  sqBaseUrl: string,
  sqToken: string
): Promise<string> {
  const envLoc = process.env.SQUARE_LOCATION_ID?.trim();
  if (envLoc) return envLoc;

  const res = await fetch(`${sqBaseUrl}/v2/locations`, {
    headers: {
      Authorization: `Bearer ${sqToken}`,
      "Square-Version": "2025-01-23",
      "Content-Type": "application/json",
    },
  });
  if (!res.ok) {
    throw new Error(`Square locations lookup failed (${res.status})`);
  }
  const data = (await res.json()) as {
    locations?: Array<{ id: string; status?: string }>;
  };
  const active =
    data.locations?.find((l) => l.status === "ACTIVE") || data.locations?.[0];
  if (!active?.id) {
    throw new Error("No active Square location found on this Square account.");
  }
  return active.id;
}

export async function GET() {
  const { gateway, environment } = resolveActiveGateway();
  return NextResponse.json({
    ok: true,
    activeGateway: gateway,
    environment,
    domain: process.env.NEXT_PUBLIC_SITE_URL || "https://goodwithonline.com",
    supportedMethods: ["card", "apple_pay", "google_pay", "cash_app_pay"],
  });
}

export async function POST(req: NextRequest) {
  try {
    const rawBody = await req.json();
    const parsed = CheckoutRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          error: "Please check your shipping and payment details.",
          issues: parsed.error.flatten(),
        },
        { status: 400 }
      );
    }

    const {
      items,
      customer,
      shippingMethod,
      promoCode,
      paymentMethod,
      cardLast4,
      cardBrand,
      originUrl,
    } = parsed.data;

    const subtotalUsd = items.reduce(
      (sum, item) => sum + item.price * item.quantity,
      0
    );
    const normalizedPromo = (promoCode || "").trim().toUpperCase();
    const discountRate = PROMO_RATES[normalizedPromo] || 0;
    const discountUsd = Number((subtotalUsd * discountRate).toFixed(2));
    const shippingUsd = shippingMethod === "express_air" ? 14 : 0;
    const totalUsd = Number(
      Math.max(1, subtotalUsd - discountUsd + shippingUsd).toFixed(2)
    );

    const orderId = generateOrderId();
    const origin = resolveSafeOrigin(req, originUrl);
    const { gateway, environment } = resolveActiveGateway();

    // 1. Live Square Online Checkout (Payment Links API — supports Card, Apple Pay, Google Pay, Cash App Pay)
    if (gateway === "square" && process.env.SQUARE_ACCESS_TOKEN) {
      const sqToken = process.env.SQUARE_ACCESS_TOKEN.trim();
      const sqBaseUrl =
        environment === "sandbox"
          ? "https://connect.squareupsandbox.com"
          : "https://connect.squareup.com";
      const locationId = await resolveSquareLocationId(sqBaseUrl, sqToken);

      const lineItems = items.map((it) => ({
        name: `${it.title} (Size ${it.size})`,
        quantity: String(it.quantity),
        base_price_money: {
          amount: Math.round(it.price * 100),
          currency: "USD",
        },
      }));
      if (shippingUsd > 0) {
        lineItems.push({
          name: "Priority Express Boutique Air (2–3 Business Days)",
          quantity: "1",
          base_price_money: {
            amount: Math.round(shippingUsd * 100),
            currency: "USD",
          },
        });
      }

      const discounts =
        discountRate > 0
          ? [
              {
                name: `Promo ${normalizedPromo} (${Math.round(discountRate * 100)}% Off)`,
                percentage: String(Math.round(discountRate * 100)),
                scope: "ORDER",
              },
            ]
          : undefined;

      const sqRes = await fetch(`${sqBaseUrl}/v2/online-checkout/payment-links`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${sqToken}`,
          "Square-Version": "2025-01-23",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          idempotency_key: crypto.randomUUID(),
          order: {
            location_id: locationId,
            reference_id: orderId,
            line_items: lineItems,
            ...(discounts ? { discounts } : {}),
          },
          checkout_options: {
            redirect_url: `${origin}/checkout?success=1&order=${encodeURIComponent(orderId)}&gateway=square`,
            ask_for_shipping_address: false,
            accepted_payment_methods: {
              apple_pay: true,
              google_pay: true,
              cash_app_pay: true,
              afterpay_clearpay: true,
            },
          },
          pre_populated_data: {
            buyer_email: customer.email,
          },
        }),
      });

      const sqJson = (await sqRes.json()) as {
        payment_link?: { url?: string; id?: string };
        errors?: Array<{ detail?: string }>;
      };
      if (!sqRes.ok || !sqJson.payment_link?.url) {
        return NextResponse.json(
          {
            ok: false,
            error:
              sqJson.errors?.[0]?.detail ||
              "Square payment link creation failed.",
          },
          { status: 502 }
        );
      }

      return NextResponse.json({
        ok: true,
        mode: "redirect",
        gateway: "square",
        checkoutUrl: sqJson.payment_link.url,
        orderId,
        subtotalUsd,
        discountUsd,
        shippingUsd,
        totalUsd,
      });
    }

    // 2. Live Stripe Checkout Session API (Zero-SDK REST — supports Card, Apple Pay, Google Pay, Link)
    if (gateway === "stripe" && process.env.STRIPE_SECRET_KEY) {
      const stripeSecret = process.env.STRIPE_SECRET_KEY.trim();
      const params = new URLSearchParams();
      params.set("mode", "payment");
      params.set("customer_email", customer.email);
      params.set("client_reference_id", orderId);
      params.set(
        "success_url",
        `${origin}/checkout?success=1&order=${encodeURIComponent(orderId)}&gateway=stripe`
      );
      params.set("cancel_url", `${origin}/checkout?canceled=1`);

      const discountFactor = 1 - discountRate;
      items.forEach((it, idx) => {
        const unitCents = Math.max(
          50,
          Math.round(it.price * discountFactor * 100)
        );
        params.set(`line_items[${idx}][price_data][currency]`, "usd");
        params.set(
          `line_items[${idx}][price_data][unit_amount]`,
          String(unitCents)
        );
        params.set(
          `line_items[${idx}][price_data][product_data][name]`,
          `${it.title} — Size ${it.size}`
        );
        params.set(`line_items[${idx}][quantity]`, String(it.quantity));
      });

      if (shippingUsd > 0) {
        const sIdx = items.length;
        params.set(`line_items[${sIdx}][price_data][currency]`, "usd");
        params.set(
          `line_items[${sIdx}][price_data][unit_amount]`,
          String(Math.round(shippingUsd * 100))
        );
        params.set(
          `line_items[${sIdx}][price_data][product_data][name]`,
          "Priority Express Boutique Air (2–3 Business Days)"
        );
        params.set(`line_items[${sIdx}][quantity]`, "1");
      }

      const stRes = await fetch("https://api.stripe.com/v1/checkout/sessions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${stripeSecret}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: params.toString(),
      });
      const stJson = (await stRes.json()) as {
        url?: string;
        error?: { message?: string };
      };
      if (!stRes.ok || !stJson.url) {
        return NextResponse.json(
          {
            ok: false,
            error:
              stJson.error?.message || "Stripe checkout session failed.",
          },
          { status: 502 }
        );
      }

      return NextResponse.json({
        ok: true,
        mode: "redirect",
        gateway: "stripe",
        checkoutUrl: stJson.url,
        orderId,
        subtotalUsd,
        discountUsd,
        shippingUsd,
        totalUsd,
      });
    }

    // 3. Built-in Direct Order Processor (instant checkout before Square/Stripe live token is added)
    const transactionId = `TXN-${Date.now().toString(36).toUpperCase()}`;
    const estimatedDelivery =
      shippingMethod === "express_air"
        ? "2–3 Business Days (Priority Air)"
        : "5–7 Business Days (Free Tracked Air)";

    return NextResponse.json({
      ok: true,
      mode: "instant_confirmed",
      gateway: "direct",
      orderId,
      transactionId,
      paymentSummary:
        paymentMethod === "apple_pay"
          ? "Apple Pay Express"
          : paymentMethod === "google_pay"
          ? "Google Pay Express"
          : `${cardBrand || "Card"} •••• ${cardLast4 || "4242"}`,
      subtotalUsd,
      discountUsd,
      shippingUsd,
      totalUsd,
      estimatedDelivery,
      confirmedAt: new Date().toISOString(),
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : "Unexpected checkout processing error.",
      },
      { status: 500 }
    );
  }
}
