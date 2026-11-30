// Modelo de DOCUMENTOS emitidos pela clínica para o paciente: atestado,
// laudo, declaração de comparecimento e receita — os papéis que a
// recepção/dentista precisa imprimir e entregar na hora. Fica separado
// dos "Attachment" (que são arquivos que o paciente TRAZ pra clínica,
// tipo radiografia) porque aqui é o contrário: a clínica GERA o documento.
import { Schema, model, models, Model, Types } from "mongoose";

// "termo" = termo de consentimento / uso de imagem / LGPD que o PACIENTE
// assina (com o dedo, no tablet da clínica ou por link no WhatsApp) —
// ver src/app/assinar/[token]/page.tsx.
export type ClinicDocumentType = "atestado" | "laudo" | "presenca" | "receita" | "termo";

// Registro da assinatura eletrônica do paciente num termo. Guarda o que
// ajuda a provar quem assinou e o quê: data/hora, IP, navegador, como foi
// colhida, se o CPF foi confirmado e um "hash" do texto assinado (se
// alguém mudar o texto depois, o hash não bate mais).
export interface ITermSignature {
  blobUrl: string; // imagem PNG da assinatura (Vercel Blob, privado)
  signedAt: Date;
  ip?: string;
  userAgent?: string;
  method: "tablet" | "link";
  cpfConfirmed: boolean;
  contentHash: string; // sha256 do texto do termo no momento da assinatura
}

// Um item de receita: um medicamento com posologia — texto livre pra
// dosagem/instruções porque cada dentista escreve do seu jeito
// ("1 comprimido a cada 8h por 5 dias", "aplicar 2x ao dia"...).
export interface IPrescriptionItem {
  medication: string;
  dosage?: string;
  instructions?: string;
}

export interface IClinicDocument {
  _id: Types.ObjectId;
  patient: Types.ObjectId;
  dentist: Types.ObjectId; // profissional que assina (nome + CRO aparecem impressos)
  type: ClinicDocumentType;
  // Corpo do texto — usado por atestado, laudo e declaração de comparecimento.
  // Receita usa a lista "items" abaixo em vez de texto corrido.
  content?: string;
  daysOff?: number; // atestado: dias de afastamento das atividades
  cid?: string; // atestado ou receita: código CID-10 do diagnóstico, opcional
  visitDate?: Date; // presença: data/hora do atendimento declarado
  items?: IPrescriptionItem[]; // receita
  // ---- só "termo" ----
  title?: string; // título do termo (ex: "Termo de consentimento para tratamento")
  procedure?: string; // procedimento citado no termo
  signature?: ITermSignature;
  // Link de assinatura: guardamos só o HASH do código (o código em si vai
  // no link e não fica no banco) + validade. Gerado de novo a cada envio.
  signTokenHash?: string;
  signTokenExpiresAt?: Date;
  signMethod?: "tablet" | "link"; // por onde o último link foi aberto/enviado
  signAttempts?: number; // erros de CPF no link — trava depois de 5
  issuedAt: Date;
  createdBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const ClinicDocumentSchema = new Schema<IClinicDocument>(
  {
    patient: { type: Schema.Types.ObjectId, ref: "Patient", required: true },
    dentist: { type: Schema.Types.ObjectId, ref: "User", required: true },
    type: { type: String, enum: ["atestado", "laudo", "presenca", "receita", "termo"], required: true },
    content: { type: String, trim: true },
    daysOff: { type: Number, min: 0 },
    cid: { type: String, trim: true },
    visitDate: { type: Date },
    items: [
      {
        medication: { type: String, trim: true, required: true },
        dosage: { type: String, trim: true },
        instructions: { type: String, trim: true },
      },
    ],
    title: { type: String, trim: true },
    procedure: { type: String, trim: true },
    signature: {
      type: new Schema(
        {
          blobUrl: String,
          signedAt: Date,
          ip: String,
          userAgent: String,
          method: { type: String, enum: ["tablet", "link"] },
          cpfConfirmed: Boolean,
          contentHash: String,
        },
        { _id: false }
      ),
      default: undefined,
    },
    signTokenHash: { type: String },
    signTokenExpiresAt: { type: Date },
    signMethod: { type: String, enum: ["tablet", "link"] },
    signAttempts: { type: Number, default: 0 },
    issuedAt: { type: Date, default: Date.now },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true }
);

ClinicDocumentSchema.index({ patient: 1, createdAt: -1 });
ClinicDocumentSchema.index({ signTokenHash: 1 }, { sparse: true });

export const ClinicDocument: Model<IClinicDocument> =
  models.ClinicDocument || model<IClinicDocument>("ClinicDocument", ClinicDocumentSchema);
