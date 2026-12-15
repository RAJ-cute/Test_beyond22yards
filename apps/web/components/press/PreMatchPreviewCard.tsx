"use client";

import React from "react";
import type { PreMatchNewspaperPreview } from "@ifm/types";
import { CustomIcon } from "../ui/CustomIcon";
import { LineIcon } from "../ui/IllustrationSprite";
import { QuoteBlock } from "../ui/V3Primitives";

interface PreMatchPreviewCardProps {
  preview: PreMatchNewspaperPreview;
  onProceedToMatch?: () => void;
  onClose?: () => void;
}

export const PreMatchPreviewCard: React.FC<PreMatchPreviewCardProps> = ({
  preview,
  onProceedToMatch,
  onClose,
}) => {
  const getVerdictStyle = (verdict: PreMatchNewspaperPreview["mindGameVerdict"]) => {
    switch (verdict) {
      case "Psychological Masterstroke":
        return "bg-[#0F5550] text-[#FDF6E3] border-[#2A1B12]";
      case "War of Words Ignited":
        return "bg-[#A02E1B] text-[#FDF6E3] border-[#2A1B12]";
      case "Pressure Shifted to Opponent":
        return "bg-[#1D3F73] text-[#FDF6E3] border-[#2A1B12]";
      case "Cards Close to Chest":
        return "bg-[#F5C45A] text-[#2A1B12] border-[#2A1B12]";
      case "Media Meltdown":
        return "bg-[#2A1B12] text-[#F5C45A] border-[#2A1B12]";
      default:
        return "bg-[#EBD9AE] text-[#2A1B12] border-[#2A1B12]";
    }
  };

  return (
    <div className="max-w-2xl mx-auto bg-[#FDF6E3] text-[#2A1B12] border-[3px] border-[#2A1B12] rounded-[20px] p-5 sm:p-8 shadow-[6px_6px_0_#2A1B12] relative overflow-hidden">
      {/* Newspaper Masthead */}
      <div className="border-b-[2.5px] border-[#2A1B12] pb-3 mb-4 text-center">
        <div className="flex flex-wrap justify-between items-center gap-1 text-[10px] sm:text-xs uppercase tracking-widest text-[#5A402E] font-mono font-bold border-b border-[#2A1B12]/20 pb-1.5 mb-2">
          <span>MATCHDAY EVE EDITION</span>
          <span className="font-black text-[#A02E1B] inline-flex items-center gap-1">
            <CustomIcon name="HotForm" size={13} variant="moment" /> BREAKING MATCH PREVIEW
          </span>
          <span>VOL. XXIV &bull; NO. 88</span>
        </div>
        <h1 className="text-2xl sm:text-3xl font-display uppercase tracking-wide text-[#2A1B12]">
          {preview.outletName}
        </h1>
      </div>

      {/* Main Headline Banner */}
      <div className="my-4 text-center space-y-2">
        <div className={`inline-block px-3 py-1 text-xs font-mono font-black uppercase tracking-wider rounded-full border-2 ${getVerdictStyle(preview.mindGameVerdict)}`}>
          {preview.mindGameVerdict}
        </div>
        <h2 className="text-2xl sm:text-3xl font-display uppercase leading-tight text-[#2A1B12] tracking-wide">
          {preview.headline}
        </h2>
        <p className="text-sm sm:text-base font-body text-[#5A402E] italic">
          {preview.subHeadline}
        </p>
      </div>

      {/* Featured Quote Callout */}
      <div className="my-5">
        <QuoteBlock
          quote={preview.topQuote}
          author="Key Quote From Leadership"
          hueColor="#0F5550"
        />
      </div>

      {/* Match Preview Summary & Tale of the Tape */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 my-5 font-mono">
        {/* Editorial Summary */}
        <div className="bg-[#F6E9CC] p-4 rounded-xl border-2 border-[#2A1B12] text-xs sm:text-sm font-body text-[#2A1B12] leading-relaxed">
          <div className="text-[11px] font-mono uppercase tracking-wider text-[#0F5550] font-bold mb-1.5 flex items-center gap-1.5">
            <CustomIcon name="NewsPaper" size={14} variant="moment" /> The Pundit Column
          </div>
          {preview.previewSummary}
        </div>

        {/* Tale of the Tape / Key Battle */}
        <div className="bg-[#F6E9CC] p-4 rounded-xl border-2 border-[#2A1B12] flex flex-col justify-between">
          <div>
            <div className="text-[11px] font-mono uppercase tracking-wider text-[#A02E1B] font-bold mb-1 flex items-center gap-1.5">
              <CustomIcon name="Rivalry" size={14} variant="moment" /> Key Head-to-Head Duel
            </div>
            <div className="text-xs font-body text-[#5A402E] mb-2">{preview.keyDuel.duelTitle}</div>
            <div className="flex items-center justify-between gap-2 text-xs font-bold bg-[#FDF6E3] px-3 py-2 rounded-lg border-2 border-[#2A1B12]">
              <span className="text-[#0F5550] truncate">{preview.keyDuel.ownStar}</span>
              <span className="text-[#85684D] font-mono shrink-0">VS</span>
              <span className="text-[#A02E1B] truncate text-right">{preview.keyDuel.opponentStar}</span>
            </div>
          </div>

          <div className="mt-3 flex items-center justify-between text-xs pt-2 border-t border-dashed border-[#2A1B12]/25">
            <span className="text-[#5A402E] font-bold">Psychological Advantage:</span>
            <span className="font-black font-mono text-[#0F5550] tabular-nums">
              {preview.psychologicalAdvantageScore}% Edge
            </span>
          </div>
        </div>
      </div>

      {/* Action Footer */}
      <div className="mt-6 pt-4 border-t-2 border-[#2A1B12]/20 flex flex-wrap justify-end gap-3 font-mono">
        {onClose && (
          <button
            onClick={onClose}
            className="px-4 py-2 text-xs font-bold text-[#2A1B12] bg-[#EBD9AE] hover:bg-[#DCC696] border-2 border-[#2A1B12] rounded-xl transition-colors"
          >
            Review Press Room
          </button>
        )}
        {onProceedToMatch && (
          <button
            onClick={onProceedToMatch}
            className="v3-btn bg-[#F5C45A] hover:bg-[#E39A1E] text-[#2A1B12] px-5 py-2.5 text-xs font-black uppercase tracking-wider flex items-center gap-2"
          >
            <span>Enter Match Center &amp; Toss</span>
            <LineIcon id="i-next" size={15} />
          </button>
        )}
      </div>
    </div>
  );
};
