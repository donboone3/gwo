import { NextRequest, NextResponse } from "next/server";
import { Product } from "@/lib/types";
import { reconstructProduct3DGlbOnServer } from "@/lib/three/garment-3d-reconstructor";
import { hydrateProduct3DReconstructionSpec } from "@/lib/three/garment-3d-spec-builder";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const rawProduct = body?.product as Product | undefined;
    if (!rawProduct || !rawProduct.title) {
      return NextResponse.json(
        { error: "Valid product payload is required for 3D reconstruction." },
        { status: 400 }
      );
    }

    const reconstructed = await reconstructProduct3DGlbOnServer(rawProduct);
    return NextResponse.json({
      product: hydrateProduct3DReconstructionSpec(reconstructed),
      provider: reconstructed.reconstruction3dSpec?.provider || "parametric_pbr_3d_mesh",
    });
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message || "3D reconstruction failed." },
      { status: 400 }
    );
  }
}
