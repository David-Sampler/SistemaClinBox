// Botão que alterna entre os três temas visuais do sistema: "Dark"
// (padrão, navy escuro #162936) → "Clínica Clara" (único tema claro,
// fundo branco, destaque verde) → "Verde Noturno" (verde escuro
// saturado) → volta pro início.
// A escolha fica salva no navegador (localStorage) — cada pessoa da
// equipe pode usar o tema que preferir, sem afetar as outras.
"use client";

import { useState } from "react";
import { Check, Palette } from "lucide-react";

type PaletteName = "saude" | "clinic" | "green";

const STORAGE_KEY = "clinbox-palette";

// Ordem do ciclo: cada clique avança pra próxima da lista.
const ORDER: PaletteName[] = ["saude", "clinic", "green"];

const paletteLabels: Record<PaletteName, string> = {
  saude: "Tema: Dark",
  clinic: "Tema: Clínica clara",
  green: "Tema: Verde limão",
};

const paletteTokens: Record<PaletteName, Record<string, string>> = {
  saude: {
    "--porcelain": "#0a151c",
    "--page-bg-top": "#16262f",
    "--page-bg-bottom": "#0a141a",
    "--surface": "#162936",
    "--surface-soft": "#1c313f",
    "--ink": "#eef3f6",
    "--ink-muted": "#9db0bb",
    "--ink-faint": "#677b86",
    "--line": "#25404f",
  },
  clinic: {
    "--porcelain": "#f3f1fb",
    "--page-bg-top": "#ffffff",
    "--page-bg-bottom": "#f1eefa",
    "--surface": "#ffffff",
    "--surface-soft": "#f4f1fb",
    "--ink": "#221c3b",
    "--ink-muted": "#8886a1",
    "--ink-faint": "#b7b4c9",
    "--line": "#ebe7f7",
  },
  green: {
    "--porcelain": "#0b0b0d",
    "--page-bg-top": "#121214",
    "--page-bg-bottom": "#0b0b0d",
    "--surface": "#19191c",
    "--surface-soft": "#222226",
    "--ink": "#f5f5f3",
    "--ink-muted": "#a8a8ae",
    "--ink-faint": "#6e6e74",
    "--line": "#2c2c31",
  },
};

function applyPalette(next: PaletteName) {
  const root = document.documentElement;
  const body = document.body;

  const tokens = paletteTokens[next];
  Object.entries(tokens).forEach(([name, value]) => {
    root.style.setProperty(name, value);
  });

  if (next === "saude") {
    root.removeAttribute("data-palette");
    body.style.background = "linear-gradient(180deg, #16262f 0%, #0a141a 100%)";
    body.style.backgroundColor = "#0a141a";
    body.style.color = tokens["--ink"];
    return;
  }

  root.setAttribute("data-palette", next);
  body.style.background = `linear-gradient(180deg, ${tokens["--page-bg-top"]} 0%, ${tokens["--page-bg-bottom"]} 100%)`;
  body.style.backgroundColor = tokens["--porcelain"];
  body.style.color = tokens["--ink"];
}

// Amostra de cor de cada tema (fundo + destaque), mostrada no menu.
const paletteSwatch: Record<PaletteName, { bg: string; accent: string }> = {
  saude: { bg: "#162936", accent: "#3f87a6" },
  clinic: { bg: "#ffffff", accent: "#6d45dd" },
  green: { bg: "#19191c", accent: "#c6f135" },
};

// Botão abre um menu com os temas: a pessoa CLICA no que quer e ele fica
// (antes cada clique pulava pro próximo, e quem passava do desejado
// voltava pro primeiro).
export function ThemeToggle() {
  const [open, setOpen] = useState(false);
  const [palette, setPalette] = useState<PaletteName>(() => {
    if (typeof window === "undefined") return "saude";

    const stored = localStorage.getItem(STORAGE_KEY) as PaletteName | null;
    const initial = stored && ORDER.includes(stored) ? stored : "saude";
    applyPalette(initial);
    return initial;
  });

  function choose(next: PaletteName) {
    setPalette(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {}
    applyPalette(next);
    setOpen(false);
  }

  return (
    <span className="relative inline-flex">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        aria-expanded={open}
        aria-haspopup="menu"
        className="group relative w-9 h-9 shrink-0 rounded-lg flex items-center justify-center text-sidebar-text-muted hover:bg-sidebar-hover hover:text-sidebar-text transition-colors"
        aria-label={`${paletteLabels[palette]} · escolher`}
      >
        <Palette size={17} />
        {!open && (
          <span className="pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 mb-2 whitespace-nowrap rounded-md bg-ink px-2.5 py-1.5 text-xs font-medium text-porcelain opacity-0 scale-95 transition-all group-hover:opacity-100 group-hover:scale-100 z-50 hidden md:block">
            Escolher tema
          </span>
        )}
      </button>

      {open && (
        <>
          <button
            type="button"
            aria-label="Fechar"
            className="fixed inset-0 z-40 cursor-default"
            onClick={(e) => {
              e.stopPropagation();
              setOpen(false);
            }}
          />
          <div
            role="menu"
            className="absolute bottom-full left-0 z-50 mb-2 w-56 rounded-2xl border border-line bg-surface p-1.5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="px-3 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-muted">Tema</p>
            {ORDER.map((name) => {
              const active = name === palette;
              return (
                <button
                  key={name}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  onClick={() => choose(name)}
                  className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[15px] transition-colors ${
                    active ? "bg-surface-soft font-semibold text-ink" : "text-ink hover:bg-surface-soft"
                  }`}
                >
                  <span
                    className="relative h-6 w-6 shrink-0 overflow-hidden rounded-full border border-line"
                    style={{ background: paletteSwatch[name].bg }}
                  >
                    <span
                      className="absolute bottom-0 right-0 h-3 w-3 rounded-tl-full"
                      style={{ background: paletteSwatch[name].accent }}
                    />
                  </span>
                  <span className="flex-1">{paletteLabels[name].replace("Tema: ", "")}</span>
                  {active && <Check size={16} className="text-ink-muted" />}
                </button>
              );
            })}
          </div>
        </>
      )}
    </span>
  );
}
