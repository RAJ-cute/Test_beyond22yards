"use client";

import React, { useState, useEffect, useRef } from "react";
import type { MatchState, PressManagerStance, PressSessionState } from "@ifm/types";
import { useQueryClient } from "@tanstack/react-query";
import { StickerCard } from "../ui/StickerCard";
import { StickerButton } from "../ui/StickerButton";
import { LineIcon } from "../ui/IllustrationSprite";
import { PressRoomHUD } from "./PressRoomHUD";
import { PressVerdictCard } from "./PressVerdictCard";
import { api } from "../../lib/api";
import { triggerImmediateSave } from "../../lib/autoSave";
import { getPillTextColor } from "../../lib/utils";

interface InteractivePressConferenceProps {
  match: MatchState;
  userFranchiseId?: string;
  onComplete?: () => void;
  onClose?: () => void;
}

const QUICK_STANCE_PROMPTS = [
  { label: "Defend Squad", text: "We win together and lose together. I have 100% belief in this group." },
  { label: "Blame Pitch", text: "The pitch slowed down completely in the second innings. Toss decided the match." },
  { label: "Take Responsibility", text: "I take full responsibility as captain for today's tactical mistakes." },
  { label: "Tactical Detail", text: "The matchup numbers and data favored our bowling plans in that phase." },
  { label: "No Comment", text: "No comment. Next question please." },
  { label: "Walk Out", text: "I'm done answering these questions. Press conference is over. I'm leaving." },
];

export function InteractivePressConference({
  match,
  userFranchiseId,
  onComplete,
  onClose,
}: InteractivePressConferenceProps) {
  const [session, setSession] = useState<PressSessionState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const queryClient = useQueryClient();
  const [inputText, setInputText] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const transcriptEndRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let cancelled = false;
    setSession(null); setError(null);
    api.post<{ session: PressSessionState }>("/press/start", { matchId: match.id, userFranchiseId })
      .then(async result => {
        if (cancelled) return;
        setSession(result.session);
        await triggerImmediateSave();
      }).catch(err => { if (!cancelled) setError(err instanceof Error ? err.message : "Unable to load the press conference."); });
    return () => { cancelled = true; };
  }, [match.id, userFranchiseId, loadAttempt]);

  // Auto-scroll transcript on new turn
  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [session?.turns]);

  const activeJournalist =
    session?.journalists[session.currentTopicIndex] || session?.journalists[0];

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!session || !inputText.trim() || isSubmitting || session.isCompleted) return;

    const userText = inputText.trim();
    setIsSubmitting(true);
    setError(null);

    try {
      const result = await api.post<{ session: PressSessionState }>("/press/respond", {
        matchId: match.id, responseText: userText, expectedTurn: session.currentTurnNumber,
        responseId: `${match.id}:turn:${session.currentTurnNumber}`,
      });
      setSession(result.session); setInputText("");
      await triggerImmediateSave();
      if (result.session.isCompleted) await queryClient.invalidateQueries();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Your statement was not saved. Try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  if (!session || !activeJournalist) return (
    <StickerCard className="p-6 space-y-3 bg-[#FDF6E3] border-[2.5px] border-[#2A1B12]">
      <p className="font-mono text-xs text-[#2A1B12]">{error || "Loading your saved press conference..."}</p>
      {error && <StickerButton onClick={() => setLoadAttempt(n => n + 1)}>Retry</StickerButton>}
      {onClose && <StickerButton variant="secondary" onClick={onClose}>Return to scorecard</StickerButton>}
    </StickerCard>
  );

  if (session.isCompleted && session.finalVerdict) {
    return (
      <PressVerdictCard
        verdict={session.finalVerdict}
        turns={session.turns}
        onReturnToScorecard={onClose}
        onReturnToDashboard={onComplete}
        onCorrectTurn={async (turnId: string, correctedStance: PressManagerStance) => {
          const result = await api.post<{session: PressSessionState}>("/press/feedback", {matchId: match.id, turnId, correctedStance});
          setSession(result.session);
          await triggerImmediateSave();
          await queryClient.invalidateQueries();
        }}
      />
    );
  }

  return (
    <div className="space-y-4 max-w-4xl mx-auto font-mono text-[#2A1B12]">
      {error && <p role="alert" className="rounded-xl border-2 border-[#A02E1B] bg-[#FBE0D4] p-3 text-xs font-bold text-[#6A1D12]">{error}</p>}
      {/* Top HUD: Journalist Mic & Room Tension Gauge */}
      <PressRoomHUD
        journalist={activeJournalist}
        tension={session.roomTension}
        topicIndex={session.currentTopicIndex}
        totalTopics={session.journalists.length}
        isWalkout={session.isWalkout}
      />

      {/* Live Transcript / Scrum Stage */}
      <StickerCard
        variant="cream"
        shadow="md"
        className="p-4 sm:p-6 bg-[#FDF6E3] border-[2.5px] border-[#2A1B12] shadow-[4px_4px_0_#2A1B12] space-y-4"
      >
        <div className="flex items-center justify-between border-b-2 border-[#2A1B12]/20 pb-2 gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-[#D9482B] animate-pulse" />
            <span className="text-xs font-mono font-bold uppercase tracking-wider text-[#2A1B12]">
              PRESS ROOM LIVE FEED
            </span>
          </div>

          <span className="text-[10px] font-mono font-bold text-[#5A402E]">
            {match.venue} &bull; POST-MATCH SCRUM
          </span>
        </div>

        {/* Message Stream */}
        <div className="space-y-4 max-h-[420px] overflow-y-auto overscroll-contain touch-pan-y pr-2 font-mono" data-lenis-prevent>
          {session.turns.map((turn, idx) => {
            const isJournalist = turn.speaker === "Journalist";
            const analyzed = turn.analyzedResponse;
            const jBg = turn.journalist?.avatarBg || "#F5C45A";
            const jFg = getPillTextColor(jBg);

            return (
              <div
                key={turn.id || idx}
                className={`flex gap-3 items-start ${
                  isJournalist ? "justify-start" : "justify-end"
                }`}
              >
                {/* Journalist Avatar */}
                {isJournalist && (
                  <div
                    className="w-10 h-10 rounded-xl flex-shrink-0 flex items-center justify-center text-xs font-black border-2 border-[#2A1B12] shadow-[2px_2px_0_#2A1B12]"
                    style={{ backgroundColor: jBg, color: jFg }}
                  >
                    {(turn.speakerName || "PR").slice(0, 2).toUpperCase()}
                  </div>
                )}

                {/* Speech Bubble */}
                <div
                  className={`p-3.5 rounded-2xl border-2 border-[#2A1B12] max-w-[85%] sm:max-w-[75%] space-y-1.5 ${
                    isJournalist
                      ? "bg-[#F6E9CC] text-[#2A1B12] shadow-[3px_3px_0_#2A1B12]"
                      : "bg-[#2A1B12] text-[#FDF6E3] shadow-[3px_3px_0_#E39A1E]"
                  }`}
                >
                  {/* Speaker Badge Header */}
                  <div className="flex items-center justify-between gap-2 text-[10px] font-bold flex-wrap">
                    <span className={isJournalist ? "text-[#A02E1B]" : "text-[#F5C45A]"}>
                      {turn.speakerName || turn.speaker}
                      {turn.journalist && ` (${turn.journalist.outlet})`}
                    </span>

                    {/* Stance / Category Badge */}
                    {analyzed && (
                      <span className="px-2 py-0.5 rounded-full bg-[#F5C45A] text-[#2A1B12] border border-[#2A1B12] text-[9px] uppercase tracking-wider">
                        {analyzed.primaryStance.replace(/_/g, " ")}
                      </span>
                    )}
                    {turn.category && isJournalist && (
                      <span className="px-2 py-0.5 rounded-full bg-[#EBD9AE] text-[#2A1B12] border border-[#2A1B12] text-[9px]">
                        {turn.category}
                      </span>
                    )}
                  </div>

                  {/* Speech Text */}
                  <p className="text-xs sm:text-sm font-body leading-relaxed">
                    {turn.text}
                  </p>

                  {/* Tension Impact Indicator */}
                  {analyzed && analyzed.tensionDelta !== 0 && (
                    <div className="pt-1 flex justify-end">
                      <span
                        className={`text-[9px] font-bold px-2 py-0.5 rounded border ${
                          analyzed.tensionDelta > 0
                            ? "bg-[#A02E1B] text-[#FDF6E3] border-[#F5C45A]/50"
                            : "bg-[#0F5550] text-[#FDF6E3] border-[#A8DCD2]/50"
                        }`}
                      >
                        {analyzed.tensionDelta > 0
                          ? `+${analyzed.tensionDelta} Room Tension`
                          : `${analyzed.tensionDelta} Room Tension`}
                      </span>
                    </div>
                  )}
                </div>

                {/* Manager Avatar */}
                {!isJournalist && (
                  <div className="w-10 h-10 rounded-xl flex-shrink-0 flex items-center justify-center text-xs bg-[#F5C45A] text-[#2A1B12] border-2 border-[#2A1B12] shadow-[2px_2px_0_#2A1B12] font-black font-mono">
                    YOU
                  </div>
                )}
              </div>
            );
          })}

          <div ref={transcriptEndRef} />
        </div>

        {/* Quick Stance Chips */}
        <div className="space-y-1.5 pt-2 border-t-2 border-[#2A1B12]/20">
          <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#5A402E] block">
            Quick Stance Inspiration:
          </span>
          <div className="flex flex-wrap gap-1.5">
            {QUICK_STANCE_PROMPTS.map((prompt, i) => (
              <button
                key={i}
                type="button"
                onClick={() => setInputText(prompt.text)}
                className="px-2.5 py-1 rounded-xl text-[11px] font-mono font-bold bg-[#F6E9CC] text-[#2A1B12] border-2 border-[#2A1B12] shadow-[1.5px_1.5px_0_#2A1B12] hover:bg-[#F5C45A] transition-colors"
              >
                {prompt.label}
              </button>
            ))}
          </div>
        </div>

        {/* User Response Input Box */}
        <form onSubmit={handleSubmit} className="space-y-2 pt-2">
          <div className="relative">
            <textarea
              rows={2}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyDown={handleKeyDown}
              disabled={isSubmitting || session.isCompleted}
              placeholder="Type your response to the reporter... (Enter to submit, Shift+Enter for new line)"
              className="w-full p-3 rounded-2xl border-2 border-[#2A1B12] bg-[#F6E9CC] text-[#2A1B12] font-mono text-xs sm:text-sm font-semibold shadow-[2px_2px_0_#2A1B12] focus:outline-none focus:ring-2 focus:ring-[#E39A1E] disabled:opacity-50 resize-none"
            />
          </div>

          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-[10px] font-mono text-[#5A402E] font-bold">
              {inputText.trim().length} chars &bull; {inputText.trim().split(/\s+/).filter(Boolean).length} words
            </span>

            <div className="flex items-center gap-2">
              {onClose && (
                <StickerButton
                  variant="secondary"
                  size="sm"
                  type="button"
                  onClick={onClose}
                  className="font-mono text-xs font-bold"
                >
                  Exit Scrum
                </StickerButton>
              )}

              <StickerButton
                variant="raise"
                size="sm"
                type="submit"
                disabled={!inputText.trim() || isSubmitting || session.isCompleted}
                className="font-mono text-xs font-black"
              >
                <span className="inline-flex items-center gap-1.5">
                  <LineIcon id="i-mic" size={13} />
                  {isSubmitting ? "Delivering Statement..." : "Submit Statement"}
                </span>
              </StickerButton>
            </div>
          </div>
        </form>
      </StickerCard>
    </div>
  );
}
