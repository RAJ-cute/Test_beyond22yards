// ---------------------------------------------------------------------------
// A minimal in-process pub/sub bus (§4.4). Modules publish domain events
// here; independent listeners (news generation, morale updates, analytics)
// subscribe without the publisher needing to know who's listening.
// ---------------------------------------------------------------------------

export type DomainEvent =
  | { type: "MatchCompleted"; matchId: string; winnerFranchiseId: string | null }
  | { type: "AuctionLotSold"; playerId: string; franchiseId: string; amountCr: number }
  | { type: "AuctionLotUnsold"; playerId: string; basePriceCr: number }
  | { type: "AuctionConcluded"; auctionId: string }
  | { type: "InjuryOccurred"; playerId: string; severity: "Minor Injury" | "Major Injury" }
  | { type: "BoardReviewCompleted"; franchiseId: string; newConfidence: number; delta: number }
  | { type: "ManagerDismissed"; careerId: string; franchiseId: string }
  | { type: "PressConferenceAnswered"; pressEventId: string }
  | { type: "WinStreakReached"; franchiseId: string; streak: number }
  | { type: "LosingStreakReached"; franchiseId: string; streak: number }
  | { type: "RecordBroken"; kind: "HighestTeamScore" | "BestBowlingFigures"; playerId: string | null; franchiseId: string | null; matchId: string }
  | { type: "PersonalMilestone"; kind: "Fifty" | "Hundred" | "ThreeWicketHaul" | "FiveWicketHaul" | "HatTrick"; playerId: string; matchId: string }
  | { type: "NewSeasonStarted"; seasonNumber: number; userFranchiseId: string }
  | { type: "PlayoffStatusChanged"; franchiseId: string; status: string };

type Listener = (event: DomainEvent) => void;

class EventBus {
  private listeners: Listener[] = [];

  subscribe(listener: Listener) {
    this.listeners.push(listener);
  }

  publish(event: DomainEvent) {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch (err) {
        // A misbehaving listener should never break the publisher's flow.
        // eslint-disable-next-line no-console
        console.error("[event-bus] listener error", err);
      }
    }
  }
}

export const eventBus = new EventBus();
