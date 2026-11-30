// Botões do boleto: abrir a página do Asaas (PDF + QR code Pix) e copiar
// a linha digitável pra colar no WhatsApp do paciente. Usado na tela de
// Vendas e nas parcelas da ficha do paciente.
"use client";

import { useState } from "react";
import { Copy, FileText } from "lucide-react";

export function BoletoActions({ url, barcode, compact }: { url: string; barcode?: string; compact?: boolean }) {
  const [copied, setCopied] = useState(false);
  const size = compact ? "text-[12px] px-2 py-1" : "text-xs px-2.5 py-1.5";
  return (
    <div className="flex flex-wrap gap-2">
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className={`inline-flex items-center gap-1.5 font-medium rounded-md bg-blue text-white hover:opacity-90 ${size}`}
      >
        <FileText size={13} /> Abrir boleto
      </a>
      <button
        type="button"
        onClick={async () => {
          await navigator.clipboard.writeText(barcode || url);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        }}
        className={`inline-flex items-center gap-1.5 font-medium rounded-md border border-line text-ink-muted hover:bg-surface ${size}`}
      >
        <Copy size={13} /> {copied ? "Copiado!" : barcode ? "Copiar linha digitável" : "Copiar link"}
      </button>
    </div>
  );
}
