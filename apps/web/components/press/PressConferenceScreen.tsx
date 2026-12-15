"use client";

import React from "react";
import type { MatchState } from "@ifm/types";
import { InteractivePressConference } from "./InteractivePressConference";

interface PressConferenceScreenProps {
  match: MatchState;
  userFranchiseId?: string;
  onClose?: () => void;
  onComplete?: () => void;
}

export function PressConferenceScreen({
  match,
  userFranchiseId,
  onClose,
  onComplete,
}: PressConferenceScreenProps) {
  return (
    <div className="py-4">
      <InteractivePressConference
        match={match}
        userFranchiseId={userFranchiseId}
        onClose={onClose}
        onComplete={onComplete}
      />
    </div>
  );
}
