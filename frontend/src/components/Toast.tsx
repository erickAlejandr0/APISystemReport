"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect } from "react";

export type Aviso = { tipo: "ok" | "error" | "info"; texto: string; id: number };

export default function Toast({ aviso, onCerrar }: { aviso: Aviso | null; onCerrar: () => void }) {
  useEffect(() => {
    if (!aviso) return;
    const t = setTimeout(onCerrar, 4500);
    return () => clearTimeout(t);
  }, [aviso, onCerrar]);

  const color = { ok: "bg-emerald-600", error: "bg-rose-600", info: "bg-slate-800" };
  return (
    <div className="pointer-events-none fixed inset-x-0 top-20 z-50 flex justify-center px-4" role="status" aria-live="polite">
      <AnimatePresence>
        {aviso && (
          <motion.div
            key={aviso.id}
            initial={{ opacity: 0, y: -16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ type: "spring", stiffness: 420, damping: 30 }}
            className={`pointer-events-auto max-w-md rounded-2xl px-4 py-3 text-sm font-medium text-white shadow-xl ${color[aviso.tipo]}`}
          >
            {aviso.texto}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
