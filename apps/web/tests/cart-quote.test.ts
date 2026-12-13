// Unit tests and source guards for server-side cart quote rules in
// apps/web/lib/cart-quote.ts. Run with `pnpm --filter web test`.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  isProductStatusPurchasable,
  parseQuoteRequestItems,
  productStockLabel,
  quoteCartLines,
  resolveSimpleProductStock,
  type QuoteProduct,
} from "../lib/cart-quote.ts";
import { MAX_LINES, MAX_QTY_PER_LINE } from "../lib/cart.ts";

const P1 = "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11";
const P2 = "b0eebc99-9c0b-4ef8-bb6d-6bb9bd380a22";
const V1 = "c0eebc99-9c0b-4ef8-bb6d-6bb9bd380a33";
const S1 = "e0eebc99-9c0b-4ef8-bb6d-6bb9bd380a55";

function makeProduct(overrides: Partial<QuoteProduct> = {}): QuoteProduct {
  return {
    id: P1,
    name: "Galaxy S24",
    slug: "galaxy-s24",
    price: 79999,
    sale_price: null,
    stock_status: "in_stock",
    shops: { id: S1, name: "Kochi Mobile Hub", slug: "kochi-mobile-hub" },
    product_images: [],
    product_variants: [],
    inventory: null,
    ...overrides,
  };
}

// --- 1. Stock status & simple product inventory ----------------------------

test("productStockLabel and isProductStatusPurchasable cover schema statuses", () => {
  assert.equal(productStockLabel("in_stock"), "In stock");
  assert.equal(productStockLabel("low_stock"), "Low stock");
  assert.equal(productStockLabel("out_of_stock"), "Out of stock");

  assert.equal(isProductStatusPurchasable("in_stock"), true);
  assert.equal(isProductStatusPurchasable("low_stock"), true);
  assert.equal(isProductStatusPurchasable("out_of_stock"), false);
});

test("resolveSimpleProductStock allows low_stock and respects product inventory rows", () => {
  const lowNoInv = resolveSimpleProductStock("low_stock", null);
  assert.deepEqual(lowNoInv, {
    isAvailable: true,
    isLowStock: true,
    maxStock: MAX_QTY_PER_LINE,
    notice: "Low stock",
  });

  const inWithInv = resolveSimpleProductStock("in_stock", [{ quantity: 3 }]);
  assert.deepEqual(inWithInv, {
    isAvailable: true,
    isLowStock: false,
    maxStock: 3,
    notice: null,
  });

  const zeroInv = resolveSimpleProductStock("in_stock", { quantity: 0 });
  assert.deepEqual(zeroInv, {
    isAvailable: false,
    isLowStock: false,
    maxStock: 0,
    notice: "Out of stock",
  });
});

// --- 2. Request parsing & validation ---------------------------------------

test("parseQuoteRequestItems validates shape, UUIDs, quantities, and duplicates", () => {
  assert.equal(parseQuoteRequestItems(null).ok, false);
  assert.equal(parseQuoteRequestItems([{ productId: "bad", quantity: 1 }]).ok, false);
  assert.equal(
    parseQuoteRequestItems([{ productId: P1, variantId: "bad", quantity: 1 }]).ok,
    false
  );
  assert.equal(
    parseQuoteRequestItems([{ productId: P1, variantId: null, quantity: 0 }]).ok,
    false
  );
  assert.equal(
    parseQuoteRequestItems([{ productId: P1, variantId: null, quantity: 1.5 }]).ok,
    false
  );

  const tooMany = Array.from({ length: MAX_LINES + 1 }, () => ({
    productId: P1,
    variantId: null,
    quantity: 1,
  }));
  assert.equal(parseQuoteRequestItems(tooMany).ok, false);

  const merged = parseQuoteRequestItems([
    { productId: P1.toUpperCase(), variantId: null, quantity: 4 },
    { productId: P1, variantId: undefined, quantity: 9 },
  ]);
  assert.equal(merged.ok, true);
  if (merged.ok) {
    assert.deepEqual(merged.items, [
      { productId: P1, variantId: null, quantity: MAX_QTY_PER_LINE },
    ]);
  }
});

// --- 3. Quote calculation & edge cases -------------------------------------

test("quoteCartLines: allows low_stock product and applies valid sale_price", () => {
  const product = makeProduct({
    price: 25000,
    sale_price: 22999,
    stock_status: "low_stock",
  });
  const quote = quoteCartLines(
    [{ productId: P1, variantId: null, quantity: 2 }],
    { [P1]: product }
  );

  assert.equal(quote.lines.length, 1);
  const line = quote.lines[0]!;
  assert.equal(line.isAvailable, true);
  assert.equal(line.isLowStock, true);
  assert.equal(line.availabilityNotice, "Low stock");
  assert.equal(line.unitPrice, 22999);
  assert.equal(line.effectiveQuantity, 2);
  assert.equal(line.lineTotal, 45998);
  assert.equal(quote.subtotal, 45998);
  assert.equal(quote.availableCount, 2);
  assert.equal(quote.hasUnavailableItems, false);
  assert.equal(quote.hasStockWarnings, false);
});

test("quoteCartLines: clamps lineTotal and subtotal when stock falls below saved quantity", () => {
  const product = makeProduct({
    product_variants: [
      {
        id: V1,
        sku: "S24-256",
        storage: "256GB",
        ram: "8GB",
        color: "Black",
        model: null,
        price: 70000,
        inventory: [{ quantity: 2 }],
      },
    ],
  });

  const quote = quoteCartLines(
    [{ productId: P1, variantId: V1, quantity: 5 }],
    { [P1]: product }
  );

  const line = quote.lines[0]!;
  assert.equal(line.isAvailable, true);
  assert.equal(line.requestedQuantity, 5);
  assert.equal(line.effectiveQuantity, 2);
  assert.equal(line.maxStock, 2);
  assert.equal(line.stockExceeded, true);
  assert.match(line.availabilityNotice ?? "", /Only 2 available/);
  assert.equal(line.lineTotal, 140000);
  assert.equal(quote.subtotal, 140000);
  assert.equal(quote.availableCount, 2);
  assert.equal(quote.hasStockWarnings, true);
});

test("quoteCartLines: rejects variantId=null when product now has variants", () => {
  const product = makeProduct({
    price: 50000,
    product_variants: [
      {
        id: V1,
        sku: "S24-256",
        storage: "256GB",
        ram: "8GB",
        color: "Black",
        model: null,
        price: 70000,
        inventory: [{ quantity: 4 }],
      },
    ],
  });

  const quote = quoteCartLines(
    [{ productId: P1, variantId: null, quantity: 2 }],
    { [P1]: product }
  );

  const line = quote.lines[0]!;
  assert.equal(line.isAvailable, false);
  assert.equal(line.unitPrice, 0);
  assert.equal(line.effectiveQuantity, 0);
  assert.equal(line.lineTotal, 0);
  assert.match(line.availabilityNotice ?? "", /select an option/i);
  assert.equal(quote.subtotal, 0);
  assert.equal(quote.availableCount, 0);
  assert.equal(quote.hasUnavailableItems, true);
});

test("quoteCartLines: marks missing product and missing variant unavailable", () => {
  const product = makeProduct({
    id: P2,
    product_variants: [],
  });

  const quote = quoteCartLines(
    [
      { productId: P1, variantId: null, quantity: 1 },
      { productId: P2, variantId: V1, quantity: 1 },
    ],
    { [P2]: product }
  );

  assert.equal(quote.lines[0]?.isAvailable, false);
  assert.equal(quote.lines[0]?.title, "Product no longer available");
  assert.equal(quote.lines[1]?.isAvailable, false);
  assert.match(quote.lines[1]?.availabilityNotice ?? "", /no longer available/i);
  assert.equal(quote.subtotal, 0);
  assert.equal(quote.hasUnavailableItems, true);
});

test("quoteCartLines: handles out_of_stock simple products with and without inventory", () => {
  const outStatus = makeProduct({
    id: P1,
    stock_status: "out_of_stock",
    inventory: [{ quantity: 5 }],
  });
  const outInventory = makeProduct({
    id: P2,
    stock_status: "in_stock",
    inventory: [{ quantity: 0 }],
  });

  const quote = quoteCartLines(
    [
      { productId: P1, variantId: null, quantity: 1 },
      { productId: P2, variantId: null, quantity: 1 },
    ],
    { [P1]: outStatus, [P2]: outInventory }
  );

  assert.equal(quote.lines[0]?.isAvailable, false);
  assert.equal(quote.lines[0]?.availabilityNotice, "Out of stock");
  assert.equal(quote.lines[1]?.isAvailable, false);
  assert.equal(quote.lines[1]?.availabilityNotice, "Out of stock");
  assert.equal(quote.subtotal, 0);
  assert.equal(quote.availableCount, 0);
});

test("quoteCartLines: low_stock simple product with exceeded inventory shows warning and clamps total", () => {
  const product = makeProduct({
    price: 1000,
    stock_status: "low_stock",
    inventory: [{ quantity: 2 }],
  });

  const quote = quoteCartLines(
    [{ productId: P1, variantId: null, quantity: 4 }],
    { [P1]: product }
  );

  const line = quote.lines[0]!;
  assert.equal(line.isAvailable, true);
  assert.equal(line.isLowStock, true);
  assert.equal(line.stockExceeded, true);
  assert.equal(line.effectiveQuantity, 2);
  assert.equal(line.lineTotal, 2000);
  assert.match(line.availabilityNotice ?? "", /Only 2 available/);
  assert.equal(quote.hasStockWarnings, true);
});

test("quoteCartLines: handles variant not_listed, out_of_stock, and invalid prices", () => {
  const v2 = "d0eebc99-9c0b-4ef8-bb6d-6bb9bd380a44";
  const variantProduct = makeProduct({
    id: P1,
    product_variants: [
      {
        id: V1,
        sku: "SKU-UNLISTED",
        storage: null,
        ram: null,
        color: "Black",
        model: null,
        price: 5000,
        inventory: [],
      },
      {
        id: v2,
        sku: "SKU-ZERO",
        storage: null,
        ram: null,
        color: "Blue",
        model: null,
        price: 5000,
        inventory: [{ quantity: 0 }],
      },
    ],
  });
  const badPriceProduct = makeProduct({
    id: P2,
    price: -10,
    stock_status: "in_stock",
  });

  const quote = quoteCartLines(
    [
      { productId: P1, variantId: V1, quantity: 1 },
      { productId: P1, variantId: v2, quantity: 1 },
      { productId: P2, variantId: null, quantity: 1 },
    ],
    { [P1]: variantProduct, [P2]: badPriceProduct }
  );

  assert.equal(quote.lines[0]?.isAvailable, false);
  assert.equal(quote.lines[0]?.availabilityNotice, "Availability not listed");
  assert.equal(quote.lines[1]?.isAvailable, false);
  assert.equal(quote.lines[1]?.availabilityNotice, "Out of stock");
  assert.equal(quote.lines[2]?.isAvailable, false);
  assert.equal(quote.lines[2]?.availabilityNotice, "Price not available");
  assert.equal(quote.subtotal, 0);
});

test("quoteCartLines: accepts numeric-string prices and aggregates multi-shop subtotal", () => {
  const s2 = "f0eebc99-9c0b-4ef8-bb6d-6bb9bd380a66";
  const p1 = makeProduct({
    id: P1,
    price: "15000.00",
    sale_price: "12500.50",
    stock_status: "in_stock",
  });
  const p2 = makeProduct({
    id: P2,
    shops: { id: s2, name: "Ernakulam Tech", slug: "ernakulam-tech" },
    product_variants: [
      {
        id: V1,
        sku: "VAR-1",
        storage: "128GB",
        ram: null,
        color: null,
        model: null,
        price: 3000,
        inventory: [{ quantity: 2 }],
      },
    ],
  });

  const quote = quoteCartLines(
    [
      { productId: P1, variantId: null, quantity: 2 },
      { productId: P2, variantId: V1, quantity: 5 },
    ],
    { [P1]: p1, [P2]: p2 }
  );

  assert.equal(quote.lines[0]?.unitPrice, 12500.5);
  assert.equal(quote.lines[0]?.lineTotal, 25001);
  assert.equal(quote.lines[1]?.effectiveQuantity, 2);
  assert.equal(quote.lines[1]?.lineTotal, 6000);
  assert.equal(quote.subtotal, 31001);
  assert.equal(quote.availableCount, 4);
  assert.equal(quote.hasStockWarnings, true);
  assert.equal(quote.hasUnavailableItems, false);
});

// --- 4. Source guards ------------------------------------------------------

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.join(here, "..");

test("source guard: /cart calls POST /api/cart/quote and reads live items from useCart", () => {
  const cartPage = readFileSync(path.join(webDir, "app", "cart", "page.tsx"), "utf8");
  assert.match(cartPage, /\/api\/cart\/quote/);
  assert.match(cartPage, /itemsByKey/);
  assert.ok(!/supabase\/client/.test(cartPage), "no direct browser Supabase import in /cart");
  assert.ok(!/discontinued|preorder/.test(cartPage), "no non-schema stock statuses in /cart");
});

test("source guard: POST /api/cart/quote uses server client, shared helpers, and no-store", () => {
  const routeFile = readFileSync(
    path.join(webDir, "app", "api", "cart", "quote", "route.ts"),
    "utf8"
  );
  assert.match(routeFile, /lib\/supabase\/server/);
  assert.match(routeFile, /parseQuoteRequestItems/);
  assert.match(routeFile, /quoteCartLines/);
  assert.match(routeFile, /Cache-Control.*no-store/);
});

test("source guard: /products/[id] uses shared simple product stock rules", () => {
  const detailPage = readFileSync(
    path.join(webDir, "app", "products", "[id]", "page.tsx"),
    "utf8"
  );
  assert.match(detailPage, /resolveSimpleProductStock/);
  assert.match(detailPage, /productStockLabel/);
});
