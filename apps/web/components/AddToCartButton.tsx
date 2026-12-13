"use client";

import { useEffect, useState } from "react";
import { tryAddItem } from "../lib/cart";
import { useCart } from "./CartProvider";

type AddToCartButtonProps = {
  productId: string;
  variantId?: string | null;
  disabled?: boolean;
  disabledReason?: string;
  maxStock?: number;
};

type FeedbackState = {
  kind: "added" | "limit";
  text: string;
} | null;

export default function AddToCartButton({
  productId,
  variantId,
  disabled = false,
  disabledReason,
  maxStock,
}: AddToCartButtonProps) {
  const { items, isLoaded, addItem } = useCart();
  const [feedback, setFeedback] = useState<FeedbackState>(null);

  useEffect(() => {
    setFeedback(null);
  }, [productId, variantId]);

  useEffect(() => {
    if (!feedback) return;
    const timer = setTimeout(() => {
      setFeedback(null);
    }, 1800);
    return () => clearTimeout(timer);
  }, [feedback]);

  const handleAdd = () => {
    if (disabled || !isLoaded) return;
    const result = tryAddItem(
      items,
      { productId, variantId, quantity: 1 },
      maxStock
    );
    if (result.status === "added" && result.addedQuantity > 0) {
      addItem(productId, variantId, 1, maxStock);
      setFeedback({ kind: "added", text: "Added to cart ✓" });
      return;
    }
    if (result.status === "at_max_qty") {
      setFeedback({ kind: "limit", text: "Maximum quantity already in cart" });
      return;
    }
    if (result.status === "cart_full") {
      setFeedback({ kind: "limit", text: "Cart is full (max 50 lines)" });
      return;
    }
    setFeedback({ kind: "limit", text: "Currently unavailable" });
  };

  const buttonLabel = feedback
    ? feedback.text
    : disabled
      ? (disabledReason ?? "Unavailable")
      : "Add to Cart";

  return (
    <div className="space-y-1.5">
      <button
        type="button"
        onClick={handleAdd}
        disabled={disabled || !isLoaded}
        aria-live="polite"
        className={
          "w-full py-3 px-6 rounded-lg font-medium text-sm transition-all focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 " +
          (disabled
            ? "bg-neutral-200 text-neutral-400 cursor-not-allowed border border-neutral-300"
            : feedback?.kind === "added"
              ? "bg-green-700 text-white focus-visible:outline-green-700 shadow-sm"
              : feedback?.kind === "limit"
                ? "bg-amber-600 text-white focus-visible:outline-amber-600 shadow-sm"
                : "bg-neutral-900 text-white hover:bg-neutral-800 focus-visible:outline-neutral-900 shadow-sm")
        }
      >
        {buttonLabel}
      </button>
      {disabled && disabledReason && (
        <p className="text-xs text-neutral-500 text-center">{disabledReason}</p>
      )}
    </div>
  );
}
