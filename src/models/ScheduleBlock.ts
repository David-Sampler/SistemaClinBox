// BLOQUEIO DE AGENDA: período em que não se marca consulta — férias,
// folga, feriado, curso. Vale pra clínica toda (sem dentista) ou só pra
// um dentista. Dois jeitos:
//   - "once": de uma data/hora até outra (ex.: férias de 06/01 a 20/01);
//   - "weekly": todo [dia da semana] das HH:MM às HH:MM (ex.: folga fixa
//     toda quinta à tarde).
import { Schema, model, models, Model, Types } from "mongoose";

export interface IScheduleBlock {
  _id: Types.ObjectId;
  title: string;
  dentist?: Types.ObjectId; // vazio = clínica toda
  kind: "once" | "weekly";
  start?: Date;
  end?: Date;
  weekday?: number; // 0 = domingo … 6 = sábado
  fromTime?: string; // "HH:MM"
  toTime?: string;
  createdBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const ScheduleBlockSchema = new Schema<IScheduleBlock>(
  {
    title: { type: String, required: true, trim: true, maxlength: 80 },
    dentist: { type: Schema.Types.ObjectId, ref: "User" },
    kind: { type: String, enum: ["once", "weekly"], required: true },
    start: { type: Date },
    end: { type: Date },
    weekday: { type: Number, min: 0, max: 6 },
    fromTime: { type: String },
    toTime: { type: String },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true }
);

ScheduleBlockSchema.index({ kind: 1, end: 1 });

export const ScheduleBlock: Model<IScheduleBlock> =
  models.ScheduleBlock || model<IScheduleBlock>("ScheduleBlock", ScheduleBlockSchema);
