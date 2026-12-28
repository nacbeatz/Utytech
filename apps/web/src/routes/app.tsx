import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { CircuitBoard, DoorOpen, FileText, Home, LogOut, MapPin, Menu, Moon, Search, Settings, Share2, Sun, Upload, Wrench, type LucideIcon } from "lucide-react";
import { useForm } from "react-hook-form";
import { NavLink, Outlet, Route, Routes, useLocation } from "react-router";
import { changePasswordSchema, loginSchema } from "@utilitytech/shared/schemas";
import type { Permission } from "@utilitytech/shared/types";
import { post } from "@/services/api.ts";
import { useAct, useCan, useMe, useTheme } from "@/hooks/index.ts";
import { Button, Card, cn, Drawer, Empty, ErrorNote, Field, Input, Loading, More } from "@/components/ui.tsx";
import { AdminPage } from "@/features/admin.tsx";
import { DocumentsPage } from "@/features/documents.tsx";
import { DirectoryPage, EquipmentPage } from "@/features/equipment.tsx";
import { CircuitsPage, DashboardPage, FaultsPage, SearchPage } from "@/features/home.tsx";
import { ImportsPage } from "@/features/imports.tsx";
import { LocationsPage } from "@/features/locations.tsx";
import { RoomsPage } from "@/features/rooms.tsx";
import { NetworkPage } from "@/features/network.tsx";

const NAV: [string, string, LucideIcon, Permission?][] = [["/", "Dashboard", Home], ["/equipment", "Equipment", Search], ["/locations", "Locations", MapPin], ["/rooms", "Zones & Rooms", DoorOpen], ["/network", "Network", Share2], ["/faults", "Faults", Wrench], ["/documents", "Documents", FileText], ["/circuits", "Circuits", CircuitBoard], ["/imports", "Imports", Upload, "imports:read"], ["/admin", "Administration", Settings, "users:manage"]];
const Links = ({ onGo }: { onGo?: () => void }) => { const can = useCan(); return <ul className="space-y-1">{NAV.filter(([, , , p]) => !p || can(p)).map(([to, label, Icon]) => <li key={to}><NavLink to={to} end={to === "/"} onClick={onGo} className={({ isActive }) => cn("flex min-h-11 items-center gap-3 rounded-md px-3 text-sm font-medium text-muted hover:bg-raised hover:text-text", isActive && "bg-raised text-text")}><Icon aria-hidden className="size-5" />{label}</NavLink></li>)}</ul>; };

function Account() {
  const { data: me } = useMe(), qc = useQueryClient(), { light, toggle } = useTheme(), form = useForm({ resolver: zodResolver(changePasswordSchema) as any, defaultValues: { currentPassword: "", newPassword: "" } });
  const out = useAct(() => post("/auth/logout"), () => { qc.clear(); location.assign("/"); }), change = useAct((v: any) => post("/auth/change-password", v), () => form.reset());
  return <div className="space-y-3 border-t pt-4 text-sm"><p><span className="block font-medium">{me?.name}</span><span className="capitalize text-muted">{me?.role}</span></p>
    <More title="Change password"><form className="space-y-3" onSubmit={form.handleSubmit((v) => change.mutate(v))} noValidate><Field label="Current password"><Input type="password" autoComplete="current-password" {...form.register("currentPassword")} /></Field><Field label="New password" error={form.formState.errors.newPassword?.message}><Input type="password" autoComplete="new-password" {...form.register("newPassword")} /></Field><ErrorNote error={change.error} />{change.isSuccess && <p role="status" className="text-ok-text">Password changed. Other sessions were signed out.</p>}<Button type="submit" size="sm">Change password</Button></form></More>
    <div className="flex flex-wrap gap-2"><Button size="sm" onClick={toggle}>{light ? <Moon /> : <Sun />}{light ? "Dark mode" : "Light mode"}</Button><Button size="sm" onClick={() => out.mutate(undefined)}><LogOut />Sign out</Button></div></div>;
}
const Brand = () => <span className="flex items-center gap-2 text-lg font-semibold tracking-tight"><img src="/icon.svg" alt="" className="size-8" />UtilityTech</span>;

function Shell() {
  const [menu, setMenu] = useState(false), { pathname } = useLocation();
  return (
    <div className="lg:grid lg:min-h-dvh lg:grid-cols-[15rem_1fr]">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-card focus:p-3">Skip to content</a>
      <aside className="sticky top-0 hidden h-dvh flex-col justify-between gap-6 overflow-y-auto border-r p-4 lg:flex"><div className="space-y-6"><Brand /><nav aria-label="Main"><Links /></nav></div><Account /></aside>
      <div className="min-w-0">
        <header className="sticky top-0 z-30 flex items-center justify-between border-b bg-bg px-4 py-2 lg:hidden"><Brand /><Button variant="outline" aria-label="Open menu" className="px-3" onClick={() => setMenu(true)}><Menu /></Button></header>
        <main id="main" key={pathname} className="w-full px-3 py-5 sm:px-6 lg:py-8"><Outlet /></main>
        <footer className="px-3 pb-8 text-xs text-muted sm:px-6">Documented reference data. UtilityTech is not connected to any control system and does not show live states.</footer>
      </div>
      <Drawer open={menu} onClose={() => setMenu(false)} title="Menu"><nav aria-label="Main"><Links onGo={() => setMenu(false)} /></nav><Account /></Drawer>
    </div>
  );
}

function Login() {
  const form = useForm({ resolver: zodResolver(loginSchema), defaultValues: { username: "", password: "" } }), qc = useQueryClient(), go = useAct((v: any) => post("/auth/login", v), () => void qc.invalidateQueries());
  const e = form.formState.errors;
  return <main className="grid min-h-dvh place-items-center p-4"><Card className="w-full max-w-sm p-6"><Brand /><h1 className="mb-4 mt-5 text-xl font-semibold">Sign in</h1><form className="space-y-4" noValidate onSubmit={form.handleSubmit((v) => go.mutate(v))}><Field label="Username" error={e.username && "Enter your username"}><Input autoComplete="username" autoCapitalize="none" spellCheck={false} {...form.register("username")} /></Field><Field label="Password" error={e.password && "Enter your password"}><Input type="password" autoComplete="current-password" {...form.register("password")} /></Field><ErrorNote error={go.error} /><Button type="submit" variant="primary" className="w-full" disabled={go.isPending}>Sign in</Button></form><p className="mt-4 text-xs text-muted">Accounts are created by an administrator.</p></Card></main>;
}
const Guard = ({ need, children }: { need: Permission; children: React.ReactNode }) => useCan()(need) ? children : <Empty>Your role does not include this page. Ask an administrator if you need it.</Empty>;

export function App() {
  const me = useMe();
  if (me.isLoading) return <Loading />;
  if (me.error) return <main className="mx-auto max-w-md p-4"><ErrorNote error={me.error} /></main>;
  if (!me.data) return <Login />;
  return <Routes><Route element={<Shell />}><Route index element={<DashboardPage />} /><Route path="search" element={<SearchPage />} /><Route path="equipment" element={<DirectoryPage />} /><Route path="equipment/:id" element={<EquipmentPage />} /><Route path="locations" element={<LocationsPage />} /><Route path="rooms" element={<RoomsPage />} /><Route path="network" element={<NetworkPage />} /><Route path="faults" element={<FaultsPage />} /><Route path="documents" element={<DocumentsPage />} /><Route path="circuits" element={<CircuitsPage />} /><Route path="imports" element={<Guard need="imports:read"><ImportsPage /></Guard>} /><Route path="admin" element={<Guard need="users:manage"><AdminPage /></Guard>} /><Route path="*" element={<Empty>This page does not exist. Use the menu to continue.</Empty>} /></Route></Routes>;
}
