import type { Metadata, Viewport } from "next";
import { Anton, DM_Mono, Space_Grotesk } from "next/font/google";
import "./globals.css";
import { ToastProvider } from "@/components/ToastProvider";
import { WalletProvider } from "@/components/WalletProvider";
import { Navbar } from "@/components/Navbar";

const anton = Anton({
  subsets: ["latin"],
  weight: ["400"],
  variable: "--font-display",
  display: "swap",
});

const dmMono = DM_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-mono",
  display: "swap",
});

const spaceGrotesk = Space_Grotesk({
  subsets: ["latin"],
  weight: ["400", "500", "700"],
  variable: "--font-sans",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Freelance Money Backer | Avalanche Fuji Milestone Escrow",
  description:
    "Freelance Money Backer holds the client's money in a smart contract on Avalanche Fuji and releases it milestone by milestone, with tamper-proof records and 2-of-3 human arbitration.",
};

export const viewport: Viewport = {
  colorScheme: "dark",
  themeColor: "#131313",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      className={`${anton.variable} ${dmMono.variable} ${spaceGrotesk.variable}`}
    >
      <head>
        <meta name="color-scheme" content="dark" />
      </head>
      <body
        suppressHydrationWarning
        className="neo-shell min-h-screen font-sans antialiased"
      >
        <ToastProvider>
          <WalletProvider>
            <div className="min-h-screen lg:grid lg:grid-cols-[290px_1fr]">
              <Navbar />
              <div className="neo-content-canvas flex min-h-screen flex-col">
                <main
                  id="main-content"
                  tabIndex={-1}
                  className="mx-auto w-full max-w-5xl flex-1 px-5 py-7 md:px-10 md:py-9"
                >
                  {children}
                </main>
                <footer className="border-t border-[var(--border-ink)] px-5 py-4 font-mono text-[11px] uppercase tracking-[0.1em] text-[var(--muted-on-dark)] md:px-10">
                  <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2">
                    <span>FREELANCE MONEY BACKER // AVALANCHE FUJI TESTNET (43113)</span>
                    <span>NON-CUSTODIAL SMART CONTRACT · HUMANS DECIDE DISPUTES</span>
                  </div>
                </footer>
              </div>
            </div>
          </WalletProvider>
        </ToastProvider>
      </body>
    </html>
  );
}
