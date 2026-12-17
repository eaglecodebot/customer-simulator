import type {Metadata} from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Customer Simulator",
  description: "Run and review authorized customer support simulations.",
};

export default function RootLayout({children}: {children: React.ReactNode}) {
  return <html lang="en"><body>{children}</body></html>;
}
