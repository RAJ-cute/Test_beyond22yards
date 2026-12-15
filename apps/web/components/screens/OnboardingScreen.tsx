"use client";

import { useState } from "react";
import { motion } from "framer-motion";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ManagerCareer, ManagerStrategyStyle } from "@ifm/types";
import { api } from "../../lib/api";
import { triggerAutoSave, clearLocalVault } from "../../lib/autoSave";
import { trackEvent } from "../../lib/analytics";
import { useCareerStore } from "../../stores/useCareerStore";
import { StickerCard } from "../ui/StickerCard";
import { StickerButton } from "../ui/StickerButton";
import { Pill } from "../ui/V3Primitives";
import { CustomIcon, IconName } from "../ui/CustomIcon";
import { LineIcon } from "../ui/IllustrationSprite";
import { CloudAccountControl } from "../auth/CloudAccountControl";

const STYLES: { key: ManagerStrategyStyle; label: string; desc: string; iconName: IconName }[] = [
  { key: "Aggressive", label: "Aggressive Intent", desc: "High strike rates, relentless boundary hunting, risk-taking bowling.", iconName: "HotForm" },
  { key: "Balanced", label: "Tactical Balance", desc: "Adaptable tactics, role clarity, structured chase management.", iconName: "BarChart" },
  { key: "Conservative", label: "Disciplined Control", desc: "Wicket preservation, high bowling accuracy, minimal unforced errors.", iconName: "Wicket" },
];

export function OnboardingScreen({ onSuccess }: { onSuccess?: () => void }) {
  const queryClient = useQueryClient();
  const { setCareer } = useCareerStore();

  const [managerName, setManagerName] = useState("");
  const [nationality, setNationality] = useState("India");
  const [style, setStyle] = useState<ManagerStrategyStyle>("Balanced");

  const createCareer = useMutation({
    mutationFn: () => api.post<{ career: ManagerCareer }>("/career", { managerName, nationality, strategyStyle: style }),
    onSuccess: async (data) => {
      const oldCareerId = useCareerStore.getState().careerId;
      if (oldCareerId && oldCareerId !== data.career.id) {
        await clearLocalVault(oldCareerId);
      }
      setCareer(data.career.id, data.career.managerName);
      triggerAutoSave(data.career.id);
      trackEvent("career_started", {
        manager_name: data.career.managerName,
        nationality: data.career.nationality,
        strategy_style: data.career.strategyStyle,
      });
      queryClient.invalidateQueries({ queryKey: ["career"] });
      if (onSuccess) onSuccess();
    },
  });

  return (
    <div className="min-h-[82vh] flex items-center justify-center p-4">
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        className="w-full max-w-2xl space-y-6"
      >
        <div className="text-center space-y-2.5">
          <div className="flex justify-center">
            <Pill variant="ochre">
              <LineIcon id="i-star" size={13} />
              <span>Mega auction career setup</span>
            </Pill>
          </div>
          <h1 className="font-display text-4xl sm:text-5xl text-[#2A1B12]" style={{ textWrap: "balance" }}>
            Head coach introduction
          </h1>
          <p className="text-[#5C4636] font-body text-sm sm:text-base max-w-md mx-auto">
            Establish your credentials, coaching style, and strategic identity before entering the franchise job market.
          </p>

          <div className="flex flex-wrap items-center justify-center gap-2">
            <div className="inline-flex items-center justify-center gap-2 px-3.5 py-2 bg-[#0F5550] text-[#FDF6E3] rounded-full border-2 border-[#2A1B12] text-xs font-mono font-bold shadow-[3px_3px_0_#2A1B12]">
              <span>Head coach contract accepted &bull; ₹120 Cr purse active</span>
            </div>
            <CloudAccountControl />
          </div>
        </div>

        <StickerCard variant="moment" shadow="lg" className="p-5 sm:p-8 space-y-6">
          <div>
            <label className="text-xs font-mono font-bold text-[#5C4636] block mb-2">
              Coach full name
            </label>
            <input
              value={managerName}
              onChange={(e) => setManagerName(e.target.value)}
              placeholder="e.g. Gautam Gambhir"
              className="w-full rounded-[12px] border-[2.5px] border-[#2A1B12] px-4 py-3 text-base font-body font-bold text-[#2A1B12] bg-[#F6E9CC] placeholder:text-[#8A745F] focus:outline-none focus:ring-2 focus:ring-[#1F8A7A]"
            />
          </div>

          <div>
            <label className="text-xs font-mono font-bold text-[#5C4636] block mb-2">
              Nationality / Origin
            </label>
            <input
              value={nationality}
              onChange={(e) => setNationality(e.target.value)}
              placeholder="e.g. India"
              className="w-full rounded-[12px] border-[2.5px] border-[#2A1B12] px-4 py-3 text-base font-body font-bold text-[#2A1B12] bg-[#F6E9CC] focus:outline-none focus:ring-2 focus:ring-[#1F8A7A]"
            />
          </div>

          <div>
            <label className="text-xs font-mono font-bold text-[#5C4636] block mb-3">
              Coaching &amp; tactical philosophy
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {STYLES.map((s) => {
                const isActive = style === s.key;
                return (
                  <button
                    key={s.key}
                    type="button"
                    onClick={() => setStyle(s.key)}
                    className={`p-4 rounded-[14px] border-[2.5px] border-[#2A1B12] text-left transition-all flex flex-col justify-between gap-3 cursor-pointer ${
                      isActive
                        ? "bg-[#E39A1E] text-[#2A1B12] shadow-[4px_4px_0_#2A1B12]"
                        : "bg-[#F6E9CC] text-[#2A1B12] shadow-[3px_3px_0_#2A1B12] hover:bg-[#FBE7B0]"
                    }`}
                  >
                    <div className="flex items-center justify-between w-full gap-2">
                      <div className={`w-10 h-10 rounded-xl border-2 border-[#2A1B12] flex items-center justify-center ${isActive ? "bg-[#FDF6E3]" : "bg-[#F5C45A]"}`}>
                        <CustomIcon name={s.iconName} size={20} variant={isActive ? "moment" : "explain"} />
                      </div>
                      <Pill variant={isActive ? "teal" : "default"}>
                        {isActive ? "Selected" : "Select"}
                      </Pill>
                    </div>
                    <div>
                      <div className="font-display text-base text-[#2A1B12] mb-1">{s.label}</div>
                      <div className="text-xs font-body leading-snug text-[#2A1B12]">
                        {s.desc}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <StickerButton
            variant="teal"
            size="lg"
            className="w-full"
            disabled={!managerName.trim() || createCareer.isPending}
            onClick={() => createCareer.mutate()}
          >
            <span>{createCareer.isPending ? "Initializing career..." : "View franchise job offers"}</span>
            <LineIcon id="i-next" size={18} />
          </StickerButton>

          {createCareer.isError && (
            <p className="text-[#A02E1B] text-xs font-mono font-bold text-center">
              {(createCareer.error as Error).message}
            </p>
          )}
        </StickerCard>
      </motion.div>
    </div>
  );
}
