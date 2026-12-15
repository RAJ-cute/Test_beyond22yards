"use client";

import { useState, useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AnimatePresence } from "framer-motion";
import { useCareerStore } from "../../stores/useCareerStore";
import { useCareer, useFranchise, useStandings, useFixtures, useSquadOvrs } from "../../lib/hooks";
import { calculatePlayoffProbability, type Fixture } from "../../lib/playoffProbability";
import { getPillTextColor } from "../../lib/utils";

import { ConfirmNewCareerModal } from "../modals/ConfirmNewCareerModal";
import { StickerButton } from "../ui/StickerButton";
import { LineIcon } from "../ui/IllustrationSprite";
import { CloudAccountControl } from "../auth/CloudAccountControl";

export function Header() {
  const router = useRouter();
  const { franchiseId, resetCareer } = useCareerStore();
  const { data: careerData } = useCareer();
  const { data: franchiseData } = useFranchise(franchiseId);

  const seasonNum = careerData?.career.currentSeason ?? 0;
  const { data: standingsData } = useStandings(seasonNum);
  const { data: fixturesData } = useFixtures(seasonNum);
  const { data: squadOvrData } = useSquadOvrs(seasonNum);

  const [showResetConfirmModal, setShowResetConfirmModal] = useState(false);

  const franchise = franchiseData?.franchise;
  const standings = standingsData?.standings ?? [];

  const remainingFixtures: Fixture[] = useMemo(() => {
    if (!fixturesData?.schedule?.fixtures) return [];
    return fixturesData.schedule.fixtures
      .filter((f) => f.status === "scheduled")
      .map((f) => ({ team1Id: f.homeFranchiseId, team2Id: f.awayFranchiseId }));
  }, [fixturesData]);

  const userStandingIndex = useMemo(() => {
    if (!standings.length || !franchiseId) return null;
    const sorted = [...standings].sort((a, b) => (b.points !== a.points ? b.points - a.points : b.netRunRate - a.netRunRate));
    const idx = sorted.findIndex((s) => s.franchiseId === franchiseId);
    return idx >= 0 ? idx + 1 : null;
  }, [standings, franchiseId]);

  const playoffConfidence = useMemo(() => {
    if (!standings || standings.length === 0 || !franchiseId) {
      return {
        percentage: 50,
        statusLabel: "In the Hunt",
        statusColor: "#F5C45A",
      };
    }
    try {
      return calculatePlayoffProbability(standings, franchiseId, remainingFixtures, {
        squadOvrs: squadOvrData?.squadOvrs,
      });
    } catch {
      return {
        percentage: 50,
        statusLabel: "In the Hunt",
        statusColor: "#F5C45A",
      };
    }
  }, [standings, franchiseId, remainingFixtures, squadOvrData]);

  const handleConfirmReset = () => {
    resetCareer();
    setShowResetConfirmModal(false);
    router.push("/");
  };

  const crestBg = franchise?.primaryColor || "#0F5550";
  const crestText = getPillTextColor(crestBg);
  const playoffBg = playoffConfidence.statusColor || "#F5C45A";
  const playoffText = getPillTextColor(playoffBg);

  return (
    <>
      <header className="bg-[#2A1B12] text-[#FDF6E3] sticky top-0 z-40 px-3 md:px-6 py-2.5 border-b-[5px] border-[#D9482B] font-mono">
        <div className="flex flex-wrap items-center justify-between gap-3 max-w-[1400px] mx-auto min-w-0">
          {/* Left Group: Brand & Franchise Sub-Line */}
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex flex-col min-w-0">
              <Link href="/" className="flex items-center gap-2.5 group">
                <div className="bg-[#A02E1B] text-[#FDF6E3] font-display text-sm sm:text-base tracking-[1px] px-2.5 py-0.5 rounded-lg border-2 border-[#FDF6E3] flex-shrink-0">
                  BEYOND
                </div>
                <span className="font-display text-lg sm:text-[22px] tracking-[1px] text-[#F5C45A] uppercase leading-none truncate">
                  THE 22 YARDS
                </span>
              </Link>

              {franchise ? (
                <div className="flex items-center gap-1.5 mt-1.5 text-xs font-mono leading-none max-w-full">
                  <div className="bg-[#FDF6E3] text-[#2A1B12] px-2.5 py-1 rounded-xl border-2 border-[#2A1B12] shadow-[2px_2px_0_#D9482B] flex items-center gap-1.5 sm:gap-2 flex-wrap sm:flex-nowrap max-w-full">
                    <div className="flex items-center gap-1.5 font-bold flex-shrink-0">
                      <span
                        className="w-5 h-5 rounded-full flex items-center justify-center font-display text-[10px] border-[1.5px] border-[#2A1B12] flex-shrink-0"
                        style={{ backgroundColor: crestBg, color: crestText }}
                      >
                        {franchise.shortName?.slice(0, 2) || "XI"}
                      </span>
                      <span className="font-bold text-[#2A1B12] text-xs sm:text-sm tracking-wide">
                        {franchise.shortName}
                      </span>
                    </div>

                    <span className="text-[#8A745F] text-xs font-bold hidden sm:inline">&bull;</span>

                    <div className="bg-[#2A1B12] text-[#FDF6E3] px-2 py-0.5 rounded-md font-bold text-[10px] sm:text-xs flex items-center gap-1 flex-shrink-0">
                      <span className="text-[#EAD7AA] text-[9px] sm:text-[10px]">Rank</span>
                      <span>{userStandingIndex ? `#${userStandingIndex}` : "—"}</span>
                    </div>

                    <span className="text-[#8A745F] text-xs font-bold hidden sm:inline">&bull;</span>

                    <div
                      className="px-2 py-0.5 rounded-md font-bold text-[10px] sm:text-xs flex items-center gap-1 border border-[#2A1B12] flex-shrink-0"
                      style={{ backgroundColor: playoffBg, color: playoffText }}
                    >
                      <span className="opacity-85 text-[9px] sm:text-[10px]">Playoff</span>
                      <span>{playoffConfidence.percentage}%</span>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="text-[11px] font-mono text-[#EAD7AA] mt-1">
                  Auctions &bull; Tactics &bull; Title race
                </div>
              )}
            </div>
          </div>

          {/* Right Group: Cloud Saves & Start New Career */}
          <div className="flex items-center gap-2 sm:gap-3 flex-shrink-0">
            <CloudAccountControl compact />
            <StickerButton
              variant="hammer"
              size="sm"
              onClick={() => setShowResetConfirmModal(true)}
              className="border-2 border-[#FDF6E3] shadow-[2px_2px_0_#0A3B3A]"
            >
              <LineIcon id="i-bolt" size={14} />
              <span className="hidden sm:inline">Start new career</span>
              <span className="sm:hidden">New career</span>
            </StickerButton>
          </div>
        </div>
      </header>

      <AnimatePresence>
        {showResetConfirmModal && (
          <ConfirmNewCareerModal
            onConfirm={handleConfirmReset}
            onCancel={() => setShowResetConfirmModal(false)}
          />
        )}
      </AnimatePresence>
    </>
  );
}
