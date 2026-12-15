"use client";

import React, { useState, useEffect } from "react";
import type { PreMatchSessionState } from "@ifm/types";
import { InteractivePreMatchPress } from "./InteractivePreMatchPress";
import { CustomIcon } from "../ui/CustomIcon";
import { api } from "../../lib/api";

interface PreMatchPressModalProps {
  isOpen: boolean;
  onClose: () => void;
  matchId: string;
  homeFranchiseId: string;
  awayFranchiseId: string;
  userFranchiseId?: string;
  venue: string;
  pitchType: string;
  isKnockout?: boolean;
  isFinal?: boolean;
  onProceedToMatch?: () => void;
}

export const PreMatchPressModal: React.FC<PreMatchPressModalProps> = ({
  isOpen,
  onClose,
  matchId,
  homeFranchiseId,
  awayFranchiseId,
  userFranchiseId,
  venue,
  pitchType,
  isKnockout,
  isFinal,
  onProceedToMatch,
}) => {
  const [session, setSession] = useState<PreMatchSessionState | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;

    const startPreMatchSession = async () => {
      setIsLoading(true);
      setError(null);
      try {
        const data = await api.post<{ session?: PreMatchSessionState }>("/press/pre-match/start", {
          matchId,
          homeFranchiseId,
          awayFranchiseId,
          userFranchiseId,
          venue,
          pitchType,
          isKnockout,
          isFinal,
        });
        if (data.session) {
          setSession(data.session);
        }
      } catch (err: any) {
        setError(err.message || "Could not load pre-match press room");
      } finally {
        setIsLoading(false);
      }
    };

    startPreMatchSession();
  }, [isOpen, matchId, homeFranchiseId, awayFranchiseId, userFranchiseId, venue, pitchType, isKnockout, isFinal]);

  useEffect(() => {
    if (!isOpen) return;
    const originalOverflow = document.body.style.overflow;
    const originalOverscroll = document.body.style.overscrollBehavior;
    document.body.style.overflow = "hidden";
    document.body.style.overscrollBehavior = "contain";
    return () => {
      document.body.style.overflow = originalOverflow;
      document.body.style.overscrollBehavior = originalOverscroll;
    };
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-[#2A1B12]/75 backdrop-blur-sm animate-fadeIn overflow-hidden overscroll-contain font-mono"
      data-lenis-prevent
    >
      <div className="bg-[#FDF6E3] border-[3px] border-[#2A1B12] w-full max-w-4xl max-h-[92vh] rounded-[20px] shadow-[6px_6px_0_#2A1B12] flex flex-col overflow-hidden overscroll-contain text-[#2A1B12]">
        {/* Header */}
        <div className="flex items-center justify-between px-4 sm:px-6 py-4 border-b-[2.5px] border-[#2A1B12] bg-[#2A1B12] text-[#FDF6E3] gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#F5C45A] text-[#2A1B12] border-2 border-[#FDF6E3] flex items-center justify-center shrink-0">
              <CustomIcon name="PressMic" size={20} variant="moment" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-display uppercase tracking-wide text-[#FDF6E3] flex items-center gap-2 flex-wrap">
                <span className="truncate">Pre-Match Press Conference &amp; Mind Games</span>
                <span className="text-[10px] font-mono uppercase font-black tracking-wider px-2 py-0.5 rounded-full bg-[#F5C45A] text-[#2A1B12] border border-[#2A1B12]">
                  LIVE BRIEFING
                </span>
              </h2>
              <p className="text-xs text-[#F5C45A] font-semibold">
                Engage in psychological warfare and tactical posturing before the toss
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            aria-label="Close"
            className="w-8 h-8 rounded-lg bg-[#FDF6E3] hover:bg-[#F5C45A] text-[#2A1B12] border-2 border-[#2A1B12] flex items-center justify-center transition-colors text-base font-black shrink-0"
          >
            &times;
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-4 sm:p-6 overflow-y-auto flex-1 bg-[#F6E9CC]/50">
          {isLoading ? (
            <div className="flex flex-col items-center justify-center py-20 space-y-3">
              <div className="w-10 h-10 border-4 border-[#E39A1E]/30 border-t-[#A02E1B] rounded-full animate-spin" />
              <p className="text-sm text-[#5A402E] font-bold">
                Gathering media and analyzing opponent intelligence...
              </p>
            </div>
          ) : error ? (
            <div className="p-6 text-center text-[#A02E1B] bg-[#FBE0D4] border-2 border-[#A02E1B] rounded-xl my-8">
              <p className="font-bold">{error}</p>
              <button
                onClick={onClose}
                className="mt-4 px-4 py-2 bg-[#2A1B12] text-[#FDF6E3] rounded-lg text-xs font-bold"
              >
                Close
              </button>
            </div>
          ) : session ? (
            <InteractivePreMatchPress
              initialSession={session}
              onProceedToMatch={() => {
                onClose();
                if (onProceedToMatch) onProceedToMatch();
              }}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
};
