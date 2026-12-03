import "./globals.css";
import { cn } from "@/src/lib/utils";
import type { ReactNode } from "react";
import { getMessages } from "next-intl/server";
import { NextIntlClientProvider } from "next-intl";
import QueryProvider from "../providers/QueryProvider";
import AppToastProvider from "../providers/AppToastProvider";
import {
  Geist,
  Geist_Mono,
  Public_Sans,
  Instrument_Sans,
} from "next/font/google";
import { Metadata } from "next";

export const instant = false;

const instrumentSansHeading = Instrument_Sans({
  subsets: ["latin"],
  variable: "--font-instrument",
});

const publicSans = Public_Sans({
  subsets: ["latin"],
  variable: "--font-public",
});

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  icons: {
    icon: "/icons/message.svg",
  },
};

const RootLayout = async ({ children }: { children: ReactNode }) => {
  const messages = await getMessages();

  return (
    <html
      lang="en"
      className={cn(
        "antialiased font-sans",
        geistSans.variable,
        geistMono.variable,
        publicSans.variable,
        instrumentSansHeading.variable,
      )}
    >
      <body>
        <NextIntlClientProvider messages={messages}>
          <AppToastProvider>
            <QueryProvider>{children}</QueryProvider>
          </AppToastProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
};

export default RootLayout;
