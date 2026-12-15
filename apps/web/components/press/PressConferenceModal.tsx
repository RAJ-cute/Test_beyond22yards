"use client";

import React, { useEffect } from "react";
import type { MatchState } from "@ifm/types";
import { InteractivePressConference } from "./InteractivePressConference";

interface PressConferenceModalProps {
  isOpen: boolean;
  match: MatchState;
  userFranchiseId?: string;
  onClose: () => void;
}

export function PressConferenceModal({
  isOpen,
  match,
  userFranchiseId,
  onClose,
}: PressConferenceModalProps) {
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
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm overflow-hidden overscroll-contain"
      data-lenis-prevent
    >
      <div className="w-full max-w-4xl max-h-[92vh] overflow-y-auto overscroll-contain my-auto rounded-2xl">
        <InteractivePressConference
          match={match}
          userFranchiseId={userFranchiseId}
          onClose={onClose}
          onComplete={onClose}
        />
      </div>
    </div>
  );
}
