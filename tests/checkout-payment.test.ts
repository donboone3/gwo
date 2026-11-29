import { describe, expect, it, vi, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { GET, POST } from "../src/app/api/checkout/route";

const SAMPLE_PAYLOAD = {
  items: [
    {
      id: "bag-1",
      productId: "prod-ae-espresso-corset",
      title: "Sculpted Espresso Boned Satin Basque Corset Top",
      brand: "GWO × Atelier",
      size: "S",
      price: 52,
      quantity: 1,
    },
    {
      id: "bag-2",
      productId: "prod-ae-champagne-trousers",
      title: "High-Waist Champagne Pleated Fluid Wide-Leg Trousers",
      brand: "GWO × Atelier",
      size: "S",
      price: 54,
      quantity: 1,
    },
  ],
  customer: {
    fullName: "Mila Vance",
    email: "mila@goodwithonline.com",
    addressLine1: "458 Mercer St",
    city: "New York",
    state: "NY",
    postalCode: "10013",
    country: "US",
  },
  shippingMethod: "express_air" as const,
  promoCode: "GWO10",
  paymentMethod: "card" as const,
  cardLast4: "4242",
  cardBrand: "Visa",
  originUrl: "https://goodwithonline.com",
};

describe("GWO Multi-Gateway Outfit Checkout API (Square + Stripe + Direct)", () => {
  const origSquare = process.env.SQUARE_ACCESS_TOKEN;
  const origStripe = process.env.STRIPE_SECRET_KEY;

  afterEach(() => {
    process.env.SQUARE_ACCESS_TOKEN = origSquare;
    process.env.STRIPE_SECRET_KEY = origStripe;
    vi.restoreAllMocks();
  });

  it("processes direct outfit orders with promo code and express shipping calculation", async () => {
    delete process.env.SQUARE_ACCESS_TOKEN;
    delete process.env.STRIPE_SECRET_KEY;

    const statusRes = await GET();
    const statusJson = await statusRes.json();
    expect(statusJson.ok).toBe(true);
    expect(statusJson.activeGateway).toBe("direct");

    const req = new NextRequest("https://goodwithonline.com/api/checkout", {
      method: "POST",
      body: JSON.stringify(SAMPLE_PAYLOAD),
    });
    const res = await POST(req);
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.ok).toBe(true);
    expect(json.mode).toBe("instant_confirmed");
    expect(json.subtotalUsd).toBe(106);
    expect(json.discountUsd).toBe(10.6);
    expect(json.shippingUsd).toBe(14);
    expect(json.totalUsd).toBe(109.4);
    expect(json.orderId).toMatch(/^GWO-/);
  });

  it("creates a Square Online Checkout payment link when SQUARE_ACCESS_TOKEN is configured", async () => {
    process.env.SQUARE_ACCESS_TOKEN = "sq0atp-mock-live-token";
    delete process.env.STRIPE_SECRET_KEY;

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ locations: [{ id: "LOC_BULLDOG_1", status: "ACTIVE" }] }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            payment_link: {
              id: "PL_123",
              url: "https://square.link/u/gwoTestLink",
            },
          }),
          { status: 200 }
        )
      );

    const req = new NextRequest("https://goodwithonline.com/api/checkout", {
      method: "POST",
      body: JSON.stringify(SAMPLE_PAYLOAD),
    });
    const res = await POST(req);
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.ok).toBe(true);
    expect(json.mode).toBe("redirect");
    expect(json.gateway).toBe("square");
    expect(json.checkoutUrl).toBe("https://square.link/u/gwoTestLink");
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });
});
