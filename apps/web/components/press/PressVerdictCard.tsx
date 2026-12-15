"use client";

import React, { useState } from "react";
import type { PressManagerStance, PressNewspaperVerdict, PressTurn } from "@ifm/types";
import { StickerCard } from "../ui/StickerCard";
import { StickerButton } from "../ui/StickerButton";
import { StickerBadge } from "../ui/StickerBadge";
import { QuoteBlock } from "../ui/V3Primitives";

interface PressVerdictCardProps {
  verdict: PressNewspaperVerdict;
  turns: PressTurn[];
  onReturnToScorecard?: () => void;
  onReturnToDashboard?: () => void;
  onCorrectTurn?: (turnId: string, stance: PressManagerStance) => Promise<void>;
}

const CORRECTION_STANCES: Array<{value: PressManagerStance; label: string}> = [
  {value: "TACTICAL_JUSTIFICATION", label: "Tactical explanation"}, {value: "DEFEND_SQUAD_UNITY", label: "Squad support / supporter message"},
  {value: "HUMBLE_ACCOUNTABLE", label: "Accountability"}, {value: "PHILOSOPHICAL_CALM", label: "Calm, forward-looking answer"},
  {value: "BLAME_PITCH_CONDITIONS", label: "Pitch or conditions explanation"}, {value: "BLAME_PLAYER_EXECUTION", label: "Player execution criticism"},
  {value: "BLAME_UMPIRES_OFFICIATING", label: "Officiating criticism"}, {value: "EVASIVE_NO_COMMENT", label: "Evasive / no comment"},
  {value: "EUPHORIC_OVERCONFIDENT", label: "Overconfident celebration"}, {value: "SARCASTIC_SNARKY", label: "Sarcastic response"},
  {value: "HOSTILE_RUDE_JOURNALIST", label: "Hostile to journalist"}, {value: "ABUSIVE_PROFANITY_CURSES", label: "Abusive language"},
  {value: "OFF_TOPIC_NON_SEQUITUR", label: "Off-topic answer"}, {value: "WALKOUT_STORM_OUT", label: "Explicit walkout"},
];

export function PressVerdictCard({
  verdict,
  turns,
  onReturnToScorecard,
  onReturnToDashboard,
  onCorrectTurn,
}: PressVerdictCardProps) {
  const [showTranscript, setShowTranscript] = useState(false);
  const [correctingTurnId, setCorrectingTurnId] = useState<string | null>(null);
  const [selectedStance, setSelectedStance] = useState<PressManagerStance>("TACTICAL_JUSTIFICATION");
  const [correctionStatus, setCorrectionStatus] = useState<string | null>(null);
  const [isCorrecting, setIsCorrecting] = useState(false);

  // Grade color scheme — dark pills get #FDF6E3, medium/light pills get #2A1B12
  const gradeColors: Record<string, { bg: string; text: string }> = {
    "A+": { bg: "bg-[#0F5550]", text: "text-[#FDF6E3]" },
    A: { bg: "bg-[#0F5550]", text: "text-[#FDF6E3]" },
    B: { bg: "bg-[#F5C45A]", text: "text-[#2A1B12]" },
    C: { bg: "bg-[#E39A1E]", text: "text-[#2A1B12]" },
    D: { bg: "bg-[#A02E1B]", text: "text-[#FDF6E3]" },
    F: { bg: "bg-[#A02E1B]", text: "text-[#FDF6E3]" },
  };

  const gradeStyle = gradeColors[verdict.managerGrade] || gradeColors.B;

  return (
    <div className="space-y-6 max-w-4xl mx-auto font-mono text-[#2A1B12]">
      {/* Front-Page Newspaper Card */}
      <StickerCard
        variant="cream"
        shadow="lg"
        className="p-5 sm:p-8 bg-[#FDF6E3] border-[3px] border-[#2A1B12] shadow-[6px_6px_0_#2A1B12] space-y-6"
      >
        {/* Newspaper Masthead */}
        <div className="border-b-[3px] border-[#2A1B12] pb-4 text-center space-y-1">
          <div className="flex flex-wrap justify-between items-center gap-1 text-[10px] sm:text-xs font-mono font-bold uppercase tracking-widest text-[#5A402E] border-b border-[#2A1B12]/20 pb-1.5">
            <span>2027 LEAGUE EDITION</span>
            <span className="text-[#A02E1B]">SPECIAL POST-MATCH REPORT</span>
            <span>VOL. XXVI &bull; NO. 42</span>
          </div>

          <h1 className="font-display text-2xl sm:text-4xl text-[#2A1B12] tracking-wide uppercase py-1">
            {verdict.outletName}
          </h1>

          <div className="text-[10px] font-mono text-[#85684D] font-bold">
            THE DEFINITIVE VOICE OF T20 CRICKET AROUND THE GLOBE
          </div>
        </div>

        {/* Big Breaking Headline */}
        <div className="space-y-2 text-center sm:text-left">
          <div className="flex items-center gap-2 flex-wrap justify-center sm:justify-start">
            <StickerBadge variant="verm" className="text-xs">
              BREAKING VERDICT
            </StickerBadge>
            <span className="font-mono text-xs font-bold text-[#2A1B12] px-2.5 py-0.5 rounded-full border border-[#2A1B12] bg-[#EBD9AE]">
              Atmosphere: {verdict.mediaRoomAtmosphere}
            </span>
          </div>

          <h2 className="font-display text-2xl sm:text-3xl md:text-4xl text-[#2A1B12] leading-tight">
            {verdict.headline}
          </h2>

          <p className="font-body text-sm sm:text-base text-[#5A402E] italic">
            {verdict.subHeadline}
          </p>
        </div>

        {/* Key Quote Callout & Manager Grade Grid */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 border-y-2 border-dashed border-[#2A1B12]/25 py-4 items-center">
          {/* Featured Quote (2 cols) */}
          <div className="md:col-span-2">
            <QuoteBlock
              quote={verdict.topQuote}
              author="Key Press Room Quote"
              hueColor="#A02E1B"
            />
          </div>

          {/* Manager Grade (1 col) */}
          <div className="p-4 rounded-xl bg-[#F6E9CC] border-2 border-[#2A1B12] shadow-[2px_2px_0_#2A1B12] text-center space-y-1.5">
            <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#5A402E]">
              Media Handling Grade
            </div>
            <div className={`inline-block px-4 py-1 rounded-xl text-2xl font-display ${gradeStyle.bg} ${gradeStyle.text} border-2 border-[#2A1B12] shadow-[2px_2px_0_#2A1B12]`}>
              {verdict.managerGrade}
            </div>
          </div>
        </div>

        {/* Narrative Media Verdict Summary */}
        <div className="p-4 rounded-2xl bg-[#F6E9CC] border-2 border-[#2A1B12] space-y-2 font-body text-sm text-[#2A1B12] leading-relaxed">
          <span className="font-mono font-bold text-[#0F5550] uppercase tracking-wider block text-xs">
            Editorial Analysis:
          </span>
          <p>{verdict.verdictSummary}</p>
        </div>

        {/* Action Controls */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <StickerButton
            variant="secondary"
            size="sm"
            onClick={() => setShowTranscript(!showTranscript)}
            className="font-mono text-xs font-bold"
          >
            {showTranscript ? "Hide Full Transcript ▲" : "Review Scrum Transcript ▼"}
          </StickerButton>

          <div className="flex items-center gap-2 flex-wrap">
            {onReturnToScorecard && (
              <StickerButton
                variant="secondary"
                size="sm"
                onClick={onReturnToScorecard}
                className="font-mono text-xs font-bold"
              >
                &larr; View Scorecard
              </StickerButton>
            )}
            {onReturnToDashboard && (
              <StickerButton
                variant="raise"
                size="sm"
                onClick={onReturnToDashboard}
                className="font-mono text-xs font-black"
              >
                Dashboard &rarr;
              </StickerButton>
            )}
          </div>
        </div>

        {/* Expandable Transcript Feed */}
        {showTranscript && (
          <div className="mt-4 pt-4 border-t-2 border-[#2A1B12] space-y-3">
            <h3 className="font-display text-sm text-[#2A1B12] uppercase tracking-wider">
              Official Press Scrum Transcript
            </h3>
            <div className="space-y-3 max-h-96 overflow-y-auto pr-2 font-mono text-xs">
              {turns.map((turn, i) => (
                <div
                  key={turn.id || i}
                  className={`p-3 rounded-xl border-2 border-[#2A1B12] ${
                    turn.speaker === "Manager"
                      ? "bg-[#FDF6E3] sm:ml-6 text-right shadow-[2px_2px_0_#2A1B12]"
                      : "bg-[#F6E9CC] sm:mr-6 shadow-[2px_2px_0_#2A1B12]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1 text-[10px] font-bold text-[#5A402E]">
                    <span>{turn.speakerName || turn.speaker}</span>
                    {turn.analyzedResponse && (
                      <span className="text-[#A02E1B]">[{turn.analyzedResponse.primaryStance}]</span>
                    )}
                  </div>
                  <p className="font-body text-sm text-[#2A1B12]">{turn.text}</p>
                  {turn.speaker === "Manager" && turn.analyzedResponse && onCorrectTurn && (
                    <div className="mt-2 border-t border-[#2A1B12]/15 pt-2 text-left">
                      {correctingTurnId !== turn.id ? (
                        <button
                          onClick={() => {
                            setCorrectingTurnId(turn.id);
                            setSelectedStance(turn.analyzedResponse!.primaryStance);
                            setCorrectionStatus(null);
                          }}
                          className="text-[10px] font-bold text-[#A02E1B] underline"
                        >
                          Wrong interpretation? Correct it
                        </button>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            aria-label="Correct press interpretation"
                            value={selectedStance}
                            onChange={event => setSelectedStance(event.target.value as PressManagerStance)}
                            className="rounded border-2 border-[#2A1B12] bg-[#FDF6E3] p-1.5 text-[10px] font-bold text-[#2A1B12]"
                          >
                            {CORRECTION_STANCES.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
                          </select>
                          <button
                            disabled={isCorrecting || selectedStance === turn.analyzedResponse.primaryStance}
                            onClick={async () => {
                              setIsCorrecting(true);
                              setCorrectionStatus(null);
                              try {
                                await onCorrectTurn(turn.id, selectedStance);
                                setCorrectionStatus("Correction saved. The report and career effects were recalculated.");
                                setCorrectingTurnId(null);
                              } catch (error) {
                                setCorrectionStatus(error instanceof Error ? error.message : "Correction failed.");
                              } finally {
                                setIsCorrecting(false);
                              }
                            }}
                            className="rounded bg-[#0F5550] px-2.5 py-1 text-[10px] font-bold text-[#FDF6E3] border border-[#2A1B12] disabled:opacity-40"
                          >
                            {isCorrecting ? "Learning..." : "Save correction"}
                          </button>
                          <button onClick={() => setCorrectingTurnId(null)} className="text-[10px] font-bold text-[#5A402E] underline">
                            Cancel
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
            {correctionStatus && (
              <p role="status" className="rounded border-2 border-[#0F5550] bg-[#A8DCD2]/35 p-2 text-xs font-bold text-[#2A1B12]">
                {correctionStatus}
              </p>
            )}
          </div>
        )}
      </StickerCard>
    </div>
  );
}
