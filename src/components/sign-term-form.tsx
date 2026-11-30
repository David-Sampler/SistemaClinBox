// Formulário de ASSINATURA do termo (lado do paciente): texto do termo,
// "li e concordo", 3 últimos dígitos do CPF e o quadro pra assinar com o
// dedo (ou mouse). Usado por src/app/assinar/[token]/page.tsx.
// O quadro é um <canvas> com Pointer Events — funciona igual com dedo,
// caneta de tablet e mouse.
"use client";

import { useEffect, useRef, useState } from "react";

export function SignTermForm({
  token,
  title,
  content,
  firstName,
  cpfRequired,
  tablet,
  logoDataUri,
}: {
  token: string;
  title: string;
  content: string;
  firstName: string;
  cpfRequired: boolean;
  tablet: boolean;
  logoDataUri: string | null;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [hasInk, setHasInk] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [cpfLast3, setCpfLast3] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  // Ajusta a resolução do canvas à tela (senão o traço sai borrado em
  // telas de alta densidade, como as de tablet e celular).
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ratio = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    canvas.width = rect.width * ratio;
    canvas.height = rect.height * ratio;
    const ctx = canvas.getContext("2d")!;
    ctx.scale(ratio, ratio);
    ctx.lineWidth = 2.6;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#1b2a35";
  }, [done]);

  function point(e: React.PointerEvent<HTMLCanvasElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function start(e: React.PointerEvent<HTMLCanvasElement>) {
    e.currentTarget.setPointerCapture(e.pointerId);
    drawing.current = true;
    const ctx = e.currentTarget.getContext("2d")!;
    const { x, y } = point(e);
    ctx.beginPath();
    ctx.moveTo(x, y);
  }

  function move(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawing.current) return;
    const ctx = e.currentTarget.getContext("2d")!;
    const { x, y } = point(e);
    ctx.lineTo(x, y);
    ctx.stroke();
    if (!hasInk) setHasInk(true);
  }

  function end() {
    drawing.current = false;
  }

  function clear() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.getContext("2d")!.clearRect(0, 0, canvas.width, canvas.height);
    setHasInk(false);
  }

  async function submit() {
    setError(null);
    if (!accepted) return setError("Marque que leu e concorda com o termo.");
    if (cpfRequired && cpfLast3.length !== 3) return setError("Informe os 3 últimos dígitos do seu CPF.");
    if (!hasInk) return setError("Faça sua assinatura no quadro.");
    setSending(true);
    const res = await fetch(`/api/assinar/${token}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accepted, cpfLast3, signature: canvasRef.current!.toDataURL("image/png") }),
    });
    setSending(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(typeof data.error === "string" ? data.error : "Não foi possível assinar. Tente de novo.");
      return;
    }
    setDone(true);
  }

  if (done) {
    return (
      <div className="mx-auto max-w-md rounded-2xl bg-white p-8 text-center shadow-sm">
        <p className="text-2xl">✓</p>
        <p className="mt-1 text-lg font-semibold text-[#1d5f86]">Termo assinado!</p>
        <p className="mt-2 text-[15px] text-[#55687a]">
          {tablet ? "Obrigado! Pode devolver o tablet à recepção." : "Obrigado! Já pode fechar esta página."}
        </p>
      </div>
    );
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_420px] lg:items-start">
      <article className="relative overflow-hidden rounded-2xl border border-[#d9e5ee] bg-white p-6 sm:p-8">
        {logoDataUri && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={logoDataUri}
            alt=""
            aria-hidden
            className="pointer-events-none absolute inset-0 m-auto w-[75%] select-none object-contain opacity-[0.06]"
          />
        )}
        <div className="relative">
          {firstName && <p className="mb-3 text-[17px]">Olá, <b>{firstName}</b>! Leia o termo e assine no final.</p>}
          <h1 className="text-2xl font-bold text-[#1d5f86]">{title}</h1>
          <p className="mt-4 whitespace-pre-wrap text-[17px] leading-relaxed text-[#2b3b47]">{content}</p>
        </div>
      </article>

      <aside className="space-y-4 lg:sticky lg:top-4">
        <label className="flex items-start gap-3 rounded-2xl border border-[#d9e5ee] bg-white p-4 text-[17px] leading-snug">
          <input
            type="checkbox"
            checked={accepted}
            onChange={(e) => setAccepted(e.target.checked)}
            className="mt-0.5 h-7 w-7 shrink-0 accent-[#1d5f86]"
          />
          <span>Li e entendi o termo e concordo com ele.</span>
        </label>

        {cpfRequired && (
          <label className="block rounded-2xl border border-[#d9e5ee] bg-white p-4 text-[15px]">
            Pra confirmar que é você: 3 últimos dígitos do CPF
            <input
              inputMode="numeric"
              autoComplete="off"
              maxLength={3}
              value={cpfLast3}
              onChange={(e) => setCpfLast3(e.target.value.replace(/\D/g, "").slice(0, 3))}
              className="mt-2 block h-12 w-32 rounded-xl border border-[#a9c9de] px-3 text-xl tracking-[0.3em]"
            />
          </label>
        )}

        <div className="rounded-2xl border border-[#d9e5ee] bg-white p-4">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[16px] font-semibold text-[#1d5f86]">Assine aqui com o dedo</span>
            <button
              type="button"
              onClick={clear}
              className="h-10 rounded-lg border border-[#c9d8e3] px-3 text-[15px] text-[#2b3b47]"
            >
              Limpar
            </button>
          </div>
          <canvas
            ref={canvasRef}
            onPointerDown={start}
            onPointerMove={move}
            onPointerUp={end}
            onPointerCancel={end}
            aria-label="Quadro de assinatura"
            className="h-52 w-full touch-none rounded-xl border-2 border-dashed border-[#a9c9de] bg-[#f7fbfd]"
          />
        </div>

        {error && <p className="text-[15px] font-medium text-[#b3261e]">{error}</p>}

        <button
          type="button"
          onClick={submit}
          disabled={sending}
          className="h-16 w-full rounded-2xl bg-[#1d5f86] text-lg font-bold text-white disabled:opacity-60"
        >
          {sending ? "Enviando..." : "Confirmar assinatura"}
        </button>
        <p className="text-center text-[13px] text-[#55687a]">Registramos data, hora e o endereço de internet (IP) desta assinatura.</p>
      </aside>
    </div>
  );
}
