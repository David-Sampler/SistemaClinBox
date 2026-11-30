// Configurações da CLÍNICA (não do sistema ClinBox) — nome e logo que
// aparecem no papel timbrado dos documentos impressos (atestado, receita,
// orçamento). Existe só UM documento dessa coleção (padrão "singleton"):
// não tem paciente/dono, é uma configuração global da conta.
import { Schema, model, models, Model, Types } from "mongoose";
import type { ClinicSchedule } from "@/lib/clinic-schedule";

export interface IClinicSettings {
  _id: Types.ObjectId;
  name: string;
  logoBlobUrl?: string;
  logoMimeType?: string;
  // Horário de funcionamento da agenda (ver src/lib/clinic-schedule.ts).
  // Vazio = padrão (seg–sáb 7h–20h, domingo fechado).
  schedule?: ClinicSchedule;
  updatedBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const ClinicSettingsSchema = new Schema<IClinicSettings>(
  {
    name: { type: String, required: true, trim: true, default: "Minha Clínica" },
    logoBlobUrl: { type: String },
    logoMimeType: { type: String },
    schedule: {
      type: new Schema(
        {
          days: [{ open: Boolean, from: String, to: String, _id: false }],
          lunchFrom: String,
          lunchTo: String,
        },
        { _id: false }
      ),
      default: undefined,
    },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);

export const ClinicSettings: Model<IClinicSettings> =
  models.ClinicSettings || model<IClinicSettings>("ClinicSettings", ClinicSettingsSchema);

// Sempre existe exatamente um documento — se ainda não tiver sido criado
// (primeiro uso do sistema), cria um com os valores padrão na hora.
export async function getClinicSettings() {
  let settings = await ClinicSettings.findOne();
  if (!settings) {
    settings = await ClinicSettings.create({ name: "Minha Clínica" });
  }
  return settings;
}
