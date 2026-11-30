// Modelo de VENDA: o registro de um "checkout" — um ou mais serviços
// e/ou produtos vendidos de uma vez, com forma de pagamento e total.
// Cada item guarda uma "fotografia" do nome e preço no momento da
// venda (não muda se o catálogo mudar depois — histórico fica intacto).
import { Schema, model, models, Model, Types } from "mongoose";
import type { PaymentMethod } from "./Payment";

export type SaleItemType = "service" | "product";
// "entrada" = venda que gera receita; "saida" = movimento de custo/dispesa
// da clínica (ex.: aluguel de sala), mas continua sendo um registro de venda.
export type SaleFlow = "entrada" | "saida";
// "cancelada" = venda estornada — fica no histórico (não some, pra manter
// o registro contábil de que existiu e foi desfeita), mas some dos
// totais de "Recebido"/"A receber" e, se tinha produto, devolve pro estoque.
export type SaleStatus = "pago" | "pendente" | "cancelada";

export interface ISaleItem {
  type: SaleItemType;
  ref?: Types.ObjectId; // aponta pro Service ou Product original, se veio do catálogo
  name: string;
  unitPrice: number;
  quantity: number;
  subtotal: number;
}

export interface ISale {
  _id: Types.ObjectId;
  patient?: Types.ObjectId; // venda pode ser de um paciente cadastrado, ou avulsa (balcão)
  items: ISaleItem[];
  discount: number; // desconto em R$ sobre a soma dos itens (0 = sem desconto)
  total: number; // já com o desconto aplicado
  flow: SaleFlow;
  // Forma principal (a de maior valor, quando o pagamento é dividido) —
  // continua existindo pra relatórios e telas antigas lerem um campo só.
  method: PaymentMethod;
  // Pagamento DIVIDIDO (ex.: R$ 100 dinheiro + R$ 250 Pix). Só vem
  // preenchido quando há 2+ formas; venda com forma única deixa vazio.
  payments?: { method: PaymentMethod; amount: number }[];
  status: SaleStatus;
  // Preenchido só quando a forma de pagamento é "boleto" e ele foi
  // emitido pelo Asaas (ver src/lib/asaas.ts).
  // paidAt/netValue chegam pelo webhook quando o paciente paga — netValue
  // é o que de fato caiu no Asaas, já descontada a tarifa.
  boleto?: { asaasId: string; url: string; barcode?: string; dueDate: Date; paidAt?: Date; netValue?: number };
  createdBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const SaleItemSchema = new Schema<ISaleItem>(
  {
    type: { type: String, enum: ["service", "product"], required: true },
    ref: { type: Schema.Types.ObjectId },
    name: { type: String, required: true, trim: true },
    unitPrice: { type: Number, required: true, min: 0 },
    quantity: { type: Number, required: true, min: 1 },
    subtotal: { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

const SaleSchema = new Schema<ISale>(
  {
    patient: { type: Schema.Types.ObjectId, ref: "Patient" },
    items: { type: [SaleItemSchema], required: true, validate: (v: ISaleItem[]) => v.length > 0 },
    discount: { type: Number, default: 0, min: 0 },
    total: { type: Number, required: true, min: 0 },
    flow: { type: String, enum: ["entrada", "saida"], default: "entrada" },
    method: {
      type: String,
      enum: ["dinheiro", "cartao_credito", "cartao_debito", "pix", "boleto", "convenio"],
      required: true,
    },
    payments: {
      type: [
        new Schema(
          {
            method: { type: String, enum: ["dinheiro", "cartao_credito", "cartao_debito", "pix"], required: true },
            amount: { type: Number, required: true, min: 0.01 },
          },
          { _id: false }
        ),
      ],
      default: undefined,
    },
    status: { type: String, enum: ["pago", "pendente", "cancelada"], default: "pago" },
    boleto: {
      type: new Schema(
        { asaasId: String, url: String, barcode: String, dueDate: Date, paidAt: Date, netValue: Number },
        { _id: false }
      ),
      default: undefined,
    },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true }
);

SaleSchema.index({ createdAt: -1 });
SaleSchema.index({ "boleto.asaasId": 1 }, { sparse: true });

export const Sale: Model<ISale> = models.Sale || model<ISale>("Sale", SaleSchema);
