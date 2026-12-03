import "server-only";

export type ProductVariant = {
  id: number;
  name: string;
  price: number;
  available: boolean;
  scarce: boolean;
};

export type ProductCategory = {
  name: string;
  slug?: string;
};

export type StoreProduct = {
  documentId: string;
  title: string;
  slug: string;
  shortDescription: string;
  description: string;
  imageUrl: string | null;
  category: ProductCategory | null;
  variants: ProductVariant[];
};

type StrapiResponse = {
  data?: Array<Record<string, unknown>>;
};

function relation<T>(value: unknown): T | null {
  if (!value || typeof value !== "object") return null;
  return value as T;
}

export async function getProducts(): Promise<StoreProduct[]> {
  const baseUrl = process.env.STRAPI_URL;
  if (!baseUrl) return [];

  let lowStockThreshold = 2;
  if (process.env.ORDERS_INTERNAL_SECRET) {
    try {
      const settingsResponse = await fetch(new URL("/api/internal/store-settings", baseUrl), {
        headers: { "x-store-service-secret": process.env.ORDERS_INTERNAL_SECRET },
        cache: "no-store",
      });
      if (settingsResponse.ok) {
        const settings = (await settingsResponse.json()) as { lowStockThreshold?: unknown };
        const configured = Number(settings.lowStockThreshold);
        if (Number.isInteger(configured) && configured >= 1) lowStockThreshold = configured;
      }
    } catch {
      // Keep the catalog available with its documented default if settings are unavailable.
    }
  }

  const url = new URL("/api/products", baseUrl);
  url.searchParams.set("status", "published");
  url.searchParams.set("populate[0]", "category");
  url.searchParams.set("populate[1]", "variants");
  url.searchParams.set("populate[2]", "image");
  url.searchParams.set("sort[0]", "sortOrder:asc");
  url.searchParams.set("sort[1]", "title:asc");
  url.searchParams.set("pagination[pageSize]", "100");

  try {
    const response = await fetch(url, {
      headers: process.env.STRAPI_API_TOKEN
        ? { Authorization: `Bearer ${process.env.STRAPI_API_TOKEN}` }
        : undefined,
      cache: "no-store",
    });

    if (!response.ok) return [];

    const payload = (await response.json()) as StrapiResponse;
    return (payload.data ?? []).map((item) => {
      const image = relation<{ url?: unknown }>(item.image);
      const imagePath = typeof image?.url === "string" ? image.url : null;
      const publicBaseUrl = process.env.STRAPI_PUBLIC_URL || baseUrl;
      const imageUrl = imagePath
        ? new URL(imagePath, publicBaseUrl.endsWith("/") ? publicBaseUrl : `${publicBaseUrl}/`).toString()
        : null;
      return {
        documentId: String(item.documentId ?? ""),
        title: String(item.title ?? "Producto"),
        slug: String(item.slug ?? ""),
        shortDescription: String(item.shortDescription ?? ""),
        description: typeof item.description === "string" ? item.description : "",
        imageUrl,
        category: relation<ProductCategory>(item.category),
        variants: Array.isArray(item.variants)
          ? item.variants
              .filter((variant) => variant.active !== false)
              .map((variant) => {
                const internalStock = Number(variant.stock ?? 0);
                return {
                  id: Number(variant.id),
                  name: String(variant.name ?? "Unidad"),
                  price: Number(variant.price ?? 0),
                  available: internalStock > 0,
                  scarce: internalStock > 0 && internalStock <= lowStockThreshold,
                };
              })
          : [],
      };
    });
  } catch {
    return [];
  }
}
