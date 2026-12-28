import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { create } from "zustand";
import { can, type Permission } from "@utilitytech/shared/types";
import { api, ApiError, type User } from "@/services/api.ts";

export const useMe = () => useQuery({ queryKey: ["me"], queryFn: async () => { try { return (await api<{ user: User }>("/auth/me")).user; } catch (e) { if (e instanceof ApiError && e.status === 401) return null; throw e; } }, staleTime: 5 * 60_000 });
/** Hides controls the role cannot use. The API enforces the same table on every request. */
export const useCan = () => { const { data } = useMe(); return (p: Permission) => can(data?.role, p); };
export const useGet = <T,>(path: string | null) => useQuery({ queryKey: ["get", path], queryFn: () => api<T>(path!), enabled: !!path });
export function useAct<A, R = any>(fn: (a: A) => Promise<R>, onDone?: (r: R) => void) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: async (r) => { await qc.invalidateQueries({ queryKey: ["get"] }); onDone?.(r); } });
}
const stored = localStorage.getItem("ut-theme");
export const useTheme = create<{ light: boolean; toggle: () => void }>((set, get) => ({
  light: stored === "light",
  toggle: () => { const light = !get().light; localStorage.setItem("ut-theme", light ? "light" : "dark"); document.documentElement.classList.toggle("light", light); set({ light }); },
}));
document.documentElement.classList.toggle("light", stored === "light");
