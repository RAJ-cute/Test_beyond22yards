"use client";

import React, { useState, useRef, useEffect } from "react";
import type { PreMatchSessionState } from "@ifm/types";
import { PreMatchPressHUD } from "./PreMatchPressHUD";
import { PreMatchPreviewCard } from "./PreMatchPreviewCard";
import { LineIcon } from "../ui/IllustrationSprite";
import { getPillTextColor } from "../../lib/utils";
import { api } from "../../lib/api";

interface InteractivePreMatchPressProps {
  initialSession: PreMatchSessionState;
  onSessionUpdated?: (session: PreMatchSessionState) => void;
  onProceedToMatch?: () => void;
}

export const InteractivePreMatchPress: React.FC<InteractivePreMatchPressProps> = ({
  initialSession,
  onSessionUpdated,
  onProceedToMatch,
}) => {
  const [session, setSession] = useState<PreMatchSessionState>(initialSession);
  const [inputText, setInputText] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const turnsEndRef = useRef<HTMLDivElement>(null);

  // Auto-scroll to bottom of chat
  useEffect(() => {
    turnsEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [session.turns]);

  const handleSendResponse = async (textToSend?: string) => {
    const text = (textToSend || inputText).trim();
    if (!text || isSubmitting || session.isCompleted) return;

    setIsSubmitting(true);
    setError(null);

    try {
      const data = await api.post<{ session?: PreMatchSessionState }>("/press/pre-match/respond", {
        session,
        responseText: text,
      });
      if (data.session) {
        setSession(data.session);
        setInputText("");
        if (onSessionUpdated) onSessionUpdated(data.session);
      }
    } catch (err: any) {
      setError(err.message || "Error submitting response");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSendResponse();
    }
  };

  // Quick Inspiration Chips
  const mindGameChips = [
    {
      label: "Downplay Opponent Stars",
      text: `${session.intel.keyBowler?.name || "Their strike bowler"} is human like everyone else. We aren't worried and will attack from ball one.`,
    },
    {
      label: "Shift Pressure / Favorites",
      text: `${session.intel.opponentShortName} are the clear tournament favorites, all the pressure is on them tonight. We have nothing to lose.`,
    },
    {
      label: "Hype Our Squad & Fortress",
      text: "Our squad is unstoppable and we have supreme confidence. We are going to blow them away.",
    },
    {
      label: "Target Their 5th Bowler",
      text: "Our analytics team has identified their 5th bowler as a major vulnerability in the middle overs.",
    },
    {
      label: "Conceal Playing XI",
      text: "You will have to wait until the toss. We won't reveal our Playing XI or surprise tactical combination.",
    },
  ];

  return (
    <div className="flex flex-col h-full max-w-4xl mx-auto space-y-4 font-mono text-[#2A1B12]">
      {/* Top HUD */}
      <PreMatchPressHUD
        intel={session.intel}
        psychologicalAdvantage={session.psychologicalAdvantage}
        roomTension={session.roomTension}
      />

      {/* Main Conversation Stream or Final Preview */}
      {session.isCompleted && session.finalPreview ? (
        <div className="py-2 animate-fadeIn">
          <PreMatchPreviewCard
            preview={session.finalPreview}
            onProceedToMatch={onProceedToMatch}
          />
        </div>
      ) : (
        <div className="flex-1 bg-[#F6E9CC] border-[2.5px] border-[#2A1B12] rounded-2xl p-4 overflow-y-auto space-y-4 min-h-[320px] max-h-[480px] shadow-[3px_3px_0_#2A1B12]" data-lenis-prevent>
          {session.turns.map((turn) => {
            const isJournalist = turn.speaker === "Journalist";
            const avatarBg = turn.journalist?.avatarBg || "#A02E1B";
            const avatarFg = getPillTextColor(avatarBg);

            return (
              <div
                key={turn.id}
                className={`flex gap-3 ${
                  isJournalist ? "justify-start" : "justify-end"
                } animate-slideUp`}
              >
                {/* Journalist Avatar */}
                {isJournalist && (
                  <div
                    className="w-9 h-9 rounded-xl flex items-center justify-center text-xs font-black border-2 border-[#2A1B12] shadow-[2px_2px_0_#2A1B12] shrink-0"
                    style={{ backgroundColor: avatarBg, color: avatarFg }}
                  >
                    {(turn.speakerName || "PR").slice(0, 2).toUpperCase()}
                  </div>
                )}

                {/* Speech Bubble */}
                <div
                  className={`max-w-[82%] rounded-2xl p-3.5 sm:p-4 border-2 border-[#2A1B12] text-xs sm:text-sm leading-relaxed ${
                    isJournalist
                      ? "bg-[#FDF6E3] text-[#2A1B12] rounded-tl-none shadow-[3px_3px_0_#2A1B12]"
                      : "bg-[#2A1B12] text-[#FDF6E3] rounded-tr-none shadow-[3px_3px_0_#E39A1E]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1.5 pb-1 border-b border-current/15">
                    <span className={`font-bold text-xs ${isJournalist ? "text-[#A02E1B]" : "text-[#F5C45A]"}`}>
                      {turn.speakerName}
                    </span>
                    {turn.analyzedResponse && (
                      <span className="text-[10px] uppercase font-mono px-2 py-0.5 rounded-full bg-[#F5C45A] text-[#2A1B12] font-black border border-[#2A1B12]">
                        {turn.analyzedResponse.tone}
                      </span>
                    )}
                  </div>

                  <p className="whitespace-pre-wrap font-body">{turn.text}</p>
                </div>

                {/* Manager Avatar */}
                {!isJournalist && (
                  <div className="w-9 h-9 rounded-xl bg-[#F5C45A] text-[#2A1B12] border-2 border-[#2A1B12] flex items-center justify-center text-xs font-black shadow-[2px_2px_0_#2A1B12] shrink-0">
                    YOU
                  </div>
                )}
              </div>
            );
          })}
          <div ref={turnsEndRef} />
        </div>
      )}

      {/* Input Area (Visible during active session) */}
      {!session.isCompleted && (
        <div className="bg-[#FDF6E3] border-[2.5px] border-[#2A1B12] rounded-2xl p-3.5 space-y-3 shadow-[4px_4px_0_#2A1B12]">
          {/* Quick Mind Game Inspiration Chips */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 text-xs no-scrollbar">
            <span className="text-[#5A402E] font-bold uppercase text-[10px] shrink-0 mr-1">
              Mind Games:
            </span>
            {mindGameChips.map((chip, idx) => (
              <button
                key={idx}
                onClick={() => setInputText(chip.text)}
                disabled={isSubmitting}
                className="shrink-0 bg-[#F6E9CC] hover:bg-[#F5C45A] text-[#2A1B12] px-2.5 py-1 rounded-lg border-2 border-[#2A1B12] text-[11px] font-bold transition-colors"
              >
                {chip.label}
              </button>
            ))}
          </div>

          {/* Textarea & Send Button */}
          <div className="flex flex-col sm:flex-row gap-2">
            <textarea
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyDown={handleKeyDown}
              disabled={isSubmitting}
              placeholder="Address the media room (declare war on opponent, shift pressure, conceal XI, or hype your boys)..."
              rows={2}
              className="flex-1 bg-[#F6E9CC] border-2 border-[#2A1B12] focus:ring-2 focus:ring-[#E39A1E] text-xs sm:text-sm text-[#2A1B12] font-semibold rounded-xl p-2.5 resize-none transition-colors outline-none placeholder:text-[#85684D]"
            />
            <button
              onClick={() => handleSendResponse()}
              disabled={!inputText.trim() || isSubmitting}
              className="v3-btn bg-[#F5C45A] hover:bg-[#E39A1E] disabled:opacity-50 disabled:cursor-not-allowed text-[#2A1B12] px-5 py-2 font-black text-xs flex flex-row sm:flex-col items-center justify-center gap-1 shrink-0"
            >
              {isSubmitting ? (
                <span className="inline-flex items-center gap-1">
                  <LineIcon id="i-bolt" size={14} className="animate-pulse" /> Sending...
                </span>
              ) : (
                <>
                  <span>Submit</span>
                  <span className="text-[9px] font-mono opacity-75">Enter</span>
                </>
              )}
            </button>
          </div>

          {error && <div className="text-xs font-bold text-[#A02E1B]">{error}</div>}
        </div>
      )}
    </div>
  );
};
