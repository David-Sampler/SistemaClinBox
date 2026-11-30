// Página de IMPRESSÃO de um documento clínico (atestado, laudo,
// comparecimento ou receita). Fica FORA do grupo "(dashboard)" de
// propósito — não tem barra lateral nem topo, só o papel em si, do
// jeito que sai impresso ou salvo em PDF (Ctrl+P / botão Imprimir).
//
// O visual é um papel timbrado de verdade: barra de marca no topo,
// selo do tipo de documento (cor e ícone mudam conforme atestado/
// laudo/receita/comparecimento — mesma paleta usada na lista da aba
// "Atestados e receitas", pra ficar reconhecível), dados do paciente
// numa caixa própria, e um rodapé de autenticidade abaixo da assinatura.
import { notFound } from "next/navigation";
import { CalendarCheck, ClipboardCheck, FileSearch, FileSignature, Pill } from "lucide-react";
import { readBlobBuffer } from "@/lib/blob";
import { connectDB } from "@/lib/db";
import { ClinicDocument, IPrescriptionItem } from "@/models/ClinicDocument";
import { getClinicBranding } from "@/lib/clinic-branding";
import { PrintButton } from "@/components/print-button";
import { ClinicLetterhead, ClinicWatermark } from "@/components/clinic-letterhead";

type Props = { params: Promise<{ id: string }> };

const TYPE_TITLES: Record<string, string> = {
  atestado: "Atestado Odontológico",
  laudo: "Laudo Odontológico",
  presenca: "Declaração de Comparecimento",
  receita: "Receituário",
  termo: "Termo",
};

// Mesma paleta de cores da lista de documentos (src/components/clinic-documents.tsx),
// só que em tom sólido — pra combinar visualmente na hora de imprimir.
const TYPE_ACCENT: Record<string, { badge: string; icon: React.ElementType }> = {
  atestado: { badge: "bg-warning-soft text-warning border-warning/20", icon: ClipboardCheck },
  laudo: { badge: "bg-tooth-plum-soft text-tooth-plum border-tooth-plum/20", icon: FileSearch },
  presenca: { badge: "bg-blue-soft text-blue-strong border-blue/20", icon: CalendarCheck },
  receita: { badge: "bg-success-soft text-success border-success/20", icon: Pill },
  termo: { badge: "bg-blue-soft text-blue-strong border-blue/20", icon: FileSignature },
};

export default async function PrintDocumentPage({ params }: Props) {
  const { id } = await params;
  await connectDB();

  const branding = await getClinicBranding();

  const doc = await ClinicDocument.findById(id)
    .populate("patient", "name cpf")
    .populate("dentist", "name cro")
    .lean();

  if (!doc) notFound();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const patient = doc.patient as any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const dentist = doc.dentist as any;
  const items = (doc.items ?? []) as IPrescriptionItem[];
  const accent = TYPE_ACCENT[doc.type] ?? TYPE_ACCENT.laudo;
  const TypeIcon = accent.icon;
  const issuedAt = new Date(doc.issuedAt);
  const isTerm = doc.type === "termo";
  const title = isTerm ? doc.title ?? "Termo" : TYPE_TITLES[doc.type];
  // Termo assinado: a imagem da assinatura vem do Blob (privado) e entra
  // embutida, igual à logo.
  const sig = isTerm ? doc.signature : undefined;
  let signatureDataUri: string | null = null;
  if (sig?.blobUrl) {
    const buf = await readBlobBuffer(sig.blobUrl);
    if (buf) signatureDataUri = `data:image/png;base64,${buf.toString("base64")}`;
  }

  return (
    <div className="min-h-screen bg-porcelain print:bg-white flex flex-col items-center py-10 print:py-0">
      <PrintButton />

      <div className="print-doc relative w-full max-w-[210mm] bg-white shadow-lg print:shadow-none rounded-lg print:rounded-none text-ink overflow-hidden">
        {/* Barra de marca — identidade fixa do papel, em qualquer tipo de documento */}
        <div className="h-2.5 bg-gradient-to-r from-[#1f6fb0] to-[#00203f] print:h-2" />

        <div className="p-10 sm:p-14 print:p-[18mm] print:pt-[10mm] relative">
          <ClinicWatermark logoDataUri={branding.logoDataUri} />

          <div className="relative z-10">
          {/* Cabeçalho: logo + nome da clínica */}
          <ClinicLetterhead name={branding.name} logoDataUri={branding.logoDataUri} />

          {/* Selo do tipo de documento + título */}
          <div className="flex flex-col items-center text-center gap-2.5 mb-6">
            <span className={`inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1 rounded-full border ${accent.badge}`}>
              <TypeIcon size={13} />
              {isTerm ? "Termo" : TYPE_TITLES[doc.type]}
            </span>
            <h1 className={`font-display font-semibold tracking-wide ${isTerm ? "text-xl" : "text-2xl uppercase"}`}>{title}</h1>
          </div>

          {/* Dados do paciente numa caixa própria, em vez de uma frase corrida */}
          <div className="bg-surface-soft rounded-xl px-5 py-3.5 mb-6">
            <p className="text-[10px] text-ink-faint uppercase tracking-wide">Paciente</p>
            <p className="font-medium text-ink">{patient?.name ?? "—"}</p>
            {patient?.cpf && <p className="text-xs text-ink-muted mt-0.5">CPF {patient.cpf}</p>}
          </div>

          {/* Corpo do documento */}
          <div>
            {doc.type === "receita" ? (
              items.length === 0 ? (
                <p className="text-sm text-ink-muted">Nenhum medicamento informado.</p>
              ) : (
                <>
                  <ol className="space-y-5">
                    {items.map((it, i) => (
                      <li key={i} className="flex gap-3 leading-relaxed">
                        <span className="font-display font-semibold text-blue-strong shrink-0">{i + 1}.</span>
                        <div>
                          <span className="font-medium">{it.medication}</span>
                          {it.dosage ? <span className="text-ink-muted"> — {it.dosage}</span> : ""}
                          {it.instructions && <p className="text-sm text-ink-muted mt-0.5">{it.instructions}</p>}
                        </div>
                      </li>
                    ))}
                  </ol>
                  {doc.cid && <p className="text-sm text-ink-muted mt-5">CID: {doc.cid}.</p>}
                </>
              )
            ) : (
              <div className="space-y-4">
                <p className="leading-loose whitespace-pre-wrap">{doc.content}</p>
                {doc.type === "atestado" && (doc.daysOff || doc.cid) && (
                  <p className="leading-relaxed font-medium">
                    {doc.daysOff ? `Período de afastamento: ${doc.daysOff} dia${doc.daysOff > 1 ? "s" : ""}. ` : ""}
                    {doc.cid ? `CID: ${doc.cid}.` : ""}
                  </p>
                )}
                {doc.type === "presenca" && doc.visitDate && (
                  <p className="leading-relaxed font-medium">
                    Data/hora do atendimento: {new Date(doc.visitDate).toLocaleString("pt-BR")}
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Assinatura do PACIENTE (termo) */}
          {isTerm && (
            <div className="pt-10 print:pt-8 text-center">
              <p className="text-sm text-ink-muted mb-2">
                {(sig ? new Date(sig.signedAt) : issuedAt).toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric" })}
              </p>
              {signatureDataUri ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={signatureDataUri} alt="Assinatura do paciente" className="mx-auto h-24 w-auto max-w-[320px] object-contain" />
              ) : (
                <p className="mx-auto mb-2 mt-6 text-sm text-warning">Aguardando assinatura do paciente</p>
              )}
              <div className="inline-block border-t border-ink pt-1.5 px-10">
                <p className="font-medium">{patient?.name ?? "—"}</p>
                {patient?.cpf && <p className="text-sm text-ink-muted">CPF {patient.cpf}</p>}
              </div>
              <p className="mt-4 text-xs text-ink-muted">
                Profissional responsável: {dentist?.name ?? "—"}
                {dentist?.cro ? ` · CRO ${dentist.cro}` : ""}
              </p>
            </div>
          )}

          {/* Assinatura do profissional (demais documentos) */}
          {!isTerm && (
          <div className="pt-10 print:pt-8 text-center">
            <p className="text-sm text-ink-muted mb-8">
              {issuedAt.toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric" })}
            </p>
            <div className="inline-block border-t border-ink pt-1.5 px-10">
              <p className="font-medium">{dentist?.name ?? "—"}</p>
              {dentist?.cro && <p className="text-sm text-ink-muted">CRO {dentist.cro}</p>}
            </div>
          </div>
          )}
          </div>
        </div>

        {/* Trilha da assinatura eletrônica do termo — o que ajuda a provar
            quem assinou, quando, por onde e que o texto não mudou depois. */}
        {sig && (
          <div className="mx-10 sm:mx-14 print:mx-[18mm] mb-4 grid grid-cols-1 gap-x-6 gap-y-1 rounded-lg border border-line bg-surface-soft px-4 py-3 text-[11px] text-ink-muted sm:grid-cols-2">
            <span>
              <b className="text-ink">Assinado eletronicamente</b> em {new Date(sig.signedAt).toLocaleDateString("pt-BR")} às{" "}
              {new Date(sig.signedAt).toLocaleTimeString("pt-BR")}
            </span>
            <span>
              <b className="text-ink">Forma:</b> {sig.method === "tablet" ? "tablet da clínica" : "link enviado ao paciente"}
            </span>
            <span>
              <b className="text-ink">IP:</b> {sig.ip ?? "—"}
            </span>
            <span>
              <b className="text-ink">Confirmação:</b> {sig.cpfConfirmed ? "3 últimos dígitos do CPF" : "sem CPF cadastrado"}
            </span>
            <span className="sm:col-span-2 break-all">
              <b className="text-ink">Código do texto assinado (SHA-256):</b> {sig.contentHash}
            </span>
          </div>
        )}

        {/* Rodapé de autenticidade — id do documento + quando foi gerado,
            discreto, só pra dar rastreabilidade a quem recebe o papel. */}
        <div className="border-t border-line-soft px-10 sm:px-14 print:px-[18mm] py-3 text-center">
          <p className="text-[10px] text-ink-faint tracking-wide">
            Documento emitido pelo ClinBox em {issuedAt.toLocaleDateString("pt-BR")} às{" "}
            {issuedAt.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })} · Nº {String(doc._id)}
          </p>
        </div>
      </div>
    </div>
  );
}
