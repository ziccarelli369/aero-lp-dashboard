import type { Metadata } from "next";
import { theme } from "../lib/theme";
import "./globals.css";

export const metadata: Metadata = {
  title: "Aero ranges",
  description: "Read-only Aero Slipstream range visualizer and LP simulator for Base and Robinhood Chain.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      style={Object.fromEntries(Object.entries(theme).map(([name, value]) => [`--${name}`, value])) as React.CSSProperties}
    >
      <body>{children}</body>
    </html>
  );
}
