"use client";

import React, { useEffect, useState } from "react";
import type { PressJournalistPersona } from "@ifm/types";
import { LineIcon } from "../ui/IllustrationSprite";
import { getPillTextColor } from "../../lib/utils";

interface PressRoomHUDProps {
  journalist?: PressJournalistPersona;
  tension: number; // 0 to 100
  topicIndex: number;
  totalTopics: number;
  isWalkout?: boolean;
}

export function PressRoomHUD({
  journalist,
  tension,
  topicIndex,
  totalTopics,
  isWalkout,
}: PressRoomHUDProps) {
  const [flashing, setFlashing] = useState(false);

  // Trigger camera flashbulb bursts on high tension or statement submission
  useEffect(() => {
    setFlashing(true);
    const timer = setTimeout(() => setFlashing(false), 400);
    return () => clearTimeout(timer);
  }, [tension]);

  // Tension level label & color
  let tensionLabel = "Calm & Composed";
  let tensionColor = "#5DB5A4";
  let tensionBg = "bg-[#0F5550]";

  if (tension >= 85 || isWalkout) {
    tensionLabel = isWalkout ? "CHAOTIC WALKOUT" : "Combative Meltdown";
    tensionColor = "#EE8B6A";
    tensionBg = "bg-[#D9482B]";
  } else if (tension >= 60) {
    tensionLabel = "Heated Scrum";
    tensionColor = "#F5C45A";
    tensionBg = "bg-[#E39A1E]";
  } else if (tension >= 35) {
    tensionLabel = "Pressured & Pointed";
    tensionColor = "#F5C45A";
    tensionBg = "bg-[#F5C45A]";
  }

  const avatarBg = journalist?.avatarBg || "#F5C45A";
  const avatarFg = getPillTextColor(avatarBg);

  return (
    <div className="relative overflow-hidden rounded-2xl border-[2.5px] border-[#2A1B12] bg-[#2A1B12] text-[#FDF6E3] p-4 shadow-[4px_4px_0_#E39A1E]">
      {/* Flashbulb Light Overlay Effect */}
      {flashing && (
        <div className="pointer-events-none absolute inset-0 bg-[#FDF6E3]/20 animate-ping transition-opacity duration-300 z-10" />
      )}

      <div className="flex flex-wrap items-center justify-between gap-4">
        {/* Left: Active Journalist & Outlet Info */}
        <div className="flex items-center gap-3 min-w-0">
          <div
            className="w-12 h-12 rounded-xl flex items-center justify-center text-sm font-black border-2 border-[#FDF6E3] shadow-[2px_2px_0_#2A1B12] shrink-0"
            style={{ backgroundColor: avatarBg, color: avatarFg }}
          >
            {journalist?.name ? journalist.name.slice(0, 2).toUpperCase() : <LineIcon id="i-mic" size={20} />}
          </div>

          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-display text-base sm:text-lg text-[#FDF6E3]">
                {journalist?.name || "Media Scrum"}
              </span>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-[#F5C45A] text-[#2A1B12] font-bold">
                {journalist?.outlet || "Press Gallery"}
              </span>
            </div>
            <p className="text-xs font-mono text-[#FDF6E3]/75 max-w-sm line-clamp-1">
              {journalist?.tagLine || "Post-Match Press Briefing"}
            </p>
          </div>
        </div>

        {/* Right: Room Tension Gauge & Topic Progress */}
        <div className="flex items-center gap-4 flex-wrap sm:flex-nowrap">
          {/* Topic Progress */}
          <div className="text-right font-mono">
            <div className="text-[10px] text-[#FDF6E3]/65 uppercase tracking-wider font-bold">Scrum Topic</div>
            <div className="text-xs font-bold text-[#F5C45A] tabular-nums">
              Topic {topicIndex + 1} of {totalTopics}
            </div>
          </div>

          {/* Tension Meter */}
          <div className="p-2 rounded-xl bg-[#FDF6E3]/10 border border-[#F5C45A]/30 min-w-[160px]">
            <div className="flex justify-between items-center text-[10px] font-mono font-bold mb-1">
              <span className="text-[#FDF6E3]/85">MEDIA HEAT</span>
              <span className="tabular-nums" style={{ color: tensionColor }}>{tension}%</span>
            </div>
            {/* Meter Bar */}
            <div className="w-full h-3 bg-[#FDF6E3]/15 rounded-full overflow-hidden border border-[#F5C45A]/30 relative">
              <div
                className={`h-full ${tensionBg} transition-all duration-500 ease-out`}
                style={{ width: `${Math.max(5, tension)}%` }}
              />
            </div>
            <div className="text-[9px] font-mono text-center mt-1 text-[#FDF6E3]/85 font-bold tracking-tight">
              {tensionLabel}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
