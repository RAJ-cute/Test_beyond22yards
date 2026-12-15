"use client";

import { Suspense } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { useCareerStore } from "../../stores/useCareerStore";
import { useUIStore } from "../../stores/useUIStore";
import { useActiveAuction } from "../../lib/hooks";
import { Header } from "./Header";
import { MobileNav } from "./MobileNav";
import { Footer } from "./Footer";
import { CloudAccountControl } from "../auth/CloudAccountControl";
import { StickerButton } from "../ui/StickerButton";
import { LineIcon } from "../ui/IllustrationSprite";

function AppShellInner({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { careerId, franchiseId, resetCareer } = useCareerStore();
  const isPick11Open = useUIStore((state) => state.isPick11Open);
  const isLiveSimulationActive = useUIStore((state) => state.isLiveSimulationActive);

  const { data: auctionData } = useActiveAuction(careerId);
  const activeAuction = auctionData?.auction;
  const auctionDone = activeAuction?.status === "completed";

  const isDashboardActive = !!careerId && !!franchiseId && auctionDone;
  const isLiveMatch = pathname.startsWith("/match") && (searchParams?.get("live") === "true" || isLiveSimulationActive);
  const isLandingRoute = pathname === "/landing" || (pathname === "/" && (!careerId || searchParams?.get("landing") === "true"));

  const hideHeader = isLiveMatch;
  const hideFooter = isPick11Open || isLiveMatch || isLandingRoute;

  if (!isDashboardActive) {
    return (
      <div className="min-h-[100dvh] flex flex-col bg-transparent relative z-10 overflow-x-hidden">
        {!isLandingRoute && !hideHeader && (
          <div className="bg-[#2A1B12] text-[#FDF6E3] px-4 py-2.5 border-b-[4px] border-[#D9482B] font-mono">
            <div className="max-w-[1180px] mx-auto flex items-center justify-between gap-3">
              <span className="font-display text-sm sm:text-base tracking-[1px] text-[#F5C45A] uppercase truncate">
                BEYOND THE 22 YARDS
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <CloudAccountControl compact />
                {careerId && (
                  <StickerButton
                    variant="hammer"
                    size="sm"
                    onClick={() => resetCareer()}
                    className="border-2 border-[#FDF6E3]"
                  >
                    <LineIcon id="i-bolt" size={13} />
                    <span>Start new career</span>
                  </StickerButton>
                )}
              </div>
            </div>
          </div>
        )}
        <main
          className={
            isLandingRoute
              ? "flex-1 w-full"
              : "flex-1 px-4 py-6 md:px-7 max-w-[1180px] w-full mx-auto pb-12"
          }
        >
          {children}
        </main>
        {!hideFooter && <Footer />}
      </div>
    );
  }

  return (
    <div className="flex flex-col min-h-[100dvh] bg-transparent relative z-10 overflow-x-hidden">
      {!hideHeader && <Header />}
      <main
        className={`flex-1 px-3 sm:px-4 py-5 md:px-7 max-w-[1180px] w-full mx-auto ${
          hideFooter ? "pb-6" : "pb-24 sm:pb-20"
        }`}
      >
        {children}
      </main>
      {!hideFooter && <Footer />}
      {!hideFooter && <MobileNav />}
    </div>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <Suspense
      fallback={
        <div className="min-h-[100dvh] flex flex-col bg-transparent relative z-10">
          <main className="flex-1 px-4 py-6 md:px-7 max-w-[1180px] w-full mx-auto pb-24">
            {children}
          </main>
        </div>
      }
    >
      <AppShellInner>{children}</AppShellInner>
    </Suspense>
  );
}
