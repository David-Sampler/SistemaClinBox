// Aba de DOCUMENTOS CLÍNICOS de um paciente ("Atestados, receitas e
// termos"): emitir atestado, laudo, declaração de comparecimento ou
// receita, e reimprimir os que já foram emitidos. TERMO (consentimento,
// uso de imagem, LGPD) é o único que o PACIENTE assina: depois de criado,
// a clínica escolhe "Assinar no tablet" ou "Enviar no WhatsApp" — ver
// src/app/assinar/[token]/page.tsx.
"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { FileSignature, FileText, Plus, Printer, Tablet, Trash2, X } from "lucide-react";
import { usePermission } from "@/components/permissions-provider";
import { fillTermTemplate, TERM_TEMPLATES, type TermTemplateKey } from "@/lib/term-templates";
import { toWhatsAppNumber } from "@/lib/phone";

type DocType = "atestado" | "laudo" | "presenca" | "receita" | "termo";

type PrescriptionItem = { medication: string; dosage: string; instructions: string };

type ClinicDoc = {
  _id: string;
  type: DocType;
  content?: string;
  daysOff?: number;
  cid?: string;
  visitDate?: string;
  items?: PrescriptionItem[];
  issuedAt: string;
  dentist?: { _id: string; name: string; cro?: string };
  title?: string; // termo
  signature?: { signedAt: string; method: "tablet" | "link" }; // termo assinado
  signTokenExpiresAt?: string; // termo com link enviado (aguardando)
};

const TYPE_LABELS: Record<DocType, string> = {
  atestado: "Atestado",
  laudo: "Laudo",
  presenca: "Comparecimento",
  receita: "Receita",
  termo: "Termo",
};

const TYPE_STYLES: Record<DocType, string> = {
  atestado: "bg-warning-soft text-warning",
  laudo: "bg-tooth-plum-soft text-tooth-plum",
  presenca: "bg-blue-soft text-blue-strong",
  receita: "bg-success-soft text-success",
  termo: "bg-blue-soft text-blue-strong",
};

// Códigos CID-10 mais usados em odontologia — sugestão pra agilizar (o
// campo continua aceitando qualquer texto digitado, isso só preenche o
// autocompletar do navegador). Fonte: categorias K00-K08 da CID-10
// (cárie, polpa/periápice, gengiva/periodonto, dentes inclusos/impactados).
const CID_SUGGESTIONS = [
  { code: "K02.0", label: "Cárie limitada ao esmalte" },
  { code: "K02.1", label: "Cárie da dentina" },
  { code: "K02.9", label: "Cárie dentária, não especificada" },
  { code: "K04.0", label: "Pulpite" },
  { code: "K04.1", label: "Necrose da polpa" },
  { code: "K04.6", label: "Abscesso periapical com fístula" },
  { code: "K04.7", label: "Abscesso periapical sem fístula" },
  { code: "K05.0", label: "Gengivite aguda" },
  { code: "K05.1", label: "Gengivite crônica" },
  { code: "K05.2", label: "Periodontite aguda" },
  { code: "K05.3", label: "Periodontite crônica" },
  { code: "K01.1", label: "Dente impactado" },
  { code: "K08.1", label: "Perda de dentes por acidente, extração ou periodontal" },
];

// Medicamentos mais prescritos em odontologia no Brasil (antibióticos,
// analgésicos e anti-inflamatórios de uso comum em pós-operatório e
// infecção odontogênica) — mesma ideia do CID: só sugestão, o campo
// continua livre pra digitar qualquer coisa. Dosagem/posologia sempre
// fica a critério do dentista, por isso a lista traz só o nome +
// apresentação comercial mais comum, nunca uma "receita pronta".
const MEDICATION_SUGGESTIONS = [
  "Amoxicilina 500mg",
  "Amoxicilina + Clavulanato 875mg/125mg",
  "Metronidazol 400mg",
  "Clindamicina 300mg",
  "Azitromicina 500mg",
  "Dipirona sódica 500mg",
  "Paracetamol 750mg",
  "Paracetamol + Codeína 500mg/30mg",
  "Ibuprofeno 600mg",
  "Nimesulida 100mg",
  "Diclofenaco de potássio 50mg",
  "Cetoprofeno 100mg",
  "Dexametasona 4mg",
];

// Texto inicial de cada tipo de documento — já com o nome do paciente
// no lugar certo, pra economizar digitação. O dentista pode editar
// livremente antes de emitir.
function templateFor(type: DocType, patientName: string): string {
  const today = new Date().toLocaleDateString("pt-BR");
  switch (type) {
    case "atestado":
      return `Atesto para os devidos fins que o(a) paciente ${patientName} esteve sob meus cuidados odontológicos nesta data, necessitando de afastamento de suas atividades pelo período abaixo indicado.`;
    case "laudo":
      return `Laudo odontológico referente ao(à) paciente ${patientName}, emitido em ${today}.\n\nDescrição clínica:\n`;
    case "presenca":
      return `Declaro para os devidos fins que o(a) paciente ${patientName} compareceu a esta clínica odontológica na data e horário abaixo indicados para atendimento odontológico.`;
    case "receita":
    case "termo":
      return "";
  }
}

export function ClinicDocuments({
  patientId,
  patientName,
  patientPhone,
  dentists,
}: {
  patientId: string;
  patientName: string;
  patientPhone?: string;
  dentists: { id: string; name: string }[];
}) {
  // Emitir/excluir atestado, laudo, receita ou comparecimento é ação
  // clínica — o admin decide em Equipe → Permissões se a recepção
  // (staff) pode emitir ou só consultar/reimprimir o que já existe.
  const canManage = usePermission("clinicDocuments");
  const [documents, setDocuments] = useState<ClinicDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [type, setType] = useState<DocType>("atestado");
  const [content, setContent] = useState(templateFor("atestado", patientName));
  const [items, setItems] = useState<PrescriptionItem[]>([{ medication: "", dosage: "", instructions: "" }]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // ---- termo ----
  const [termKey, setTermKey] = useState<TermTemplateKey>("tratamento");
  const [procedure, setProcedure] = useState("");
  const [dentistId, setDentistId] = useState("");
  const [clinicName, setClinicName] = useState("a clínica");
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    loadDocuments();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patientId]);

  // Nome da clínica entra no texto dos termos de imagem/LGPD.
  useEffect(() => {
    fetch("/api/clinic-settings")
      .then((r) => r.json())
      .then((d) => {
        const n = d.settings?.name;
        if (n && n !== "Minha Clínica") setClinicName(n);
      })
      .catch(() => {});
  }, []);

  function termText(key: TermTemplateKey, proc: string, dentist: string) {
    const prof = dentists.find((d) => d.id === dentist)?.name ?? "";
    return fillTermTemplate(key, { paciente: patientName, profissional: prof, procedimento: proc, clinica: clinicName });
  }

  async function loadDocuments() {
    setLoading(true);
    const res = await fetch(`/api/patients/${patientId}/documents`);
    const data = await res.json();
    setDocuments(data.documents ?? []);
    setLoading(false);
  }

  function changeType(t: DocType) {
    setType(t);
    setContent(t === "termo" ? termText(termKey, procedure, dentistId) : templateFor(t, patientName));
  }

  function updateItem(index: number, field: keyof PrescriptionItem, value: string) {
    setItems((prev) => prev.map((it, i) => (i === index ? { ...it, [field]: value } : it)));
  }

  function addItem() {
    setItems((prev) => [...prev, { medication: "", dosage: "", instructions: "" }]);
  }

  function removeItem(index: number) {
    setItems((prev) => prev.filter((_, i) => i !== index));
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);

    const form = new FormData(e.currentTarget);
    const payload: Record<string, unknown> = {
      patient: patientId,
      dentist: form.get("dentist"),
      type,
    };

    if (type === "termo") {
      payload.title = TERM_TEMPLATES[termKey].title;
      payload.procedure = procedure || undefined;
      payload.content = content;
    } else if (type === "receita") {
      payload.items = items
        .filter((it) => it.medication.trim())
        .map((it) => ({ medication: it.medication, dosage: it.dosage || undefined, instructions: it.instructions || undefined }));
      payload.cid = form.get("cid") || undefined;
    } else {
      payload.content = content;
      if (type === "atestado") {
        payload.daysOff = form.get("daysOff") ? Number(form.get("daysOff")) : undefined;
        payload.cid = form.get("cid") || undefined;
      }
      if (type === "presenca") {
        payload.visitDate = form.get("visitDate") || undefined;
      }
    }

    setSubmitting(true);
    const res = await fetch(`/api/patients/${patientId}/documents`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    setSubmitting(false);

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(typeof data.error === "string" ? data.error : "Não foi possível emitir o documento.");
      return;
    }

    const data = await res.json();
    setShowForm(false);
    setItems([{ medication: "", dosage: "", instructions: "" }]);
    loadDocuments();
    if (type === "termo") {
      // Termo não vai pra impressão ainda: primeiro o paciente assina.
      setNotice("Termo criado. Agora escolha como o paciente vai assinar: no tablet ou pelo WhatsApp.");
      return;
    }
    // abre a impressão do documento recém-emitido direto numa nova aba
    window.open(`/documentos/${data.document._id}/imprimir`, "_blank");
  }

  // Gera o link de assinatura e abre: no TABLET (esta mesma tela vira o
  // "modo paciente") ou no WHATSAPP do paciente, com a mensagem pronta.
  // A janela é aberta ANTES de buscar o link — se abrisse depois do
  // await, o navegador bloquearia como pop-up.
  async function openSign(doc: ClinicDoc, method: "tablet" | "link") {
    setNotice(null);
    const phone = toWhatsAppNumber(patientPhone);
    if (method === "link" && !phone) {
      setNotice("Paciente sem telefone cadastrado — cadastre na aba Dados pra enviar pelo WhatsApp.");
      return;
    }
    const win = window.open("about:blank", "_blank");
    const res = await fetch(`/api/clinic-documents/${doc._id}/sign-link`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ method }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.path) {
      win?.close();
      setNotice(typeof data.error === "string" ? data.error : "Não foi possível gerar o link de assinatura.");
      return;
    }
    const url = `${window.location.origin}${data.path}`;
    if (method === "tablet") {
      if (win) win.location.href = url;
    } else {
      const first = patientName.split(" ")[0];
      const msg = `Olá, ${first}! Segue o termo "${doc.title ?? "Termo"}" da ${clinicName} para você ler e assinar pelo celular:\n${url}\n\nO link vale por ${data.days} dias. Qualquer dúvida, é só chamar!`;
      if (win) win.location.href = `https://wa.me/${phone}?text=${encodeURIComponent(msg)}`;
    }
    loadDocuments();
  }

  async function handleDelete(id: string) {
    setDocuments((prev) => prev.filter((d) => d._id !== id));
    await fetch(`/api/clinic-documents/${id}`, { method: "DELETE" });
  }

  // Quem não emite documento clínico (recepção, por padrão) ainda cria
  // TERMO — é o paciente que assina, não o profissional.
  const typeOptions = useMemo(
    () => (canManage ? (Object.keys(TYPE_LABELS) as DocType[]) : (["termo"] as DocType[])),
    [canManage]
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 flex-1 text-sm text-ink-muted">Atestados, laudos, comparecimento, receitas e termos deste paciente.</p>
        <button
          onClick={() => {
            if (!showForm && !canManage) changeType("termo");
            setShowForm((v) => !v);
          }}
          className="btn-primary"
        >
          {showForm ? <X size={16} /> : <Plus size={16} />}
          {showForm ? "Cancelar" : canManage ? "Novo documento" : "Novo termo"}
        </button>
      </div>

      {notice && <p className="rounded-lg bg-blue-soft px-3 py-2 text-sm text-blue-strong">{notice}</p>}

      {showForm && (canManage || type === "termo") && (
        <form onSubmit={handleSubmit} className="bg-surface-soft rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap gap-1.5">
            {typeOptions.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => changeType(t)}
                className={`px-3 h-8 text-xs font-medium rounded-full border transition-colors ${
                  type === t ? "bg-ink text-porcelain border-ink" : "bg-surface text-ink-muted border-line hover:shadow-[0_0_0_1px_var(--blue)]/40"
                }`}
              >
                {TYPE_LABELS[t]}
              </button>
            ))}
          </div>

          <div>
            <label className="block text-xs font-medium text-ink-muted mb-1">Profissional responsável</label>
            <select
              name="dentist"
              required
              className="input max-w-xs"
              value={dentistId}
              onChange={(e) => {
                setDentistId(e.target.value);
                if (type === "termo") setContent(termText(termKey, procedure, e.target.value));
              }}
            >
              <option value="">Selecione...</option>
              {dentists.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>

          {type === "atestado" && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div>
                <label className="block text-xs font-medium text-ink-muted mb-1">Dias de afastamento</label>
                <input name="daysOff" type="number" min={0} className="input" />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink-muted mb-1">CID (opcional)</label>
                <input name="cid" list="cid-suggestions" placeholder="ex: K04.7" className="input" />
              </div>
            </div>
          )}

          {/* Sugestões de CID compartilhadas entre atestado e receita —
              um <datalist> só aparece de verdade quando algum <input>
              usa "list" apontando pra ele, então fica seguro deixar
              declarado aqui fora mesmo sem estar sempre visível. */}
          <datalist id="cid-suggestions">
            {CID_SUGGESTIONS.map((c) => (
              <option key={c.code} value={c.code}>
                {c.label}
              </option>
            ))}
          </datalist>
          <datalist id="medication-suggestions">
            {MEDICATION_SUGGESTIONS.map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>

          {type === "presenca" && (
            <div className="max-w-xs">
              <label className="block text-xs font-medium text-ink-muted mb-1">Data/hora do atendimento</label>
              <input name="visitDate" type="datetime-local" defaultValue={new Date().toISOString().slice(0, 16)} className="input" />
            </div>
          )}

          {type === "termo" && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-ink-muted mb-1">Modelo de termo</label>
                <select
                  className="input"
                  value={termKey}
                  onChange={(e) => {
                    const k = e.target.value as TermTemplateKey;
                    setTermKey(k);
                    setContent(termText(k, procedure, dentistId));
                  }}
                >
                  {(Object.keys(TERM_TEMPLATES) as TermTemplateKey[]).map((k) => (
                    <option key={k} value={k}>
                      {TERM_TEMPLATES[k].title}
                    </option>
                  ))}
                </select>
              </div>
              {TERM_TEMPLATES[termKey].needsProcedure && (
                <div>
                  <label className="block text-xs font-medium text-ink-muted mb-1">Procedimento (entra no texto)</label>
                  <input
                    className="input"
                    value={procedure}
                    placeholder="ex: Endodontia — dente 26"
                    onChange={(e) => {
                      setProcedure(e.target.value);
                      setContent(termText(termKey, e.target.value, dentistId));
                    }}
                  />
                </div>
              )}
            </div>
          )}

          {type === "receita" ? (
            <div className="space-y-3">
              <div className="max-w-xs">
                <label className="block text-xs font-medium text-ink-muted mb-1">CID (opcional)</label>
                <input name="cid" list="cid-suggestions" placeholder="ex: K04.7" className="input" />
              </div>

              <p className="text-xs font-medium text-ink-muted">Medicamentos</p>
              {items.map((it, i) => (
                <div key={i} className="grid grid-cols-1 sm:grid-cols-[1.2fr_1fr_1.4fr_auto] gap-2 items-start">
                  <input
                    placeholder="Medicamento"
                    list="medication-suggestions"
                    value={it.medication}
                    onChange={(e) => updateItem(i, "medication", e.target.value)}
                    className="input"
                  />
                  <input
                    placeholder="Dosagem (ex: 500mg)"
                    value={it.dosage}
                    onChange={(e) => updateItem(i, "dosage", e.target.value)}
                    className="input"
                  />
                  <input
                    placeholder="Instruções (ex: 1 cp a cada 8h por 5 dias)"
                    value={it.instructions}
                    onChange={(e) => updateItem(i, "instructions", e.target.value)}
                    className="input"
                  />
                  <button
                    type="button"
                    onClick={() => removeItem(i)}
                    disabled={items.length === 1}
                    className="h-9 w-9 rounded-lg flex items-center justify-center text-ink-faint hover:text-danger hover:border-danger/30 disabled:opacity-30"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
              <button type="button" onClick={addItem} className="text-sm text-blue hover:underline">
                + Adicionar medicamento
              </button>
            </div>
          ) : (
            <div>
              <label className="block text-xs font-medium text-ink-muted mb-1">
                {type === "termo" ? "Texto do termo (pode ajustar antes de mandar assinar)" : "Texto do documento"}
              </label>
              <textarea
                value={content}
                onChange={(e) => setContent(e.target.value)}
                rows={type === "termo" ? 12 : 6}
                className="input resize-y"
              />
              {type === "termo" && (
                <p className="mt-1 text-xs text-ink-faint">
                  Modelo genérico — revise com o jurídico/CRO e ajuste ao texto oficial da clínica.
                </p>
              )}
            </div>
          )}

          {error && <p className="text-sm text-danger">{error}</p>}

          <button type="submit" disabled={submitting} className="btn-primary">
            {submitting ? "Salvando..." : type === "termo" ? "Criar termo" : "Emitir e imprimir"}
          </button>
        </form>
      )}

      {loading ? (
        <div className="space-y-2">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="skeleton h-14 rounded-lg" />
          ))}
        </div>
      ) : documents.length === 0 ? (
        <p className="text-sm text-ink-muted py-6 text-center">Nenhum documento emitido ainda.</p>
      ) : (
        <ul className="divide-y divide-line-soft rounded-xl overflow-hidden">
          {documents.map((doc) => {
            const isTerm = doc.type === "termo";
            const signed = isTerm && !!doc.signature;
            return (
            <li key={doc._id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm hover:bg-surface-soft transition-colors">
              <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${TYPE_STYLES[doc.type]}`}>
                {isTerm ? <FileSignature size={15} /> : <FileText size={15} />}
              </div>
              <div className="flex-1 min-w-[180px]">
                <p className="font-medium text-ink">{isTerm ? doc.title ?? "Termo" : TYPE_LABELS[doc.type]}</p>
                <p className="text-xs text-ink-faint truncate">
                  {signed
                    ? `Assinado ${doc.signature!.method === "tablet" ? "no tablet" : "pelo link"} em ${new Date(doc.signature!.signedAt).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}`
                    : `${new Date(doc.issuedAt).toLocaleDateString("pt-BR")} · ${doc.dentist?.name ?? "—"}`}
                </p>
              </div>
              {isTerm && (
                <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${signed ? "bg-success-soft text-success" : "bg-warning-soft text-warning"}`}>
                  {signed ? "Assinado" : "Aguardando assinatura"}
                </span>
              )}
              {isTerm && !signed && (
                <>
                  <button
                    type="button"
                    onClick={() => openSign(doc, "tablet")}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-blue hover:text-blue-strong hover:underline shrink-0"
                  >
                    <Tablet size={13} /> Assinar no tablet
                  </button>
                  <button
                    type="button"
                    onClick={() => openSign(doc, "link")}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-success hover:underline shrink-0"
                  >
                    {doc.signTokenExpiresAt ? "Reenviar no WhatsApp" : "Enviar no WhatsApp"}
                  </button>
                </>
              )}
              <Link
                href={`/documentos/${doc._id}/imprimir`}
                target="_blank"
                className="inline-flex items-center gap-1.5 text-xs font-medium text-blue hover:text-blue-strong hover:underline shrink-0"
              >
                <Printer size={13} /> {signed ? "Ver PDF" : "Imprimir"}
              </Link>
              {canManage && (
                <button
                  onClick={() => handleDelete(doc._id)}
                  className="text-ink-faint hover:text-danger shrink-0"
                  aria-label="Excluir documento"
                >
                  <Trash2 size={14} />
                </button>
              )}
            </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
