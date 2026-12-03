"use client";

import { useEffect, useRef } from "react";
import Markdown from "react-markdown";
import type { StoreProduct } from "@/lib/catalog";

export default function ProductDetails({ product, onClose }: { product: StoreProduct; onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previousOverflow = document.body.style.overflow;
    dialog.showModal();
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
      dialog.close();
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className="product-details-modal"
      aria-labelledby="product-details-title"
      onClose={(event) => { if (!event.currentTarget.open) onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <article className="product-details-content">
        <header className="product-details-header">
          <div>
            <span className="eyebrow">{product.category?.name || "Nutremax"}</span>
            <h2 id="product-details-title">{product.title}</h2>
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Cerrar descripción">×</button>
        </header>
        {product.imageUrl && <img className="product-details-image" src={product.imageUrl} alt={product.title} />}
        <div className="product-description">
          <Markdown skipHtml components={{ h1: ({ children }) => <h3>{children}</h3>, h2: ({ children }) => <h3>{children}</h3> }}>
            {product.description.trim() || product.shortDescription}
          </Markdown>
        </div>
      </article>
    </dialog>
  );
}
