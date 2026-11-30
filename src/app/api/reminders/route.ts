// Rota de API dos LEMBRETES: listar (GET) e criar (POST).
// GET ?view=pending (padrão) | mine | done | bell
//   - bell: só o que já passou da hora do aviso e não foi feito — é o
//     que acende o sininho e dispara a notificação do navegador.
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { connectDB } from "@/lib/db";
import { Reminder, visibleTo } from "@/models/Reminder";
import { requireSession } from "@/lib/api-auth";

const createSchema = z.object({
  title: z.string().trim().min(2, "Descreva o lembrete").max(200),
  dueAt: z.string().min(1),
  notifyBefore: z.number().int().min(0).max(60 * 24 * 7).default(0),
  audience: z.enum(["me", "all", "user"]).default("me"),
  assignee: z.string().optional(),
  repeat: z.enum(["none", "daily", "weekly", "monthly"]).default("none"),
});

export async function GET(req: NextRequest) {
  const { session, error } = await requireSession();
  if (error) return error;
  const userId = session!.user.id;
  const view = req.nextUrl.searchParams.get("view") ?? "pending";

  await connectDB();
  const base = visibleTo(userId);
  let filter: Record<string, unknown>;
  if (view === "done") filter = { ...base, done: true };
  else if (view === "mine")
    filter = { done: false, $or: [{ createdBy: userId, audience: { $ne: "all" } }, { assignee: userId }] };
  else if (view === "bell") filter = { ...base, done: false, notifyAt: { $lte: new Date() } };
  else filter = { ...base, done: false };

  const reminders = await Reminder.find(filter)
    .populate("assignee", "name")
    .populate("createdBy", "name")
    .sort(view === "done" ? { doneAt: -1 } : { dueAt: 1 })
    .limit(view === "done" ? 50 : 200)
    .lean();

  return NextResponse.json({ reminders });
}

export async function POST(req: NextRequest) {
  const { session, error } = await requireSession();
  if (error) return error;

  const parsed = createSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    const msg = parsed.error.issues[0]?.message ?? "Confira os campos do lembrete";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
  const { title, dueAt, notifyBefore, audience, assignee, repeat } = parsed.data;
  const due = new Date(dueAt);
  if (Number.isNaN(due.getTime())) return NextResponse.json({ error: "Data/hora inválida" }, { status: 400 });
  if (audience === "user" && !assignee) {
    return NextResponse.json({ error: "Escolha a pessoa da equipe" }, { status: 400 });
  }

  await connectDB();
  const reminder = await Reminder.create({
    title,
    dueAt: due,
    notifyBefore,
    notifyAt: new Date(due.getTime() - notifyBefore * 60000),
    audience,
    assignee: audience === "user" ? assignee : undefined,
    repeat,
    createdBy: session!.user.id,
  });

  return NextResponse.json({ reminder }, { status: 201 });
}
