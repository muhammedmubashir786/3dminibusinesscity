import { NextResponse } from "next/server";
import {
  parseQuoteRequestItems,
  quoteCartLines,
  type QuoteProduct,
} from "../../../../lib/cart-quote";
import { createClient } from "../../../../lib/supabase/server";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

function jsonNoStore(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

/**
 * Server-side read-only cart quote endpoint.
 * Accepts `{ items: [{ productId, variantId, quantity }] }`, fetches live
 * catalog/inventory rows through the requesting session's RLS client, and
 * returns authoritative pricing, availability, and subtotal.
 */
export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return jsonNoStore({ error: "Request body must be a JSON object." }, 400);
  }

  const parsed = parseQuoteRequestItems((body as { items?: unknown }).items);
  if (!parsed.ok) {
    return jsonNoStore({ error: parsed.error }, 400);
  }

  if (parsed.items.length === 0) {
    return jsonNoStore(quoteCartLines([], {}));
  }

  const productIds = Array.from(new Set(parsed.items.map((i) => i.productId)));

  try {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("products")
      .select(
        `
        id,
        name,
        slug,
        price,
        sale_price,
        stock_status,
        shops ( id, name, slug ),
        product_images ( storage_path, alt_text, position, is_primary ),
        product_variants ( id, sku, storage, ram, color, model, price, inventory ( quantity ) ),
        inventory ( quantity )
      `
      )
      .in("id", productIds);

    if (error) {
      console.error("Cart quote query failed:", error);
      return jsonNoStore(
        { error: "Could not load product details. Please try again." },
        500
      );
    }

    if (!data) {
      console.error("Cart quote query returned null data without an error.");
      return jsonNoStore(
        { error: "Could not load product details. Please try again." },
        500
      );
    }

    const productsById: Record<string, QuoteProduct> = {};
    for (const raw of data as unknown as QuoteProduct[]) {
      productsById[raw.id.toLowerCase()] = raw;
    }

    const quote = quoteCartLines(parsed.items, productsById);
    return jsonNoStore(quote);
  } catch (err) {
    console.error("Unexpected error in POST /api/cart/quote:", err);
    return jsonNoStore(
      { error: "Could not load product details. Please try again." },
      500
    );
  }
}
