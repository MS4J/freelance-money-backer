import type { Metadata } from "next";
import "./globals.css";
import { ToastProvider } from "@/components/ToastProvider";
import { WalletProvider } from "@/components/WalletProvider";
import { Navbar } from "@/components/Navbar";

export const metadata: Metadata = {
  title: "MilestoneEscrow | Avalanche Fuji Freelance Escrow",
  description:
    "Milestone-based freelance escrow on Avalanche Fuji with Merkle tamper detection and 2-of-3 human arbitration.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-slate-50 text-slate-900 antialiased">
        <ToastProvider>
          <WalletProvider>
            <div className="flex min-h-screen flex-col">
              <Navbar />
              <main id="main-content" tabIndex={-1} className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">
                {children}
              </main>
              <footer className="border-t border-slate-200 bg-white px-4 py-4 text-center text-xs text-slate-600">
                Avalanche Fuji Testnet (chainId 43113) only · Native AVAX amounts (USD labels are approximate testnet stand-ins) · AI agent is strictly advisory.
              </footer>
            </div>
          </WalletProvider>
        </ToastProvider>
      </body>
    </html>
  );
}
