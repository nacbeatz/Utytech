import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter } from "react-router";
import { ApiError } from "@/services/api.ts";
import { App } from "@/routes/app.tsx";
import "@/styles/index.css";

const qc = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: (n, e) => n < 2 && !(e instanceof ApiError && e.status >= 400 && e.status < 500), refetchOnWindowFocus: false } } });
// An ended session returns to the sign-in page instead of leaving stale records on screen.
qc.getQueryCache().subscribe((e) => { if (e.type === "updated" && e.action.type === "error" && e.query.queryKey[0] === "get" && (e.action.error as ApiError)?.status === 401) qc.setQueryData(["me"], null); });
createRoot(document.getElementById("root")!).render(<StrictMode><QueryClientProvider client={qc}><BrowserRouter><App /></BrowserRouter></QueryClientProvider></StrictMode>);
