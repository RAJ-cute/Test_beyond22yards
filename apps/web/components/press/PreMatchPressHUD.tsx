"use client";

import React from "react";
import type { PreMatchOpponentIntel } from "@ifm/types";
import { CustomIcon } from "../ui/CustomIcon";
import { LineIcon } from "../ui/IllustrationSprite";

interface PreMatchPressHUDProps {
  intel: PreMatchOpponentIntel;
  psychologicalAdvantage: number; // 0 to 100
  roomTension: number; // 0 to 100
}

export const PreMatchPressHUD: React.FC<PreMatchPressHUDProps> = ({
  intel,
  psychologicalAdvantage,
  roomTension,
}) => {
  // Advantage Level
  const getAdvantageBadge = (val: number) => {
    if (val >= 75) return { label: "Dominant Mind Games", color: "bg-[#0F5550] text-[#FDF6E3] border-[#2A1B12]" };
    if (val >= 55) return { label: "Psychological Edge", color: "bg-[#A8DCD2] text-[#2A1B12] border-[#2A1B12]" };
    if (val >= 45) return { label: "Neutral Standoff", color: "bg-[#EBD9AE] text-[#2A1B12] border-[#2A1B12]" };
    if (val >= 30) return { label: "Under Pressure", color: "bg-[#F5C45A] text-[#2A1B12] border-[#2A1B12]" };
    return { label: "Psychological Crisis", color: "bg-[#A02E1B] text-[#FDF6E3] border-[#2A1B12]" };
  };

  const getTensionBadge = (t: number) => {
    if (t >= 75) return { label: "BOILING", color: "bg-[#A02E1B] text-[#FDF6E3] border-[#2A1B12]" };
    if (t >= 50) return { label: "HEATED", color: "bg-[#F5C45A] text-[#2A1B12] border-[#2A1B12]" };
    if (t >= 25) return { label: "ENGAGED", color: "bg-[#1D3F73] text-[#FDF6E3] border-[#2A1B12]" };
    return { label: "CALM", color: "bg-[#0F5550] text-[#FDF6E3] border-[#2A1B12]" };
  };

  const advBadge = getAdvantageBadge(psychologicalAdvantage);
  const tenBadge = getTensionBadge(roomTension);

  return (
    <div className="bg-[#2A1B12] text-[#FDF6E3] border-[2.5px] border-[#2A1B12] rounded-2xl p-4 shadow-[4px_4px_0_#E39A1E] font-mono">
      {/* Top Bar: Rivalry Banner */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F5C45A]/25 pb-3 mb-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-[#F5C45A] text-[#2A1B12] border-2 border-[#2A1B12] flex items-center justify-center shrink-0">
            <CustomIcon name="Rivalry" size={20} variant="moment" />
          </div>
          <div className="min-w-0">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#F5C45A] truncate">
              {intel.rivalryTitle}
            </div>
            <div className="text-sm sm:text-base font-display tracking-wide text-[#FDF6E3] flex items-center gap-2 flex-wrap">
              <span>vs {intel.opponentName}</span>
              <span className="text-xs font-mono text-[#F5C45A] bg-[#FDF6E3]/10 px-2 py-0.5 rounded border border-[#F5C45A]/30">
                Par: {intel.venueParScore}
              </span>
            </div>
          </div>
        </div>

        {/* Opponent Key Threat */}
        <div className="flex items-center gap-2 text-xs bg-[#FDF6E3]/10 border border-[#F5C45A]/30 px-3 py-1.5 rounded-lg flex-wrap">
          <span className="text-[#EE8B6A] font-bold">Opponent Star:</span>
          <span className="text-[#FDF6E3] font-bold">{intel.keyBowler?.name || intel.inFormBatter?.name}</span>
          <span className="text-[#F5C45A] font-mono">({intel.inFormBatter?.threatLevel || "Lethal"})</span>
        </div>
      </div>

      {/* Gauges Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Psychological Advantage Meter */}
        <div>
          <div className="flex justify-between items-center text-xs mb-1.5 gap-2">
            <span className="font-bold text-[#FDF6E3] flex items-center gap-1.5">
              <LineIcon id="i-target" size={14} className="text-[#F5C45A]" />
              <span>Psychological Advantage</span>
            </span>
            <span className={`px-2 py-0.5 text-[10px] font-black rounded-full border uppercase tabular-nums ${advBadge.color}`}>
              {advBadge.label} ({psychologicalAdvantage}%)
            </span>
          </div>
          <div className="w-full bg-[#FDF6E3]/15 rounded-full h-2.5 overflow-hidden border border-[#F5C45A]/30">
            <div
              className="h-full transition-all duration-500"
              style={{
                width: `${psychologicalAdvantage}%`,
                backgroundColor: psychologicalAdvantage >= 60 ? "#5DB5A4" : psychologicalAdvantage <= 35 ? "#D9482B" : "#F5C45A",
              }}
            />
          </div>
        </div>

        {/* Room Heat Meter */}
        <div>
          <div className="flex justify-between items-center text-xs mb-1.5 gap-2">
            <span className="font-bold text-[#FDF6E3] flex items-center gap-1.5">
              <LineIcon id="i-mic" size={14} className="text-[#F5C45A]" />
              <span>Media Room Tension</span>
            </span>
            <span className={`px-2 py-0.5 text-[10px] font-black rounded-full border uppercase tabular-nums ${tenBadge.color}`}>
              {tenBadge.label} ({roomTension}%)
            </span>
          </div>
          <div className="w-full bg-[#FDF6E3]/15 rounded-full h-2.5 overflow-hidden border border-[#F5C45A]/30">
            <div
              className="h-full transition-all duration-500"
              style={{
                width: `${roomTension}%`,
                backgroundColor: roomTension >= 70 ? "#D9482B" : roomTension >= 40 ? "#F5C45A" : "#5DB5A4",
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
};
