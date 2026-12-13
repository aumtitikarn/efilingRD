import "./globals.css";
import type { ReactNode } from "react";
import { IBM_Plex_Sans_Thai } from "next/font/google";

const font = IBM_Plex_Sans_Thai({
  subsets: ["thai", "latin"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
});

export const metadata = { title: "e-Filing Downloader" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="th">
      <body className={font.className}>{children}</body>
    </html>
  );
}
