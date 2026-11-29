"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useGwo } from "@/context/GwoAppContext";

/**
 * Routes all `openDropshipCheckout("checkout")` triggers across Runway, Closet,
 * PDP, and Endless Feed directly to the dedicated `/checkout` page.
 */
export function DropshipCheckoutModal() {
  const router = useRouter();
  const pathname = usePathname();
  const { dropshipCheckoutOpen, closeDropshipCheckout } = useGwo();

  useEffect(() => {
    if (!dropshipCheckoutOpen) return;
    closeDropshipCheckout();
    if (!pathname?.endsWith("/checkout")) {
      router.push("/checkout");
    }
  }, [closeDropshipCheckout, dropshipCheckoutOpen, pathname, router]);

  return null;
}
