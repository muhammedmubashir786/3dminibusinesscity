// Pure cart quote and availability rules shared by POST /api/cart/quote,
// /cart, and /products/[id]. No React, no browser APIs, no Supabase client.

import {
  calculateLineTotal,
  calculateSubtotal,
  isValidUuid,
  lineKey,
  MAX_LINES,
  MAX_QTY_PER_LINE,
  type CartItem,
} from "./cart.ts";
import {
  primaryProductImage,
  type ProductImageData,
  type ResolvedProductImage,
} from "./product-images.ts";
import {
  availabilityLabel,
  discountInfo,
  variantAvailability,
  variantLabel,
  type ProductVariantData,
} from "./product-variants.ts";

export type InventoryEmbed =
  | { quantity: number }
  | { quantity: number }[]
  | null
  | undefined;

export type QuoteProduct = {
  id: string;
  name: string;
  slug: string;
  price: number | string;
  sale_price: number | string | null;
  stock_status: string;
  shops: { id: string; name: string; slug: string } | null;
  product_images: ProductImageData[];
  product_variants: ProductVariantData[];
  inventory?: InventoryEmbed;
};

export type QuotedCartLine = {
  key: string;
  productId: string;
  variantId: string | null;
  requestedQuantity: number;
  effectiveQuantity: number;
  shopId: string;
  shopName: string;
  shopSlug: string | null;
  title: string;
  variantTitle: string | null;
  href: string;
  image: ResolvedProductImage | null;
  unitPrice: number;
  isAvailable: boolean;
  isLowStock: boolean;
  stockExceeded: boolean;
  availabilityNotice: string | null;
  maxStock: number;
  lineTotal: number;
};

export type CartQuoteResponse = {
  lines: QuotedCartLine[];
  subtotal: number;
  availableCount: number;
  hasUnavailableItems: boolean;
  hasStockWarnings: boolean;
};

/**
 * Human-readable label for products.stock_status ('in_stock' | 'low_stock' | 'out_of_stock').
 */
export function productStockLabel(status: string): string {
  switch (status) {
    case "in_stock":
      return "In stock";
    case "low_stock":
      return "Low stock";
    case "out_of_stock":
      return "Out of stock";
    default:
      return status;
  }
}

/**
 * True when a non-variant product's stock_status permits adding/purchasing.
 * Both 'in_stock' and 'low_stock' are purchasable.
 */
export function isProductStatusPurchasable(status: string): boolean {
  return status === "in_stock" || status === "low_stock";
}

/**
 * Extracts a finite non-negative quantity from an embedded inventory row/array,
 * or null when no inventory row exists.
 */
export function extractInventoryQuantity(
  inventory: InventoryEmbed
): number | null {
  if (inventory === null || inventory === undefined) return null;
  const row = Array.isArray(inventory) ? inventory[0] : inventory;
  if (!row) return null;
  const qty = Number(row.quantity);
  return Number.isFinite(qty) && qty >= 0 ? Math.floor(qty) : null;
}

/**
 * Evaluates purchasability and max purchasable stock for a product without variants.
 * Respects a product-level inventory row when present, falling back to stock_status
 * when no inventory row exists.
 */
export function resolveSimpleProductStock(
  stockStatus: string,
  inventory?: InventoryEmbed
): {
  isAvailable: boolean;
  isLowStock: boolean;
  maxStock: number;
  notice: string | null;
} {
  const invQty = extractInventoryQuantity(inventory);
  if (!isProductStatusPurchasable(stockStatus)) {
    return {
      isAvailable: false,
      isLowStock: false,
      maxStock: 0,
      notice: productStockLabel(stockStatus) || "Out of stock",
    };
  }

  if (invQty !== null && invQty <= 0) {
    return {
      isAvailable: false,
      isLowStock: false,
      maxStock: 0,
      notice: "Out of stock",
    };
  }

  const maxStock =
    invQty !== null ? Math.min(invQty, MAX_QTY_PER_LINE) : MAX_QTY_PER_LINE;
  const isLowStock = stockStatus === "low_stock";
  return {
    isAvailable: true,
    isLowStock,
    maxStock,
    notice: isLowStock ? "Low stock" : null,
  };
}

/**
 * Validates and normalizes untrusted quote request items.
 * Returns normalized CartItem[] or an error message for 400 responses.
 */
export function parseQuoteRequestItems(
  rawItems: unknown
): { ok: true; items: CartItem[] } | { ok: false; error: string } {
  if (!Array.isArray(rawItems)) {
    return { ok: false, error: "Request body must contain an items array." };
  }
  if (rawItems.length > MAX_LINES) {
    return {
      ok: false,
      error: `Cart cannot exceed ${MAX_LINES} lines.`,
    };
  }

  const items: CartItem[] = [];
  const indexByKey = new Map<string, number>();

  for (const entry of rawItems) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      return { ok: false, error: "Each cart item must be an object." };
    }
    const candidate = entry as {
      productId?: unknown;
      variantId?: unknown;
      quantity?: unknown;
    };

    if (!isValidUuid(candidate.productId)) {
      return { ok: false, error: "Each cart item requires a valid productId." };
    }
    const productId = candidate.productId.trim().toLowerCase();

    let variantId: string | null = null;
    if (candidate.variantId !== null && candidate.variantId !== undefined) {
      if (!isValidUuid(candidate.variantId)) {
        return {
          ok: false,
          error: "variantId must be null or a valid UUID.",
        };
      }
      variantId = candidate.variantId.trim().toLowerCase();
    }

    if (
      typeof candidate.quantity !== "number" ||
      !Number.isInteger(candidate.quantity) ||
      candidate.quantity <= 0
    ) {
      return {
        ok: false,
        error: "Each cart item requires a positive integer quantity.",
      };
    }

    const quantity = Math.min(candidate.quantity, MAX_QTY_PER_LINE);
    const key = lineKey(productId, variantId);
    const existingIndex = indexByKey.get(key);

    if (existingIndex !== undefined) {
      const existing = items[existingIndex]!;
      existing.quantity = Math.min(existing.quantity + quantity, MAX_QTY_PER_LINE);
      continue;
    }

    indexByKey.set(key, items.length);
    items.push({ productId, variantId, quantity });
  }

  return { ok: true, items };
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed === "") return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function buildUnavailableLine(
  item: CartItem,
  overrides: {
    shopId?: string;
    shopName?: string;
    shopSlug?: string | null;
    title: string;
    variantTitle?: string | null;
    href: string;
    image?: ResolvedProductImage | null;
    unitPrice?: number;
    availabilityNotice: string;
  }
): QuotedCartLine {
  return {
    key: lineKey(item.productId, item.variantId),
    productId: item.productId,
    variantId: item.variantId,
    requestedQuantity: item.quantity,
    effectiveQuantity: 0,
    shopId: overrides.shopId ?? "unavailable",
    shopName: overrides.shopName ?? "Unavailable items",
    shopSlug: overrides.shopSlug ?? null,
    title: overrides.title,
    variantTitle: overrides.variantTitle ?? null,
    href: overrides.href,
    image: overrides.image ?? null,
    unitPrice: overrides.unitPrice ?? 0,
    isAvailable: false,
    isLowStock: false,
    stockExceeded: false,
    availabilityNotice: overrides.availabilityNotice,
    maxStock: 0,
    lineTotal: 0,
  };
}

/**
 * Computes authoritative line prices, stock caps, warnings, and subtotal
 * from live database product rows.
 */
export function quoteCartLines(
  items: ReadonlyArray<CartItem>,
  productsById: Readonly<Record<string, QuoteProduct>>
): CartQuoteResponse {
  const lines: QuotedCartLine[] = items.map((item) => {
    const product = productsById[item.productId];
    if (!product) {
      return buildUnavailableLine(item, {
        title: "Product no longer available",
        href: `/products/${item.productId}`,
        availabilityNotice: "This product was removed or is not available.",
      });
    }

    const shop = product.shops;
    const shopId = shop?.id ?? "unknown";
    const shopName = shop?.name ?? "Direct / Partner Shop";
    const shopSlug = shop?.slug ?? null;
    const image = primaryProductImage(product.product_images, product.name);
    const variants = product.product_variants ?? [];
    const hasVariants = variants.length > 0;

    if (item.variantId) {
      const variant = variants.find(
        (v) => v.id.toLowerCase() === item.variantId?.toLowerCase()
      );
      if (!variant) {
        return buildUnavailableLine(item, {
          shopId,
          shopName,
          shopSlug,
          title: product.name,
          variantTitle: "Selected option",
          href: `/products/${product.id}`,
          image,
          availabilityNotice: "This option is no longer available.",
        });
      }

      const state = variantAvailability(variant.inventory);
      const isAvailable = state === "in_stock";
      const parsedPrice = toFiniteNumber(variant.price);
      const hasValidPrice = parsedPrice !== null && parsedPrice >= 0;
      const unitPrice = hasValidPrice ? parsedPrice : 0;
      const invQty = extractInventoryQuantity(variant.inventory);
      const maxStock =
        isAvailable && invQty !== null
          ? Math.min(invQty, MAX_QTY_PER_LINE)
          : 0;

      if (!isAvailable || !hasValidPrice || maxStock <= 0) {
        return buildUnavailableLine(item, {
          shopId,
          shopName,
          shopSlug,
          title: product.name,
          variantTitle: variantLabel(variant),
          href: `/products/${product.id}?variant=${variant.id}`,
          image,
          unitPrice,
          availabilityNotice: hasValidPrice
            ? availabilityLabel(state)
            : "Price not available",
        });
      }

      const effectiveQuantity = Math.min(item.quantity, maxStock);
      const stockExceeded = item.quantity > maxStock;
      const lineTotal = calculateLineTotal(unitPrice, effectiveQuantity);

      return {
        key: lineKey(item.productId, item.variantId),
        productId: item.productId,
        variantId: item.variantId,
        requestedQuantity: item.quantity,
        effectiveQuantity,
        shopId,
        shopName,
        shopSlug,
        title: product.name,
        variantTitle: variantLabel(variant),
        href: `/products/${product.id}?variant=${variant.id}`,
        image,
        unitPrice,
        isAvailable: true,
        isLowStock: false,
        stockExceeded,
        availabilityNotice: stockExceeded
          ? `Only ${maxStock} available in stock (subtotal reflects ${effectiveQuantity}).`
          : null,
        maxStock,
        lineTotal,
      };
    }

    // Product has variants, but saved cart line has no variantId selected:
    // never fall back to products.price.
    if (hasVariants) {
      return buildUnavailableLine(item, {
        shopId,
        shopName,
        shopSlug,
        title: product.name,
        href: `/products/${product.id}`,
        image,
        availabilityNotice:
          "Please select an option on the product page before purchasing.",
      });
    }

    const stock = resolveSimpleProductStock(
      product.stock_status,
      product.inventory
    );
    const parsedPrice = toFiniteNumber(product.price);
    const parsedSalePrice = toFiniteNumber(product.sale_price);
    const disc =
      parsedPrice !== null
        ? discountInfo(parsedPrice, parsedSalePrice)
        : null;
    const rawPrice = disc ? disc.salePrice : parsedPrice;
    const hasValidPrice = rawPrice !== null && rawPrice >= 0;
    const unitPrice = hasValidPrice ? rawPrice : 0;

    if (!stock.isAvailable || !hasValidPrice) {
      return buildUnavailableLine(item, {
        shopId,
        shopName,
        shopSlug,
        title: product.name,
        href: `/products/${product.id}`,
        image,
        unitPrice,
        availabilityNotice: hasValidPrice
          ? stock.notice ?? "Out of stock"
          : "Price not available",
      });
    }

    const effectiveQuantity = Math.min(item.quantity, stock.maxStock);
    const stockExceeded = item.quantity > stock.maxStock;
    const lineTotal = calculateLineTotal(unitPrice, effectiveQuantity);

    let availabilityNotice: string | null = stock.notice;
    if (stockExceeded) {
      availabilityNotice = `Only ${stock.maxStock} available in stock (subtotal reflects ${effectiveQuantity}).`;
    }

    return {
      key: lineKey(item.productId, item.variantId),
      productId: item.productId,
      variantId: null,
      requestedQuantity: item.quantity,
      effectiveQuantity,
      shopId,
      shopName,
      shopSlug,
      title: product.name,
      variantTitle: null,
      href: `/products/${product.id}`,
      image,
      unitPrice,
      isAvailable: true,
      isLowStock: stock.isLowStock,
      stockExceeded,
      availabilityNotice,
      maxStock: stock.maxStock,
      lineTotal,
    };
  });

  const subtotal = calculateSubtotal(
    lines.map((line) => ({
      lineTotal: line.lineTotal,
      isAvailable: line.isAvailable,
    }))
  );

  const availableCount = lines
    .filter((line) => line.isAvailable)
    .reduce((sum, line) => sum + line.effectiveQuantity, 0);

  return {
    lines,
    subtotal,
    availableCount,
    hasUnavailableItems: lines.some((line) => !line.isAvailable),
    hasStockWarnings: lines.some((line) => line.stockExceeded),
  };
}
