"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../lib/api";
import { autoRestoreCareer } from "../../lib/autoSave";
import { useCareerStore } from "../../stores/useCareerStore";
import { StickerButton } from "../ui/StickerButton";

interface AuthUser {
  id: string;
  email: string | null;
  name: string | null;
  avatarUrl: string | null;
}

interface CloudCareerSummary {
  id: string;
  managerName: string;
  franchiseId: string | null;
  franchiseName: string | null;
  currentSeason: number;
  phase: string;
  revision: number;
  updatedAt: string;
}

export function CloudAccountControl({ compact = false }: { compact?: boolean }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { careerId, setCareer, setFranchise } = useCareerStore();

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const { data: authData, isLoading: authLoading, refetch: refetchAuth } = useQuery({
    queryKey: ["cloud-auth-me"],
    queryFn: () => api.get<{ configured: boolean; user: AuthUser | null }>("/auth/me"),
    staleTime: 60_000,
    retry: false,
  });

  const user = authData?.user ?? null;
  const configured = authData?.configured ?? false;

  const {
    data: cloudData,
    isLoading: cloudLoading,
    refetch: refetchCloud,
  } = useQuery({
    queryKey: ["cloud-careers", user?.id],
    queryFn: () => api.get<{ careers: CloudCareerSummary[] }>("/cloud/careers"),
    enabled: Boolean(user && isModalOpen),
    staleTime: 10_000,
  });

  const handleGoogleLogin = async () => {
    setErrorMsg(null);
    setStatusMsg(null);
    setBusyId("google");
    try {
      const nextPath = typeof window !== "undefined" ? window.location.pathname : "/";
      const res = await api.post<{ url: string }>("/auth/google", { next: nextPath });
      if (res?.url) {
        window.location.assign(res.url);
      } else {
        setErrorMsg("Could not start Google sign-in.");
      }
    } catch (err: any) {
      setErrorMsg(err?.message || "Google sign-in is not available yet.");
    } finally {
      setBusyId(null);
    }
  };

  const handleSignOut = async () => {
    setErrorMsg(null);
    setStatusMsg(null);
    setBusyId("signout");
    try {
      await api.post("/auth/signout", {});
      await refetchAuth();
      queryClient.removeQueries({ queryKey: ["cloud-careers"] });
      setStatusMsg("Signed out.");
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed to sign out.");
    } finally {
      setBusyId(null);
    }
  };

  const handleSyncCurrent = async () => {
    if (!careerId) return;
    setErrorMsg(null);
    setStatusMsg(null);
    setBusyId("sync");
    try {
      try {
        await api.post("/cloud/sync", { careerId });
      } catch {
        const restored = await autoRestoreCareer(careerId);
        if (!restored) throw new Error("No active local career found to sync.");
        await api.post("/cloud/sync", { careerId });
      }
      await refetchCloud();
      setStatusMsg("Career synced to your Google cloud vault.");
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed to sync current career.");
    } finally {
      setBusyId(null);
    }
  };

  const handleResumeCareer = async (targetCareerId: string) => {
    setErrorMsg(null);
    setStatusMsg(null);
    setBusyId(targetCareerId);
    try {
      const res = await api.post<{
        career: { id: string; managerName: string; currentFranchiseId: string | null } | null;
        summary: CloudCareerSummary;
      }>("/cloud/resume", { careerId: targetCareerId });

      const resumedName = res.career?.managerName || res.summary.managerName || "Manager";
      const resumedFranchise = res.career?.currentFranchiseId ?? res.summary.franchiseId ?? null;
      setCareer(targetCareerId, resumedName);
      setFranchise(resumedFranchise);
      await queryClient.invalidateQueries();
      setIsModalOpen(false);
      router.push("/");
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed to resume cloud career.");
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteCareer = async (targetCareerId: string) => {
    setErrorMsg(null);
    setStatusMsg(null);
    setBusyId(`del:${targetCareerId}`);
    try {
      await api.post("/cloud/delete", { careerId: targetCareerId });
      await refetchCloud();
      setStatusMsg("Cloud save deleted.");
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed to delete cloud save.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <StickerButton
        variant="secondary"
        size="sm"
        onClick={() => {
          setErrorMsg(null);
          setStatusMsg(null);
          setIsModalOpen(true);
        }}
        className="border-2 border-[#2A1B12] bg-[#FDF6E3] text-[#2A1B12] shadow-[2px_2px_0_#D9482B]"
      >
        {authLoading ? (
          <span>{compact ? "Login" : "Login / Sign up"}</span>
        ) : user ? (
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[#1F8A7A] inline-block" />
            <span className="truncate max-w-[110px]">
              {compact ? "Cloud" : user.name || user.email || "Cloud saves"}
            </span>
          </span>
        ) : (
          <span>{compact ? "Login / Sign up" : "Login / Sign up"}</span>
        )}
      </StickerButton>

      {isModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#2A1B12]/75 backdrop-blur-sm font-mono text-[#2A1B12]"
          onClick={() => setIsModalOpen(false)}
        >
          <div
            className="w-full max-w-lg bg-[#FDF6E3] border-[3px] border-[#2A1B12] rounded-[20px] shadow-[6px_6px_0_#2A1B12] overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 bg-[#2A1B12] text-[#FDF6E3] border-b-[3px] border-[#D9482B]">
              <div>
                <h2 className="font-display text-lg uppercase tracking-wide text-[#F5C45A]">
                  Cloud Career Vault
                </h2>
                <p className="text-[11px] text-[#EAD7AA]">
                  Private per-account saves &bull; Resume on any device
                </p>
              </div>
              <button
                onClick={() => setIsModalOpen(false)}
                aria-label="Close"
                className="w-8 h-8 rounded-lg bg-[#FDF6E3] text-[#2A1B12] border-2 border-[#2A1B12] font-black text-base hover:bg-[#F5C45A]"
              >
                &times;
              </button>
            </div>

            <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
              {!configured ? (
                <div className="p-4 rounded-xl bg-[#F6E9CC] border-2 border-[#2A1B12] text-xs space-y-2">
                  <p className="font-bold text-[#A02E1B]">Supabase cloud sync is not configured yet.</p>
                  <p className="text-[#5C4636] font-body">
                    Add server-only <code className="bg-[#FDF6E3] px-1 rounded">SUPABASE_URL</code> and{" "}
                    <code className="bg-[#FDF6E3] px-1 rounded">SUPABASE_ANON_KEY</code> in your environment
                    and run the SQL migration to enable Google sign-in.
                  </p>
                </div>
              ) : !user ? (
                <div className="space-y-4 text-center py-2">
                  <p className="text-sm font-body text-[#5C4636]">
                    Sign in with Google to back up your franchise career privately and pick up right where you left off from any browser or device.
                  </p>
                  <button
                    onClick={handleGoogleLogin}
                    disabled={busyId === "google"}
                    className="w-full py-3 px-4 rounded-xl bg-[#0F5550] hover:bg-[#136B65] text-[#FDF6E3] font-display uppercase tracking-wide text-sm border-[2.5px] border-[#2A1B12] shadow-[3px_3px_0_#2A1B12] disabled:opacity-60 transition-all"
                  >
                    {busyId === "google" ? "Redirecting to Google..." : "Continue with Google"}
                  </button>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-2 p-3 rounded-xl bg-[#F6E9CC] border-2 border-[#2A1B12]">
                    <div className="min-w-0">
                      <p className="text-xs font-bold truncate">{user.name || "Signed-in Coach"}</p>
                      <p className="text-[11px] text-[#5C4636] truncate">{user.email}</p>
                    </div>
                    <button
                      onClick={handleSignOut}
                      disabled={busyId === "signout"}
                      className="px-3 py-1.5 rounded-lg bg-[#FDF6E3] hover:bg-[#F5C45A] text-xs font-bold border-2 border-[#2A1B12] shrink-0"
                    >
                      Sign out
                    </button>
                  </div>

                  {careerId && (
                    <button
                      onClick={handleSyncCurrent}
                      disabled={busyId === "sync"}
                      className="w-full py-2.5 px-4 rounded-xl bg-[#F5C45A] hover:bg-[#E39A1E] text-[#2A1B12] font-bold text-xs uppercase border-2 border-[#2A1B12] shadow-[2px_2px_0_#2A1B12] disabled:opacity-60"
                    >
                      {busyId === "sync" ? "Syncing..." : "Sync current career to cloud"}
                    </button>
                  )}

                  <div className="space-y-2">
                    <h3 className="text-xs font-bold uppercase text-[#5C4636]">Your Saved Careers</h3>
                    {cloudLoading ? (
                      <p className="text-xs text-[#5C4636]">Loading cloud saves...</p>
                    ) : !cloudData?.careers?.length ? (
                      <p className="text-xs text-[#5C4636] p-3 rounded-xl bg-[#F6E9CC]/60 border border-[#2A1B12]/30">
                        No cloud careers saved yet. Start a career or sync your current one above.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {cloudData.careers.map((item) => (
                          <div
                            key={item.id}
                            className="p-3 rounded-xl bg-[#F6E9CC] border-2 border-[#2A1B12] flex items-center justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <p className="text-sm font-bold truncate">
                                {item.managerName}
                                {item.id === careerId ? " (Active)" : ""}
                              </p>
                              <p className="text-[11px] text-[#5C4636] truncate">
                                {item.franchiseName || "Free Agent"} &bull; Season {item.currentSeason} &bull; {item.phase}
                              </p>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                onClick={() => handleResumeCareer(item.id)}
                                disabled={busyId === item.id}
                                className="px-3 py-1.5 rounded-lg bg-[#0F5550] text-[#FDF6E3] text-xs font-bold border-2 border-[#2A1B12] disabled:opacity-60"
                              >
                                {busyId === item.id ? "..." : "Resume"}
                              </button>
                              <button
                                onClick={() => handleDeleteCareer(item.id)}
                                disabled={busyId === `del:${item.id}`}
                                className="px-2 py-1.5 rounded-lg bg-[#FBE0D4] text-[#A02E1B] text-xs font-bold border-2 border-[#2A1B12] disabled:opacity-60"
                                title="Delete cloud save"
                              >
                                &times;
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {statusMsg && (
                <div className="p-2.5 rounded-lg bg-[#E4F4EE] border-2 border-[#0F5550] text-xs font-bold text-[#0F5550]">
                  {statusMsg}
                </div>
              )}
              {errorMsg && (
                <div className="p-2.5 rounded-lg bg-[#FBE0D4] border-2 border-[#A02E1B] text-xs font-bold text-[#A02E1B]">
                  {errorMsg}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
