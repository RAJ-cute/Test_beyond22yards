"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import { StickerCard } from "../ui/StickerCard";
import { StickerButton } from "../ui/StickerButton";
import { Pill } from "../ui/V3Primitives";
import { LineIcon } from "../ui/IllustrationSprite";
import { CustomIcon } from "../ui/CustomIcon";
import { MatchEngineSimulator } from "./MatchEngineSimulator";
import { PlayerDossierExplorer } from "./PlayerDossierExplorer";
import { MiniAuctionSimulator } from "./MiniAuctionSimulator";
import { FAQSection } from "./FAQSection";
import { TestimonialsSection } from "./TestimonialsSection";
import { PatchNotesSection } from "./PatchNotesSection";
import { DeveloperModal } from "./DeveloperModal";
import { StickyMobileCTA } from "../layout/StickyMobileCTA";
import { TransitionOverlay } from "./TransitionOverlay";
import { trackEvent, trackVirtualPageView } from "../../lib/analytics";
import { CloudAccountControl } from "../auth/CloudAccountControl";

function buildSunburstPath(cx: number, cy: number, r: number, slices = 20): string {
  const parts: string[] = [];
  const total = slices * 2;
  for (let i = 0; i < total; i += 2) {
    const a1 = (i / total) * Math.PI * 2;
    const a2 = ((i + 1) / total) * Math.PI * 2;
    const x1 = (cx + r * Math.cos(a1)).toFixed(1);
    const y1 = (cy + r * Math.sin(a1)).toFixed(1);
    const x2 = (cx + r * Math.cos(a2)).toFixed(1);
    const y2 = (cy + r * Math.sin(a2)).toFixed(1);
    parts.push(`M${cx} ${cy} L${x1} ${y1} L${x2} ${y2} Z`);
  }
  return parts.join(" ");
}

const HERO_RAYS_D = buildSunburstPath(600, 640, 1600, 24);
const BUNTING_COLORS_1 = ["#1F8A7A", "#FDF6E3", "#0F5550", "#D9482B"];
const BUNTING_COLORS_2 = ["#FDF6E3", "#1F8A7A", "#D9482B", "#0F5550"];
const FENCE_SLATS = Array.from({ length: 125 }, (_, i) => -360 + i * 16);
const GRASS_STRIPES = Array.from({ length: 18 }, (_, i) => -360 + i * 120);

export function GameLandingPage({ onStartCareer }: { onStartCareer?: () => void }) {
  const [showTransition, setShowTransition] = useState(false);

  useEffect(() => {
    trackVirtualPageView("/", "Beyond The 22 Yards — Landing Page");
    trackEvent("landing_page_view");

    const trackedFeatures = new Set<string>();

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            const featureId = entry.target.getAttribute("data-feature-id");
            if (featureId && !trackedFeatures.has(featureId)) {
              trackedFeatures.add(featureId);
              trackEvent("feature_viewed", { feature_name: featureId });
            }
          }
        });
      },
      { threshold: 0.25 }
    );

    const featureElements = document.querySelectorAll("[data-feature-id]");
    featureElements.forEach((el) => observer.observe(el));

    return () => observer.disconnect();
  }, []);

  const handleStartCareerTrigger = (location: string = "hero") => {
    trackEvent("cta_start_career_click", { location });
    setShowTransition(true);
  };

  const handleTransitionComplete = () => {
    if (onStartCareer) {
      onStartCareer();
    }
  };

  return (
    <main className="min-h-screen bg-transparent text-[#2A1B12] font-body selection:bg-[#F5C45A] selection:text-[#2A1B12] relative overflow-x-hidden w-full max-w-full pb-16 md:pb-0">
      <TransitionOverlay isVisible={showTransition} onComplete={handleTransitionComplete} />
      <StickyMobileCTA onStartCareer={() => handleStartCareerTrigger("sticky_mobile")} />

      <div className="relative z-10 w-full">
        {/* Nav bar: Ink background with vermilion bottom border */}
        <header className="bg-[#2A1B12] text-[#FDF6E3] sticky top-0 z-40 px-4 md:px-7 border-b-[6px] border-[#D9482B]">
          <div className="max-w-[1120px] mx-auto flex items-center justify-between h-[72px] gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="bg-[#A02E1B] text-[#FDF6E3] font-display text-sm sm:text-base tracking-[1px] px-3 py-1 rounded-lg border-2 border-[#FDF6E3] shrink-0">
                BEYOND
              </div>
              <span className="font-display text-lg sm:text-[22px] tracking-[1px] text-[#F5C45A] uppercase leading-none truncate">
                THE 22 YARDS
              </span>
            </div>

            <nav className="hidden sm:flex items-center gap-5 font-mono text-[13px] text-[#EAD7AA]">
              <a
                href="#strategic-auction"
                onClick={(e) => {
                  e.preventDefault();
                  document.getElementById("strategic-auction")?.scrollIntoView({ behavior: "smooth" });
                }}
                className="hover:text-[#FDF6E3] transition-colors"
              >
                Auctions
              </a>
              <a
                href="#match-simulator"
                onClick={(e) => {
                  e.preventDefault();
                  document.getElementById("match-simulator")?.scrollIntoView({ behavior: "smooth" });
                }}
                className="hover:text-[#FDF6E3] transition-colors"
              >
                Match Engine
              </a>
              <a
                href="#patch-notes"
                onClick={(e) => {
                  e.preventDefault();
                  trackEvent("nav_patch_notes_click");
                  document.getElementById("patch-notes")?.scrollIntoView({ behavior: "smooth" });
                }}
                className="text-[#F5C45A] hover:text-[#FDF6E3] underline underline-offset-4 transition-colors font-bold"
              >
                v2.0 Patch Notes
              </a>
            </nav>
            <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
              <CloudAccountControl compact />
              <StickerButton
                variant="teal"
                size="sm"
                onClick={() => handleStartCareerTrigger("header_button")}
                className="border-2 border-[#FDF6E3] shadow-[2px_2px_0_#0A3B3A]"
              >
                <LineIcon id="i-target" size={14} />
                <span>Start career</span>
              </StickerButton>
            </div>
          </div>
        </header>

        {/* FULL-BLEED VINTAGE POSTER HERO */}
        <section
          className="relative min-h-[700px] sm:min-h-[760px] md:h-[800px] overflow-hidden border-b-[3px] border-[#2A1B12]"
          style={{ background: "linear-gradient(#F5C45A 0 690px, #6E7E2C 690px)" }}
        >
          {/* Illustrated cricket stadium scene — 1:1 px locked on desktop so Y-coordinates never scale up over copy */}
          <svg
            viewBox="-360 0 1920 800"
            preserveAspectRatio="xMidYMax meet"
            className="absolute left-1/2 -translate-x-1/2 bottom-0 w-[1920px] max-w-none h-[800px] pointer-events-none"
            aria-hidden="true"
          >
            <rect x="-360" y="0" width="1920" height="800" fill="#F5C45A" />
            <path d={HERO_RAYS_D} fill="#FBE7B0" opacity="0.55" />
            <circle cx="600" cy="650" r="160" fill="#EE8B6A" />
            <circle cx="600" cy="650" r="160" fill="none" stroke="#D9482B" strokeWidth="3" strokeDasharray="2 9" />

            {/* Two strings of bunting */}
            <path d="M-360 8 Q600 68 1560 8" fill="none" stroke="#2A1B12" strokeWidth="2" />
            {Array.from({ length: 55 }, (_, i) => {
              const t = (i + 0.5) / 55;
              const x = -360 + t * 1920;
              const y = 8 + 4 * t * (1 - t) * (68 - 8) * 0.48;
              return (
                <polygon
                  key={`b1-${i}`}
                  points={`${(x - 11).toFixed(1)},${y.toFixed(1)} ${(x + 11).toFixed(1)},${y.toFixed(1)} ${x.toFixed(1)},${(y + 26).toFixed(1)}`}
                  fill={BUNTING_COLORS_1[i % BUNTING_COLORS_1.length]}
                  stroke="#2A1B12"
                  strokeWidth="1.5"
                  strokeLinejoin="round"
                />
              );
            })}
            <path d="M-360 34 Q600 86 1560 34" fill="none" stroke="#2A1B12" strokeWidth="2" />
            {Array.from({ length: 55 }, (_, i) => {
              const t = (i + 0.5) / 55;
              const x = -360 + t * 1920;
              const y = 34 + 4 * t * (1 - t) * (86 - 34) * 0.48;
              return (
                <polygon
                  key={`b2-${i}`}
                  points={`${(x - 11).toFixed(1)},${y.toFixed(1)} ${(x + 11).toFixed(1)},${y.toFixed(1)} ${x.toFixed(1)},${(y + 26).toFixed(1)}`}
                  fill={BUNTING_COLORS_2[i % BUNTING_COLORS_2.length]}
                  stroke="#2A1B12"
                  strokeWidth="1.5"
                  strokeLinejoin="round"
                />
              );
            })}

            {/* Rolling teal hills (extended full-width -360..1560) */}
            <path
              d="M-360 800 L-360 552 C-180 552 -120 567 0 567.1 C85.7 567.1 85.7 540.1 171.4 540.1 C257.1 540.1 257.1 555.4 342.9 555.4 C428.6 555.4 428.6 534.9 514.3 534.9 C600 534.9 600 532.9 685.7 532.9 C771.4 532.9 771.4 582.2 857.1 582.2 C942.9 582.2 942.9 586.8 1028.6 586.8 C1114.3 586.8 1114.3 514.3 1200 514.3 C1360 514.3 1420 556 1560 556 L1560 800 Z"
              fill="#5DB5A4"
            />
            <path
              d="M-360 800 L-360 605 C-200 605 -120 623 0 623.3 C100 623.3 100 582.1 200 582.1 C300 582.1 300 628.9 400 628.9 C500 628.9 500 596.5 600 596.5 C700 596.5 700 631.2 800 631.2 C900 631.2 900 622.1 1000 622.1 C1100 622.1 1100 580 1200 580 C1340 580 1430 612 1560 612 L1560 800 Z"
              fill="#1F8A7A"
            />

            {/* Pine trees */}
            <rect x="57" y="640" width="6" height="12" fill="#5C4636" />
            <polygon points="60,598 42,628 78,628" fill="#0F5550" />
            <polygon points="60,613 37.5,646 82.5,646" fill="#0F5550" />
            <rect x="117.8" y="650" width="4.4" height="8.8" fill="#5C4636" />
            <polygon points="120,619.2 106.8,641.2 133.2,641.2" fill="#0F5550" />
            <polygon points="120,630.2 103.5,654.4 136.5,654.4" fill="#0F5550" />
            <rect x="1147" y="640" width="6" height="12" fill="#5C4636" />
            <polygon points="1150,598 1132,628 1168,628" fill="#0F5550" />
            <polygon points="1150,613 1127.5,646 1172.5,646" fill="#0F5550" />
            <rect x="1087.8" y="652" width="4.4" height="8.8" fill="#5C4636" />
            <polygon points="1090,621.2 1076.8,643.2 1103.2,643.2" fill="#0F5550" />
            <polygon points="1090,632.2 1073.5,656.4 1106.5,656.4" fill="#0F5550" />

            {/* Outfield & stripes */}
            <rect x="-360" y="690" width="1920" height="110" fill="#6E7E2C" />
            <g opacity="0.35">
              {GRASS_STRIPES.map((x) => (
                <rect key={x} x={x} y="690" width="60" height="110" fill="#A7B45A" />
              ))}
            </g>

            {/* Pitch & stumps */}
            <polygon points="520,692 680,692 740,800 460,800" fill="#EAD7AA" />
            <g transform="translate(572,672)">
              <use href="#stumps" width="36" height="48" />
            </g>

            {/* Picket fence */}
            <rect x="-360" y="679.3" width="1920" height="5" fill="#FDF6E3" />
            <rect x="-360" y="689.7" width="1920" height="5" fill="#FDF6E3" />
            {FENCE_SLATS.map((x) => (
              <path
                key={x}
                d={`M${x} 698 L${x} 676 L${x + 5} 672 L${x + 10} 676 L${x + 10} 698 Z`}
                fill="#FDF6E3"
                stroke="#2A1B12"
                strokeWidth="1.2"
                strokeLinejoin="round"
              />
            ))}

            {/* Stadium bowl, floodlights, batter and bowler */}
            <use href="#pavilion" x="345" y="512" width="510" height="190" />
            <use href="#floodlight" x="282" y="508" width="54" height="186" />
            <use href="#floodlight" x="864" y="508" width="54" height="186" />
            <use href="#batter-ck" x="70" y="448" width="260" height="320" className="hidden md:block" />
            <use href="#bowler-dd" x="880" y="438" width="240" height="330" className="hidden md:block" />
          </svg>

          {/* Centered hero copy */}
          <div className="relative z-10 max-w-[1120px] mx-auto px-4 sm:px-7 pt-10 sm:pt-14 md:pt-[62px] pb-12 text-center">
            <motion.div
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35 }}
              className="flex justify-center mb-5"
            >
              <a
                href="#patch-notes"
                onClick={(e) => {
                  e.preventDefault();
                  trackEvent("hero_patch_notes_badge_click");
                  document.getElementById("patch-notes")?.scrollIntoView({ behavior: "smooth" });
                }}
                className="inline-flex items-center gap-2.5 bg-[#FDF6E3] border-[2.5px] border-[#2A1B12] rounded-full py-1.5 pl-1.5 pr-4 shadow-[3px_3px_0_#2A1B12] hover:translate-x-[2px] hover:translate-y-[2px] hover:shadow-[1px_1px_0_#2A1B12] transition-all font-mono font-bold text-xs sm:text-[13px] text-[#2A1B12] max-w-full"
              >
                <span className="bg-[#A02E1B] text-[#FDF6E3] rounded-full px-3 py-1 text-[11px] font-bold shrink-0">
                  v2.0 update
                </span>
                <span className="truncate">See what&apos;s new in Beyond The 22 Yards v2.0</span>
                <LineIcon id="i-next" size={14} />
              </a>
            </motion.div>

            <motion.h1
              initial={{ opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.4, delay: 0.08 }}
              className="font-display text-[42px] sm:text-6xl md:text-[74px] leading-[1.02] tracking-[0.5px] max-w-[880px] mx-auto mb-5 text-[#2A1B12]"
              style={{ textWrap: "balance" }}
            >
              Build a championship roster. Simulate every delivery.
            </motion.h1>

            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4, delay: 0.14 }}
              className="max-w-[640px] mx-auto mb-7"
            >
              <p className="inline-block font-body text-[15px] sm:text-[17px] leading-[1.6] text-[#2A1B12] font-medium bg-[#FDF6E3] border-[2.5px] border-[#2A1B12] rounded-2xl px-4 sm:px-6 py-3 shadow-[4px_4px_0_#2A1B12]">
                No dice rolls. A cricket management sim built for statheads, with ball-by-ball physics, rating formulas you can read, and a brutal ₹120 Cr mega auction. Ready to take the reins?
              </p>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4, delay: 0.2 }}
              className="flex flex-col sm:flex-row items-center justify-center gap-4"
            >
              <StickerButton
                variant="teal"
                size="lg"
                onClick={() => handleStartCareerTrigger("hero_button")}
                className="w-full sm:w-auto px-6 py-3.5 text-[17px]"
              >
                <LineIcon id="i-target" size={18} />
                <span>Start head coach career</span>
              </StickerButton>

              <a
                href="#match-simulator"
                onClick={() => trackEvent("test_physics_engine_click")}
                className="w-full sm:w-auto"
              >
                <StickerButton
                  variant="secondary"
                  size="lg"
                  className="w-full sm:w-auto px-6 py-3.5 text-[17px]"
                >
                  <LineIcon id="i-bolt" size={18} />
                  <span>Test physics engine</span>
                </StickerButton>
              </a>
            </motion.div>
          </div>
        </section>

        {/* MAIN CONTENT */}
        <div className="max-w-[1120px] mx-auto px-4 sm:px-7">
          {/* LIVE PHYSICS DEMO */}
          <section id="match-simulator" data-feature-id="match_physics_simulator" className="pt-8 pb-16">
            <MatchEngineSimulator />
          </section>

          {/* PLAYER STAT DOSSIERS */}
          <section data-feature-id="player_stat_dossiers" className="py-16 md:py-24 border-t-[2.5px] border-dashed border-[#8A745F]">
            <div className="space-y-8">
              <div className="max-w-2xl space-y-2.5">
                <Pill variant="ochre">Transparent stat engine</Pill>
                <h2 className="font-display text-3xl sm:text-5xl text-[#2A1B12]" style={{ textWrap: "balance" }}>
                  Deep player profile dossiers
                </h2>
                <p className="text-sm sm:text-base font-body text-[#5C4636] max-w-[65ch]">
                  No dice rolls — inspect raw stats, derived sub-ratings, rating formulas, and interactive season performance worm charts.
                </p>
              </div>

              <PlayerDossierExplorer />
            </div>
          </section>

          {/* STRATEGIC MEGA AUCTION FLOOR */}
          <section id="strategic-auction" data-feature-id="strategic_mega_auction" className="py-16 md:py-24 border-t-[2.5px] border-dashed border-[#8A745F]">
            <div className="space-y-8">
              <div className="max-w-2xl space-y-2.5">
                <Pill variant="ochre">Roster building</Pill>
                <h2 className="font-display text-3xl sm:text-5xl text-[#2A1B12]" style={{ textWrap: "balance" }}>
                  Strategic mega auction floor
                </h2>
                <p className="text-sm sm:text-base font-body text-[#5C4636] max-w-[65ch]">
                  Outbid rival AI coaches, manage your ₹120 Cr purse, enforce capped and uncapped retention slabs, and respect the 8-overseas limit.
                </p>
              </div>

              <MiniAuctionSimulator />
            </div>
          </section>

          {/* TESTIMONIALS */}
          <TestimonialsSection />

          {/* FAQ */}
          <FAQSection />

          {/* PATCH NOTES */}
          <div data-feature-id="patch_notes_section">
            <PatchNotesSection />
          </div>

          {/* CONTRACT OFFER CARD */}
          <section id="contract-offer" data-feature-id="contract_offer_section" className="py-16 md:py-24 border-t-[2.5px] border-dashed border-[#8A745F]">
            <StickerCard variant="moment" shadow="lg" className="p-6 sm:p-10 md:p-12 bg-[#F5C45A] text-[#2A1B12] text-center space-y-6">
              <div className="max-w-3xl mx-auto space-y-4">
                <Pill variant="teal" className="px-4 py-1 text-xs">
                  Official franchise contract offer &bull; Season 2027
                </Pill>
                <h2 className="font-display text-3xl sm:text-5xl md:text-[54px] text-[#2A1B12] leading-[1.06]" style={{ textWrap: "balance" }}>
                  Ready to take the reins as head coach &amp; GM?
                </h2>
                <p className="text-sm sm:text-base font-body leading-relaxed text-[#2A1B12] max-w-2xl mx-auto">
                  Full authority over the ₹120 Cr mega auction purse, playing XI tactics, player dossiers, and real-time physics match simulation.
                </p>
              </div>

              <div className="pt-2">
                <StickerButton
                  variant="teal"
                  size="lg"
                  onClick={() => handleStartCareerTrigger("contract_offer_card")}
                  className="py-4 px-7 text-base sm:text-lg"
                >
                  <span>Start career &amp; enter mega auction</span>
                  <LineIcon id="i-next" size={18} />
                </StickerButton>
              </div>
            </StickerCard>
          </section>

          {/* FOOTER */}
          <footer className="border-t-[2.5px] border-dashed border-[#8A745F] pt-8 pb-10 font-mono text-xs text-[#5C4636] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-2.5">
                <span className="w-2.5 h-2.5 rounded-full bg-[#1F8A7A] border border-[#2A1B12]" />
                <span className="font-bold text-[#2A1B12]">Beyond The 22 Yards &middot; Physics match simulation engine active</span>
              </div>

              <div className="flex items-center gap-3 font-bold flex-wrap">
                <DeveloperModal />
                <a
                  href="https://discord.gg/egkUSVMTHQ"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-mono text-xs font-bold text-[#2A1B12] bg-[#FDF6E3] px-3 py-1.5 rounded-xl border-2 border-[#2A1B12] shadow-[3px_3px_0_#2A1B12] hover:bg-[#1D3F73] hover:text-[#FDF6E3] flex items-center gap-1.5 transition-all cursor-pointer"
                >
                  <CustomIcon name="Discord" size={16} variant="moment" />
                  <span>Discord</span>
                </a>
                <span aria-hidden="true">&bull;</span>
                <Link href="/privacy" className="hover:underline text-[#2A1B12]">
                  Privacy policy
                </Link>
                <span aria-hidden="true">&bull;</span>
                <button
                  onClick={() => handleStartCareerTrigger("footer_link")}
                  className="hover:underline text-[#A02E1B] font-bold cursor-pointer"
                >
                  Start career
                </button>
              </div>
            </div>
          </footer>
        </div>
      </div>
    </main>
  );
}
