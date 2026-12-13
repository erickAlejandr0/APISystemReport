"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import type { ProvinciaFeature } from "@/lib/types";

type Props = {
  provincias: ProvinciaFeature[];
  seleccion: string | null;
  codigoUsuario: string | null;
  conteos?: Record<string, number>; // reportes visibles por nombre de provincia
  onElegir: (codigo: string | null) => void;
};

export default function ProvinciaSelector({ provincias, seleccion, codigoUsuario, conteos = {}, onElegir }: Props) {
  const [abierto, setAbierto] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const actual = provincias.find((p) => p.properties.codigo === seleccion);

  useEffect(() => {
    if (!abierto) return;
    const fuera = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setAbierto(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setAbierto(false);
    document.addEventListener("pointerdown", fuera);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", fuera);
      document.removeEventListener("keydown", esc);
    };
  }, [abierto]);

  const ordenadas = [...provincias].sort((a, b) => a.properties.nombre.localeCompare(b.properties.nombre, "es"));
  const elegir = (c: string | null) => { onElegir(c); setAbierto(false); };

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        className="vidrio btn flex items-center gap-2 px-4 py-2.5 text-sm"
        aria-haspopup="listbox"
        aria-expanded={abierto}
        onClick={() => setAbierto((v) => !v)}
      >
        <span aria-hidden>🗺️</span>
        <span className="max-w-[10rem] truncate">{actual?.properties.nombre ?? "Todo Panamá"}</span>
        <motion.span animate={{ rotate: abierto ? 180 : 0 }} aria-hidden>▾</motion.span>
      </button>

      <AnimatePresence>
        {abierto && (
          <motion.ul
            role="listbox"
            aria-label="Provincia"
            initial={{ opacity: 0, y: -8, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.97 }}
            transition={{ type: "spring", stiffness: 480, damping: 34 }}
            className="vidrio absolute left-0 top-full z-30 mt-2 max-h-[60vh] w-64 overflow-auto rounded-2xl p-1.5"
            style={{ transformOrigin: "top left" }}
          >
            <Item activo={!seleccion} onClick={() => elegir(null)}>Todo Panamá</Item>
            {ordenadas.map((p) => (
              <Item key={p.properties.codigo} activo={p.properties.codigo === seleccion} onClick={() => elegir(p.properties.codigo)}>
                <span className="flex items-center justify-between gap-2">
                  {p.properties.nombre}
                  <span className="flex items-center gap-2">
                    {p.properties.codigo === codigoUsuario && <span className="text-xs text-blue-600">📍 Tú</span>}
                    {(conteos[p.properties.nombre] ?? 0) > 0 && (
                      <span className="rounded-full bg-slate-200/80 px-2 py-0.5 text-xs font-semibold text-slate-700" title="Reportes vigentes">
                        {conteos[p.properties.nombre]}
                      </span>
                    )}
                  </span>
                </span>
              </Item>
            ))}
          </motion.ul>
        )}
      </AnimatePresence>
    </div>
  );
}

function Item({ activo, onClick, children }: { activo: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <li role="option" aria-selected={activo}>
      <button
        type="button"
        onClick={onClick}
        className={`w-full rounded-xl px-3 py-2 text-left text-sm transition-colors hover:bg-indigo-50 ${activo ? "bg-indigo-100 font-semibold text-indigo-700" : ""}`}
      >
        {children}
      </button>
    </li>
  );
}
