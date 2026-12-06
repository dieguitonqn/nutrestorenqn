"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { SubmitEvent } from "react";
import Image from "next/image";
import Script from "next/script";
import ProductDetails from "@/components/product-details";
import type { ProductVariant, StoreProduct } from "@/lib/catalog";

type CartLine = { productId: string; variantId: number; quantity: number };
type Cart = Record<string, CartLine>;
type StoreSettings = { deliveryEnabled: boolean; deliveryFee: number; deliveryArea: string };
type CreatedOrder = { orderCode: string; status: string; total: number; subtotal: number; deliveryFee: number; items: { title: string; variantName: string; quantity: number; lineTotal: number }[] };

const CART_KEY = "nutre-store-nqn.cart.v1";
const money = new Intl.NumberFormat("es-AR", {
  style: "currency",
  currency: "ARS",
  maximumFractionDigits: 0,
});

function readCart(raw: string | null): Cart {
  if (!raw) return {};
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  return Object.fromEntries(
    Object.entries(parsed).flatMap(([key, value]) => {
      if (!value || typeof value !== "object") return [];
      const line = value as Partial<CartLine>;
      if (
        typeof line.productId !== "string" ||
        !Number.isInteger(line.variantId) ||
        !Number.isInteger(line.quantity) ||
        Number(line.quantity) < 1
      ) return [];
      return [[key, { productId: line.productId, variantId: Number(line.variantId), quantity: Number(line.quantity) }]];
    }),
  );
}

function variantsFor(product: StoreProduct) { return product.variants; }

function variantById(product: StoreProduct, id: number): ProductVariant | undefined {
  return variantsFor(product).find((variant) => variant.id === id);
}

export default function Storefront({ products }: { products: StoreProduct[] }) {
  const [cart, setCart] = useState<Cart>({});
  const [cartReady, setCartReady] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("Todas");
  const [maxPrice, setMaxPrice] = useState("");
  const [variants, setVariants] = useState<Record<string, number>>({});
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [settings, setSettings] = useState<StoreSettings>({ deliveryEnabled: false, deliveryFee: 0, deliveryArea: "Neuquén capital, zona centro" });
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [createdOrder, setCreatedOrder] = useState<CreatedOrder | null>(null);
  const [detailProduct, setDetailProduct] = useState<StoreProduct | null>(null);

  useEffect(() => {
    fetch("/api/store-settings", { cache: "no-store" }).then((response) => response.json()).then((value) => setSettings(value)).catch(() => {});
  }, []);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(CART_KEY);
      setCart(readCart(saved));
    } catch {
      try {
        window.localStorage.removeItem(CART_KEY);
      } catch {
        // The storefront remains usable when browser storage is unavailable.
      }
    } finally {
      setCartReady(true);
    }
  }, []);

  useEffect(() => {
    if (!cartReady) return;
    try {
      window.localStorage.setItem(CART_KEY, JSON.stringify(cart));
    } catch {
      // Cart persistence is best-effort; it is never trusted as an order source.
    }
  }, [cart, cartReady]);

  const categories = useMemo(
    () => ["Todas", ...Array.from(new Set(products.map((p) => p.category?.name).filter(Boolean) as string[]))],
    [products],
  );

  const sortedProducts = useMemo(() => {
    const term = search.trim().toLocaleLowerCase("es-AR");
    const visible = products.filter((product) => {
      const matchesText =
        !term ||
        product.title.toLocaleLowerCase("es-AR").includes(term) ||
        product.shortDescription.toLocaleLowerCase("es-AR").includes(term);
      const matchesCategory = category === "Todas" || product.category?.name === category;
      const activeVariants = variantsFor(product);
      const lowestPrice = Math.min(...activeVariants.map((variant) => variant.price));
      const matchesPrice = !maxPrice || lowestPrice <= Number(maxPrice);
      return matchesText && matchesCategory && matchesPrice;
    });

    return visible.sort((a, b) => {
      const aSoldOut = variantsFor(a).every((variant) => !variant.available);
      const bSoldOut = variantsFor(b).every((variant) => !variant.available);
      return Number(aSoldOut) - Number(bSoldOut) || a.title.localeCompare(b.title, "es-AR");
    });
  }, [products, search, category, maxPrice]);

  const cartEntries = useMemo(() => {
    return Object.entries(cart).flatMap(([key, line]) => {
      const product = products.find((item) => item.documentId === line.productId);
      const variant = product && variantById(product, line.variantId);
      if (!product || !variant || !variant.available) return [];
      return [{ key, product, variant, quantity: line.quantity }];
    });
  }, [cart, products]);

  const itemCount = cartEntries.reduce((total, entry) => total + entry.quantity, 0);
  const subtotal = cartEntries.reduce((total, entry) => total + entry.variant.price * entry.quantity, 0);

  function selectedVariant(product: StoreProduct) {
    const active = variantsFor(product);
    const chosen = variantById(product, variants[product.documentId] ?? -1);
    return chosen ?? active.find((variant) => variant.available) ?? active[0];
  }

  function addToCart(product: StoreProduct) {
    const variant = selectedVariant(product);
    if (!variant || !variant.available) return;
    const key = `${product.documentId}:${variant.id}`;
    const addedQuantity = quantities[product.documentId] ?? 1;
    setCart((state) => {
      const currentQuantity = state[key]?.quantity ?? 0;
      return {
        ...state,
        [key]: {
          productId: product.documentId,
          variantId: variant.id,
          quantity: currentQuantity + addedQuantity,
        },
      };
    });
    setCartOpen(true);
  }

  function adjust(key: string, delta: number) {
    setCart((state) => {
      const line = state[key];
      const product = line && products.find((item) => item.documentId === line.productId);
      const variant = product && line && variantById(product, line.variantId);
      if (!line || !variant) return state;
      const quantity = line.quantity + delta;
      if (quantity < 1) {
        const next = { ...state };
        delete next[key];
        return next;
      }
      return { ...state, [key]: { ...line, quantity } };
    });
  }

  function remove(key: string) {
    setCart((state) => {
      const next = { ...state };
      delete next[key];
      return next;
    });
  }

  async function submitOrder(input: { customerName: string; customerPhone: string; customerEmail: string; fulfillment: string; deliveryAddress: string; turnstileToken: string; website: string; idempotencyKey: string }) {
    const response = await fetch("/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...input, items: cartEntries.map(({ product, variant, quantity }) => ({
        productId: product.documentId,
        variantId: variant.id,
        variantIndex: product.variants.findIndex((entry) => entry.id === variant.id),
        variantName: variant.name,
        quantity,
      })) }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "No pudimos guardar el pedido");
    setCreatedOrder(result as CreatedOrder);
    setCart({});
    setCartOpen(false);
    setCheckoutOpen(false);
  }

  return (
    <main className="store-shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="Nutre Store NQN, inicio">
          <StoreMark className="brand-mark" />
          <span className="brand-copy"><strong>Nutre Store</strong><small>NQN · Neuquén</small></span>
        </a>
        {/* <p className="topbar-note">Nutremax en Neuquén</p> */}
        <button className="cart-trigger" onClick={() => setCartOpen(true)} aria-label={`Abrir carrito, ${itemCount} productos`}>
          <CartIcon /> <span>Mi carrito</span><b>{itemCount}</b>
        </button>
      </header>

      <section className="hero">
        <div className="hero-copy">
          {/* <span className="eyebrow"><i /> Neuquén capital</span> */}
          <h1>NUTREMAX</h1>
          <h2 className="hero-tagline">POTENCIÁ TU ESFUERZO</h2>
          
          <p>Productos Nutremax, atención personalizada y precios razonables.</p>
          {/* <a className="hero-link" href="#catalogo">Explorar catálogo <span>↓</span></a> */}
        </div>
        <div className="hero-art" aria-hidden="true">
          <div className="hero-glow" />
          <div className="hero-disc disc-one" />
          <div className="hero-disc disc-two" />
          <div className="hero-logo-lockup">
            <StoreMark className="hero-logo-mark" />
            <span>Nutre Store <b>NQN</b></span>
          </div>
        </div>
      </section>

      <section className="catalog-section" id="catalogo">
        <div className="section-heading">
          <div><span className="eyebrow muted">Encontrá tu próximo favorito</span><h2>Catálogo</h2></div>
          <span className="result-count">{sortedProducts.length} productos</span>
        </div>

        <div className="catalog-tools">
          <label className="search-box">
            <SearchIcon />
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar producto..." aria-label="Buscar producto por nombre o descripción" />
            {search && <button className="clear-search" onClick={() => setSearch("")} aria-label="Limpiar búsqueda">×</button>}
          </label>
          <label className="price-filter"><span>Hasta</span><span className="currency">$</span><input inputMode="numeric" value={maxPrice} onChange={(event) => setMaxPrice(event.target.value.replace(/\D/g, ""))} placeholder="Precio" aria-label="Precio máximo" /></label>
        </div>

        <nav className="category-list" aria-label="Filtrar por categoría">
          {categories.map((item) => <button key={item} className={category === item ? "category-chip selected" : "category-chip"} onClick={() => setCategory(item)}>{item}</button>)}
        </nav>

        {sortedProducts.length > 0 ? (
          <div className="product-grid">
            {sortedProducts.map((product, index) => {
              const activeVariants = variantsFor(product);
              const selected = selectedVariant(product);
              const soldOut = activeVariants.length === 0 || activeVariants.every((variant) => !variant.available);
              const chosenQty = quantities[product.documentId] ?? 1;
              return (
                <article key={product.documentId} className={`product-card${soldOut ? " sold-out" : ""}`} style={{ "--card-index": index } as React.CSSProperties}>
                  <div className="product-visual">
                    <button type="button" className="product-details-trigger" onClick={() => setDetailProduct(product)} aria-label={`Ver descripción de ${product.title}`} aria-haspopup="dialog"><span>Ver detalle ↗</span></button>
                    <span className="product-category">{product.category?.name ?? "Nutremax"}</span>
                    {product.imageUrl ? <img className="product-photo" src={product.imageUrl} alt={product.title} loading="lazy" /> : <div className="product-art" aria-hidden="true"><div className="art-ring" /><div className="art-pack"><span>NM</span><b>{product.title.split(" ")[0]}</b><i /></div></div>}
                    <span className={`availability ${soldOut ? "unavailable" : selected?.scarce ? "low" : "available"}`}><i />{soldOut ? "Agotado" : selected?.scarce ? "Quedan pocas" : "Disponible"}</span>
                  </div>
                  <div className="product-info">
                    <h3>{product.title}</h3>
                    <p>{product.shortDescription}</p>
                    {activeVariants.length > 1 && <label className="variant-select"><span>Presentación</span><select value={selected?.id} onChange={(event) => setVariants((state) => ({ ...state, [product.documentId]: Number(event.target.value) }))}>{activeVariants.map((variant) => <option key={variant.id} value={variant.id} disabled={!variant.available}>{variant.name}{variant.available ? "" : " · Agotado"}</option>)}</select></label>}
                    <div className="product-buy-row">
                      <div className="product-price"><small>Desde</small><strong>{selected ? money.format(selected.price) : "—"}</strong></div>
                      <div className="buy-actions">
                        <div className="quantity-stepper"><button aria-label="Restar cantidad" disabled={soldOut || !selected?.available || chosenQty <= 1} onClick={() => setQuantities((state) => ({ ...state, [product.documentId]: Math.max(1, chosenQty - 1) }))}>−</button><span>{chosenQty}</span><button aria-label="Sumar cantidad" disabled={soldOut || !selected?.available} onClick={() => setQuantities((state) => ({ ...state, [product.documentId]: chosenQty + 1 }))}>+</button></div>
                        <button className="add-button" disabled={soldOut || !selected?.available} aria-label={`Agregar ${product.title} al carrito`} onClick={() => addToCart(product)}><PlusIcon /></button>
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="empty-catalog"><span className="empty-icon">⌕</span><h3>{products.length ? "No encontramos productos" : "Estamos preparando el catálogo"}</h3><p>{products.length ? "Probá con otra búsqueda o quitá los filtros." : "Pronto vas a encontrar acá los productos disponibles."}</p>{(search || category !== "Todas" || maxPrice) && <button onClick={() => { setSearch(""); setCategory("Todas"); setMaxPrice(""); }}>Limpiar filtros</button>}</div>
        )}
      </section>

      <footer className="site-footer">
        <div className="footer-inner">
          <div className="footer-brand">
            <StoreMark className="footer-mark" />
            <span className="footer-brand-copy">
              <strong>Nutre Store NQN</strong>
              <small>Suplementación deportiva en Neuquén</small>
            </span>
          </div>
            <small className="footer-copyright">© {new Date().getFullYear()} Nutre Store NQN</small>
          <div className="footer-meta">
            <a className="footer-credit" href="https://diarmodev.com" target="_blank" rel="noreferrer">
              <span>Desarrollado por</span>
              <Image src="/vertical-gradient-fondo-oscuro.svg" alt="DiArMo Dev" width={787} height={500} />
            </a>
          </div>
        </div>
      </footer>

      {detailProduct && <ProductDetails product={detailProduct} onClose={() => setDetailProduct(null)} />}
      {cartOpen && <div className="overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) setCartOpen(false); }}>
        <aside className="cart-drawer" aria-label="Carrito de compras">
          <div className="drawer-head"><div><span className="eyebrow muted">Tu selección</span><h2>Mi carrito <small>({itemCount})</small></h2></div><button className="icon-button" onClick={() => setCartOpen(false)} aria-label="Cerrar carrito">×</button></div>
          {!cartEntries.length ? <div className="cart-empty"><div className="cart-empty-icon"><CartIcon /></div><h3>Tu carrito está vacío</h3><p>Cuando encuentres algo que te guste, lo vas a ver acá.</p><button className="secondary-button" onClick={() => setCartOpen(false)}>Seguir explorando</button></div> : <>
            <div className="cart-lines">{cartEntries.map(({ key, product, variant, quantity }) => <div className="cart-line" key={key}><div className="cart-thumb"><span>NM</span></div><div className="cart-line-copy"><strong>{product.title}</strong><small>{variant.name}</small><span className="line-price">{money.format(variant.price * quantity)}</span><div className="quantity-stepper cart-stepper"><button aria-label="Restar" onClick={() => adjust(key, -1)}>−</button><span>{quantity}</span><button aria-label="Sumar" onClick={() => adjust(key, 1)}>+</button></div></div><button className="remove-line" onClick={() => remove(key)} aria-label={`Quitar ${product.title}`}>Eliminar</button></div>)}</div>
            <div className="drawer-summary"><div><span>Subtotal estimado</span><strong>{money.format(subtotal)}</strong></div><small>Confirmaremos el precio y la disponibilidad al enviar el pedido.</small><button className="checkout-button" onClick={() => setCheckoutOpen(true)}>Continuar con el pedido <span>→</span></button></div>
          </>}
        </aside>
      </div>}
      {checkoutOpen && <CheckoutModal entries={cartEntries} settings={settings} onClose={() => setCheckoutOpen(false)} onSubmit={submitOrder} />}
      {createdOrder && <div className="overlay order-success-overlay"><section className="checkout-modal success-modal" role="dialog" aria-modal="true"><button className="icon-button modal-close" onClick={() => setCreatedOrder(null)} aria-label="Cerrar confirmación">×</button><span className="success-mark">✓</span><span className="eyebrow">Pedido guardado</span><h2>Tu pedido está pendiente</h2><p>Guardamos el pedido <strong>{createdOrder.orderCode}</strong>. Revisaremos disponibilidad y te contactaremos al teléfono que nos dejaste para coordinar el pago y la entrega. Te enviaremos por correo un resumen de este pedido. Cuando confirmemos la venta, recibirás el PDF con el importe final y los datos para transferir.</p><div className="success-summary">{createdOrder.items.map((item, i) => <div key={i}><span>{item.title} · {item.variantName} × {item.quantity}</span><strong>{money.format(item.lineTotal)}</strong></div>)}<div className="detail-total"><span>Total del pedido</span><strong>{money.format(createdOrder.total)}</strong></div></div><p className="privacy-copy">Para coordinar más rápido, podés escribirnos por WhatsApp. Al abrirlo se preparará el resumen: tocá <b>Enviar</b> en esa conversación. También podés esperar a que te contactemos.</p><a className="checkout-button success-whatsapp" href={`/api/orders/${encodeURIComponent(createdOrder.orderCode)}/whatsapp`} target="_blank" rel="noreferrer">Coordinar por WhatsApp <span>↗</span></a><button className="secondary-button copy-button" onClick={async () => { const text = [`Pedido ${createdOrder.orderCode}`, ...createdOrder.items.map((item) => `${item.title} (${item.variantName}) x ${item.quantity}: ${money.format(item.lineTotal)}`), `Total: ${money.format(createdOrder.total)}`].join("\n"); await navigator.clipboard.writeText(text); }}>Copiar resumen</button><button className="text-button" onClick={() => setCreatedOrder(null)}>Volver al catálogo</button></section></div>}
      <Script src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit" strategy="afterInteractive" />
    </main>
  );
}

function CartIcon() { return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M3 4h2l2.2 10.1a2 2 0 0 0 2 1.6h7.9a2 2 0 0 0 1.9-1.4L21 8H6" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"/><circle cx="10" cy="20" r="1.3" fill="currentColor"/><circle cx="18" cy="20" r="1.3" fill="currentColor"/></svg>; }

function StoreMark({ className }: { className: string }) {
  return <svg className={className} viewBox="0 0 48 48" fill="none" aria-hidden="true">
    <rect width="48" height="48" rx="12" fill="#141917" />
    <path d="M5 37 12 28 18 17 21 11 26 9 29 15 34 27 43 37H5Z" fill="#F18A00" />
    <path d="m14.2 24 3.8-7 3-6 5-2 3 6 3.5 8.4-4.5-2.4-3 4-3-6-7.8 5Z" fill="#F2F5F1" />
  </svg>;
}
function SearchIcon() { return <svg width="19" height="19" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8" stroke="currentColor" strokeWidth="1.7"/><path d="m16 16 4.5 4.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"/></svg>; }
function PlusIcon() { return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg>; }

type CheckoutEntry = { product: StoreProduct; variant: ProductVariant; quantity: number };
type CheckoutProps = { entries: CheckoutEntry[]; settings: StoreSettings; onClose: () => void; onSubmit: (data: { customerName: string; customerPhone: string; customerEmail: string; fulfillment: string; deliveryAddress: string; turnstileToken: string; website: string; idempotencyKey: string }) => Promise<void> };

declare global {
  interface Window {
    turnstile?: {
      render: (element: HTMLElement, options: { sitekey: string; theme: string; callback: (token: string) => void; "expired-callback": () => void; "error-callback": () => void }) => string;
      remove: (widgetId: string) => void;
    };
  }
}

function CheckoutModal({ entries, settings, onClose, onSubmit }: CheckoutProps) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [fulfillment, setFulfillment] = useState("pickup");
  const [address, setAddress] = useState("");
  const [trap, setTrap] = useState("");
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [widgetVersion, setWidgetVersion] = useState(0);
  const [idempotencyKey, setIdempotencyKey] = useState("");
  const widgetRef = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "";
  const subtotal = entries.reduce((sum, entry) => sum + entry.variant.price * entry.quantity, 0);
  const total = subtotal + (fulfillment === "delivery" ? settings.deliveryFee : 0);

  useEffect(() => { setIdempotencyKey(crypto.randomUUID()); }, []);

  useEffect(() => {
    if (!siteKey || !widgetRef.current) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const render = () => {
      if (!window.turnstile || !widgetRef.current || widgetId.current) return Boolean(widgetId.current);
      widgetId.current = window.turnstile.render(widgetRef.current, { sitekey: siteKey, theme: "dark", callback: setToken, "expired-callback": () => setToken(""), "error-callback": () => { setToken(""); setError("No se pudo cargar la verificación anti-spam. Recargá e intentá otra vez."); } });
      return true;
    };
    if (!render()) timer = setInterval(() => { if (render() && timer) clearInterval(timer); }, 300);
    return () => { if (timer) clearInterval(timer); if (widgetId.current && window.turnstile) window.turnstile.remove(widgetId.current); widgetId.current = null; };
  }, [siteKey, widgetVersion]);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault(); setError("");
    if (!token) { setError("Completá la verificación anti-spam para continuar."); return; }
    setBusy(true);
    try {
      if (!entries.length) throw new Error("El carrito está vacío. Volvé al catálogo y revisalo.");
      if (!idempotencyKey) throw new Error("Esperá un instante e intentá de nuevo.");
      await onSubmit({ customerName: name, customerPhone: phone, customerEmail: email.trim(), fulfillment, deliveryAddress: address, turnstileToken: token, website: trap, idempotencyKey });
    } catch (e) { setError(e instanceof Error ? e.message : "No pudimos guardar el pedido"); setToken(""); if (widgetId.current && window.turnstile) window.turnstile.remove(widgetId.current); widgetId.current = null; setWidgetVersion((version) => version + 1); }
    finally { setBusy(false); }
  }

  return <div className="overlay checkout-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}><section className="checkout-modal" role="dialog" aria-modal="true" aria-labelledby="checkout-title"><header className="checkout-head"><div><span className="eyebrow">Último paso</span><h2 id="checkout-title">Confirmá tu pedido</h2></div><button className="icon-button" disabled={busy} onClick={onClose} aria-label="Cerrar">×</button></header><form onSubmit={submit}><div className="checkout-form-content"><div className="checkout-items">{entries.map(({ product, variant, quantity }) => <div key={`${product.documentId}:${variant.id}`}><span>{product.title} · {variant.name} × {quantity}</span><strong>{money.format(variant.price * quantity)}</strong></div>)}</div><div className="checkout-totals"><div><span>Subtotal</span><strong>{money.format(subtotal)}</strong></div>{settings.deliveryEnabled && <fieldset className="fulfillment-choice"><legend>¿Cómo querés recibirlo?</legend><label><input type="radio" name="fulfillment" checked={fulfillment === "pickup"} onChange={() => setFulfillment("pickup")}/> Retiro sin cargo</label><label><input type="radio" name="fulfillment" checked={fulfillment === "delivery"} onChange={() => setFulfillment("delivery")}/> Entrega · {money.format(settings.deliveryFee)}</label><small>Entrega disponible en {settings.deliveryArea}. Coordinaremos la dirección.</small></fieldset>}{fulfillment === "delivery" && <label className="form-label">Dirección de entrega<input required minLength={5} maxLength={300} autoComplete="street-address" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Calle, altura y referencias" /></label>}<div className="total-row"><span>Total estimado</span><strong>{money.format(total)}</strong></div><small className="estimate-note">El servidor verificará precio y disponibilidad actuales antes de guardar el pedido.</small></div><div className="checkout-fields"><label className="form-label">Nombre y apellido<input required minLength={2} maxLength={100} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Cómo te llamás" /></label><label className="form-label">Teléfono<input required type="tel" minLength={8} maxLength={20} autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Código de área y número" /></label><label className="form-label">Correo electrónico<input required type="email" maxLength={254} autoComplete="email" autoCapitalize="none" spellCheck={false} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="tu@correo.com" /><small>Recibirás el resumen del pedido, la confirmación con los datos para transferir y el recibo cuando verifiquemos el pago.</small></label><label className="honeypot" aria-hidden="true">No completar<input tabIndex={-1} autoComplete="off" value={trap} onChange={(e) => setTrap(e.target.value)} /></label><div className="turnstile-wrap"><span className="field-label">Verificación anti-spam</span>{siteKey ? <div ref={widgetRef} /> : <p className="config-message">La tienda todavía no tiene configuradas las claves de Turnstile.</p>}</div><p className="privacy-copy">Usaremos estos datos para coordinar este pedido y enviarte su confirmación por correo. No necesitás crear una cuenta.</p>{error && <p className="form-error" role="alert">{error}</p>}<button className="checkout-button form-submit" disabled={busy || !token || !siteKey || !idempotencyKey}>{busy ? "Enviando pedido…" : "Realizar pedido"} <span>→</span></button><p className="transfer-note">El pago se coordina por transferencia y se confirma manualmente. No se realizará ningún cobro en esta página.</p></div></div></form></section></div>;
}
