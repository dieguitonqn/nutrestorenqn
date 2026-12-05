import type { Metadata, Viewport } from "next";
import PwaManager from "@/components/pwa-manager";
import "./globals.css";

export const metadata: Metadata = {
  title: "Nutre Store NQN | Nutremax en Neuquén",
  description:
    "Productos Nutremax en Neuquén capital. Consultá el catálogo y coordiná tu pedido por WhatsApp.",
  applicationName: "Nutre Store NQN",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "Nutre Store", statusBarStyle: "default" },
  icons: {
    icon: "/nutre-store-nqn-favicon.svg?v=5",
    shortcut: "/nutre-store-nqn-favicon.svg?v=5",
    apple: "/icons/apple-touch-icon.png",
  },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#0d100f" };

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="es-AR">
      <body>{children}<PwaManager /></body>
    </html>
  );
}
