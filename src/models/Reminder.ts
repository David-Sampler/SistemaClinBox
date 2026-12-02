// Modelo de LEMBRETE: compromissos da clínica que não são consulta de
// paciente — pagar fornecedor, conferir autoclave, reunião, renovar
// alvará... O sistema avisa (sininho + notificação do navegador) quando
// chega a hora do aviso: dueAt menos notifyBefore minutos.
import { Schema, model, models, Model, Types } from "mongoose";

export type ReminderAudience = "me" | "all" | "user";
export type ReminderRepeat = "none" | "daily" | "weekly" | "monthly";
// "task" = lembrete normal criado pela equipe. "payment" = aviso automático
// de PAGAMENTO RECEBIDO (criado pelo webhook do Asaas quando um boleto/Pix
// é pago) — aparece no mesmo sininho, em verde, com o botão "Ok, visto".
export type ReminderKind = "task" | "payment";

export interface IReminder {
  _id: Types.ObjectId;
  title: string;
  kind: ReminderKind;
  dueAt: Date; // quando é o compromisso
  notifyBefore: number; // minutos de antecedência do aviso (0 = na hora)
  notifyAt: Date; // dueAt - notifyBefore (guardado pra consultar rápido)
  // Quem vê/recebe o aviso: só quem criou, toda a equipe, ou uma pessoa.
  audience: ReminderAudience;
  assignee?: Types.ObjectId; // quando audience = "user"
  repeat: ReminderRepeat;
  done: boolean;
  doneAt?: Date;
  doneBy?: Types.ObjectId;
  createdBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const ReminderSchema = new Schema<IReminder>(
  {
    title: { type: String, required: true, trim: true, maxlength: 200 },
    kind: { type: String, enum: ["task", "payment"], default: "task" },
    dueAt: { type: Date, required: true },
    notifyBefore: { type: Number, default: 0, min: 0 },
    notifyAt: { type: Date, required: true },
    audience: { type: String, enum: ["me", "all", "user"], default: "me" },
    assignee: { type: Schema.Types.ObjectId, ref: "User" },
    repeat: { type: String, enum: ["none", "daily", "weekly", "monthly"], default: "none" },
    done: { type: Boolean, default: false },
    doneAt: { type: Date },
    doneBy: { type: Schema.Types.ObjectId, ref: "User" },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true }
);

ReminderSchema.index({ done: 1, notifyAt: 1 });

export const Reminder: Model<IReminder> = models.Reminder || model<IReminder>("Reminder", ReminderSchema);

// Próxima data de um lembrete que repete (mesmo horário).
export function nextOccurrence(date: Date, repeat: ReminderRepeat): Date | null {
  const d = new Date(date);
  if (repeat === "daily") d.setDate(d.getDate() + 1);
  else if (repeat === "weekly") d.setDate(d.getDate() + 7);
  else if (repeat === "monthly") d.setMonth(d.getMonth() + 1);
  else return null;
  return d;
}

// Filtro "lembretes que este usuário enxerga": os de toda a equipe, os
// que ele criou pra si e os que foram atribuídos a ele.
export function visibleTo(userId: string): Record<string, unknown> {
  return {
    $or: [
      { audience: "all" },
      { audience: "me", createdBy: userId },
      { audience: "user", assignee: userId },
      { audience: "user", createdBy: userId },
    ],
  };
}
