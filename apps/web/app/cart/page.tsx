"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import ProductImage from "../../components/ProductImage";
import { useCart } from "../../components/CartProvider";
import {
  type CartQuoteResponse,
  type QuotedCartLine,
} from "../../lib/cart-quote";
import {
  calculateLineTotal,
  calculateSubtotal,
  lineKey,
  type CartItem,
} from "../../lib/cart";

function formatPrice(amount: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(amount);
}

export default function CartPage() {
  const { items, isLoaded, updateQuantity, removeItem, clearCart } = useCart();
  const [quote, setQuote] = useState<CartQuoteResponse | null>(null);
  const [quotedKeys, setQuotedKeys] = useState<string[]>([]);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retryTrigger, setRetryTrigger] = useState<number>(0);

  // Canonical signature including quantities so quantity changes also re-quote
  // live pricing and stock limits from the server.
  const itemsPayloadKey = useMemo(() => JSON.stringify(items), [items]);
  const currentLineKeys = useMemo(
    () => items.map((item) => lineKey(item.productId, item.variantId)),
    [items]
  );

  // Show the initial loading spinner if any cart line has never been quoted yet
  // (prevents flashing "Product no longer available" / Rs 0.00 before quote resolves).
  const pendingInitial = useMemo(() => {
    if (!isLoaded || currentLineKeys.length === 0) return false;
    if (!quote) return true;
    const quotedSet = new Set(quotedKeys);
    return currentLineKeys.some((key) => !quotedSet.has(key));
  }, [isLoaded, currentLineKeys, quote, quotedKeys]);

  useEffect(() => {
    if (!isLoaded) return;
    if (items.length === 0) {
      setQuote(null);
      setQuotedKeys([]);
      setIsRefreshing(false);
      setLoadError(null);
      return;
    }

    const controller = new AbortController();
    setLoadError(null);
    setIsRefreshing(true);

    const fetchQuote = async () => {
      try {
        const res = await fetch("/api/cart/quote", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ items }),
          cache: "no-store",
          signal: controller.signal,
        });

        const payload = (await res.json().catch(() => null)) as
          | CartQuoteResponse
          | { error?: string }
          | null;

        if (controller.signal.aborted) return;

        if (!res.ok || !payload || !("lines" in payload)) {
          const message =
            payload && "error" in payload && typeof payload.error === "string"
              ? payload.error
              : "Could not validate cart items. Please check your connection and try again.";
          setLoadError(message);
          setIsRefreshing(false);
          return;
        }

        setQuote(payload);
        setQuotedKeys(payload.lines.map((line) => line.key));
        setIsRefreshing(false);
      } catch (err: unknown) {
        if (controller.signal.aborted) return;
        console.error(err);
        setLoadError(
          "Could not validate cart items. Please check your connection and try again."
        );
        setIsRefreshing(false);
      }
    };

    fetchQuote();

    return () => {
      controller.abort();
    };
  }, [itemsPayloadKey, items, isLoaded, retryTrigger]);

  const itemsByKey = useMemo(() => {
    const map = new Map<string, CartItem>();
    for (const item of items) {
      map.set(lineKey(item.productId, item.variantId), item);
    }
    return map;
  }, [items]);

  const quotedLines = useMemo(() => {
    const lines = quote?.lines ?? [];
    return lines
      .filter((line) => itemsByKey.has(line.key))
      .map((line) => {
        const liveQty = itemsByKey.get(line.key)!.quantity;
        if (liveQty === line.requestedQuantity) return line;
        const effectiveQuantity = line.isAvailable
          ? Math.min(liveQty, line.maxStock)
          : 0;
        const stockExceeded = line.isAvailable && liveQty > line.maxStock;
        return {
          ...line,
          requestedQuantity: liveQty,
          effectiveQuantity,
          stockExceeded,
          availabilityNotice: stockExceeded
            ? `Only ${line.maxStock} available in stock (subtotal reflects ${effectiveQuantity}).`
            : line.isLowStock
              ? "Low stock"
              : line.isAvailable
                ? null
                : line.availabilityNotice,
          lineTotal: line.isAvailable
            ? calculateLineTotal(line.unitPrice, effectiveQuantity)
            : 0,
        };
      });
  }, [quote, itemsByKey]);

  const shopGroups = useMemo(() => {
    const groups: {
      shopId: string;
      shopName: string;
      shopSlug: string | null;
      lines: QuotedCartLine[];
    }[] = [];

    for (const line of quotedLines) {
      let group = groups.find((g) => g.shopId === line.shopId);
      if (!group) {
        group = {
          shopId: line.shopId,
          shopName: line.shopName,
          shopSlug: line.shopSlug,
          lines: [],
        };
        groups.push(group);
      }
      group.lines.push(line);
    }
    return groups;
  }, [quotedLines]);

  const subtotal = useMemo(
    () =>
      calculateSubtotal(
        quotedLines.map((line) => ({
          lineTotal: line.lineTotal,
          isAvailable: line.isAvailable,
        }))
      ),
    [quotedLines]
  );
  const availableCount = useMemo(
    () =>
      quotedLines
        .filter((line) => line.isAvailable)
        .reduce((sum, line) => sum + line.effectiveQuantity, 0),
    [quotedLines]
  );
  const hasUnavailableItems = quotedLines.some((line) => !line.isAvailable);
  const hasStockWarnings = quotedLines.some((line) => line.stockExceeded);

  if (!isLoaded) {
    return (
      <main className="min-h-screen p-4 sm:p-8">
        <div className="max-w-4xl mx-auto space-y-6">
          <h1 className="text-2xl font-semibold">Shopping Cart</h1>
          <p className="text-sm text-neutral-500">Loading your cart...</p>
        </div>
      </main>
    );
  }

  if (items.length === 0) {
    return (
      <main className="min-h-screen p-4 sm:p-8">
        <div className="max-w-4xl mx-auto space-y-6">
          <div className="flex items-center justify-between">
            <h1 className="text-2xl font-semibold">Shopping Cart</h1>
            <Link
              href="/products"
              className="text-sm text-neutral-600 hover:underline"
            >
              ← Back to products
            </Link>
          </div>
          <div className="border rounded-xl p-10 text-center space-y-4 bg-neutral-50/50">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="48"
              height="48"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="mx-auto text-neutral-400"
              aria-hidden="true"
            >
              <circle cx="8" cy="21" r="1" />
              <circle cx="19" cy="21" r="1" />
              <path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12" />
            </svg>
            <div className="space-y-1">
              <h2 className="text-lg font-medium text-neutral-800">
                Your cart is empty
              </h2>
              <p className="text-sm text-neutral-500">
                Looks like you haven&apos;t added any products to your cart yet.
              </p>
            </div>
            <div>
              <Link
                href="/products"
                className="inline-flex items-center justify-center px-5 py-2.5 bg-neutral-900 text-white rounded-lg text-sm font-medium hover:bg-neutral-800 transition-colors shadow-sm"
              >
                Browse Products
              </Link>
            </div>
          </div>
        </div>
      </main>
    );
  }

  if (pendingInitial) {
    if (loadError) {
      return (
        <main className="min-h-screen p-4 sm:p-8">
          <div className="max-w-4xl mx-auto space-y-6">
            <h1 className="text-2xl font-semibold">Shopping Cart</h1>
            <div className="border border-red-200 bg-red-50 rounded-xl p-6 space-y-3">
              <h2 className="text-base font-semibold text-red-800">
                Unable to load cart items
              </h2>
              <p className="text-sm text-red-700">{loadError}</p>
              <button
                type="button"
                onClick={() => setRetryTrigger((c) => c + 1)}
                className="inline-flex items-center px-4 py-2 bg-red-600 hover:bg-red-700 text-white text-sm font-medium rounded-lg transition-colors shadow-sm"
              >
                Retry
              </button>
            </div>
          </div>
        </main>
      );
    }

    return (
      <main className="min-h-screen p-4 sm:p-8">
        <div className="max-w-4xl mx-auto space-y-6">
          <h1 className="text-2xl font-semibold">Shopping Cart</h1>
          <div className="border rounded-xl p-8 bg-neutral-50/50 text-center space-y-3">
            <div className="inline-block h-6 w-6 animate-spin rounded-full border-2 border-neutral-300 border-t-neutral-800" />
            <p className="text-sm text-neutral-500">
              Checking price and availability...
            </p>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen p-4 sm:p-8">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold">Shopping Cart</h1>
            <p className="text-xs text-neutral-500 mt-1">
              Guest cart saved to your browser ·{" "}
              {isRefreshing ? "Updating live prices..." : "Live prices verified"}
            </p>
          </div>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={clearCart}
              className="text-xs text-neutral-500 hover:text-red-600 transition-colors"
            >
              Clear cart
            </button>
            <Link
              href="/products"
              className="text-sm text-neutral-600 hover:underline"
            >
              ← Continue Shopping
            </Link>
          </div>
        </div>

        {loadError && (
          <div className="p-3 text-sm rounded-lg bg-red-50 text-red-700 border border-red-200 flex items-center justify-between gap-4">
            <span>Could not update live item status: {loadError}</span>
            <button
              type="button"
              onClick={() => setRetryTrigger((c) => c + 1)}
              className="text-xs font-medium underline shrink-0"
            >
              Retry
            </button>
          </div>
        )}

        <div className="grid gap-8 lg:grid-cols-3 lg:items-start">
          <div className="space-y-6 lg:col-span-2">
            {shopGroups.map((group) => (
              <section
                key={group.shopId}
                className="border rounded-xl bg-white overflow-hidden shadow-sm"
              >
                <div className="border-b bg-neutral-50 px-4 py-3 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-neutral-800">
                      {group.shopName}
                    </span>
                    {group.shopSlug && (
                      <Link
                        href={`/shops/${group.shopSlug}`}
                        className="text-xs text-neutral-500 hover:underline"
                      >
                        (visit shop)
                      </Link>
                    )}
                  </div>
                  <span className="text-xs text-neutral-500">
                    {group.lines.length} {group.lines.length === 1 ? "item" : "items"}
                  </span>
                </div>

                <ul className="divide-y divide-neutral-100">
                  {group.lines.map((line) => (
                    <li
                      key={line.key}
                      className="p-4 flex flex-col sm:flex-row gap-4 sm:items-center justify-between"
                    >
                      <div className="flex gap-4 min-w-0">
                        <div className="shrink-0">
                          <ProductImage image={line.image} variant="thumb" />
                        </div>
                        <div className="min-w-0 space-y-1">
                          <Link
                            href={line.href}
                            className="font-medium text-sm text-neutral-900 hover:underline block break-words"
                          >
                            {line.title}
                          </Link>
                          {line.variantTitle && (
                            <p className="text-xs text-neutral-500 break-words">
                              {line.variantTitle}
                            </p>
                          )}
                          <div className="text-sm font-semibold text-neutral-900">
                            {line.isAvailable ? (
                              formatPrice(line.unitPrice)
                            ) : (
                              <span className="text-neutral-400 line-through">
                                {formatPrice(line.unitPrice)}
                              </span>
                            )}
                          </div>
                          {line.availabilityNotice && (
                            <div className="flex flex-wrap items-center gap-2">
                              <p
                                className={
                                  "text-xs font-medium " +
                                  (!line.isAvailable
                                    ? "text-red-600"
                                    : "text-amber-700")
                                }
                              >
                                {line.availabilityNotice}
                              </p>
                              {line.isAvailable && line.stockExceeded && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateQuantity(
                                      line.productId,
                                      line.variantId,
                                      line.maxStock,
                                      line.maxStock
                                    )
                                  }
                                  className="text-xs font-medium text-amber-800 underline hover:text-amber-900"
                                >
                                  Adjust to {line.maxStock}
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-6 shrink-0 pt-2 sm:pt-0 border-t sm:border-0 border-neutral-100">
                        <div className="flex items-center gap-2 border rounded-lg px-2 py-1 bg-white">
                          <button
                            type="button"
                            aria-label={`Decrease quantity of ${line.title}`}
                            onClick={() =>
                              updateQuantity(
                                line.productId,
                                line.variantId,
                                line.requestedQuantity - 1,
                                line.maxStock
                              )
                            }
                            className="text-neutral-600 hover:text-neutral-900 w-6 h-6 flex items-center justify-center font-bold text-sm disabled:opacity-30"
                          >
                            −
                          </button>
                          <span className="w-6 text-center text-sm font-medium">
                            {line.requestedQuantity}
                          </span>
                          <button
                            type="button"
                            aria-label={`Increase quantity of ${line.title}`}
                            disabled={
                              !line.isAvailable ||
                              line.requestedQuantity >= line.maxStock
                            }
                            onClick={() =>
                              updateQuantity(
                                line.productId,
                                line.variantId,
                                line.requestedQuantity + 1,
                                line.maxStock
                              )
                            }
                            className="text-neutral-600 hover:text-neutral-900 w-6 h-6 flex items-center justify-center font-bold text-sm disabled:opacity-30 disabled:cursor-not-allowed"
                          >
                            +
                          </button>
                        </div>

                        <div className="text-right min-w-20">
                          <div className="text-sm font-bold text-neutral-900">
                            {line.isAvailable ? (
                              formatPrice(line.lineTotal)
                            ) : (
                              <span className="text-neutral-400">—</span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              removeItem(line.productId, line.variantId)
                            }
                            className="text-xs text-neutral-500 hover:text-red-600 transition-colors mt-1"
                          >
                            Remove
                          </button>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>

          <aside className="border rounded-xl p-6 bg-white shadow-sm space-y-4 lg:sticky lg:top-24">
            <h2 className="text-lg font-semibold text-neutral-900">
              Order Summary
            </h2>

            <div className="space-y-2 text-sm">
              <div className="flex justify-between text-neutral-600">
                <span>Available items</span>
                <span>{availableCount}</span>
              </div>
              <div className="flex justify-between text-neutral-600">
                <span>Shipping</span>
                <span>Calculated at checkout</span>
              </div>
              <div className="border-t pt-3 flex justify-between font-semibold text-base text-neutral-900">
                <span>Subtotal</span>
                <span>{formatPrice(subtotal)}</span>
              </div>
            </div>

            {hasStockWarnings && (
              <p className="text-xs text-amber-700 bg-amber-50 p-2.5 rounded-lg border border-amber-200">
                Some quantities exceed current stock. Line totals and subtotal
                reflect available stock only.
              </p>
            )}

            {hasUnavailableItems && (
              <p className="text-xs text-amber-700 bg-amber-50 p-2.5 rounded-lg border border-amber-200">
                Unavailable items are excluded from the order subtotal.
              </p>
            )}

            <div className="pt-2 space-y-2">
              <button
                type="button"
                disabled={true}
                className="w-full py-3 px-4 rounded-lg bg-neutral-200 text-neutral-500 font-medium text-sm cursor-not-allowed border border-neutral-300"
              >
                Proceed to Checkout (Coming soon)
              </button>
              <p className="text-xs text-center text-neutral-500">
                Online checkout will be enabled in an upcoming release.
              </p>
            </div>
          </aside>
        </div>
      </div>
    </main>
  );
}
