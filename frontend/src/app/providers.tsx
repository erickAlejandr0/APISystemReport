"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MotionConfig } from "motion/react";
import { useState, type ReactNode } from "react";
import { SesionProvider } from "@/lib/session";

export default function Providers({ children }: { children: ReactNode }) {
  const [qc] = useState(() => new QueryClient({ defaultOptions: { queries: { staleTime: 10 * 60_000, retry: 1, refetchOnWindowFocus: false } } }));
  return (
    <QueryClientProvider client={qc}>
      {/* Respeta "reducir movimiento" del sistema */}
      <MotionConfig reducedMotion="user">
        <SesionProvider>{children}</SesionProvider>
      </MotionConfig>
    </QueryClientProvider>
  );
}
