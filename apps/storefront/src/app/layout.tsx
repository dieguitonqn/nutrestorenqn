import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Nutre Store NQN | Nutremax en Neuquén",
  description:
    "Productos Nutremax en Neuquén capital. Consultá el catálogo y coordiná tu pedido por WhatsApp.",
  icons: {
    icon: "/nutre-store-nqn-favicon.svg?v=2",
    shortcut: "/nutre-store-nqn-favicon.svg?v=2",
  },
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="es-AR">
      <body>{children}</body>
    </html>
  );
}
