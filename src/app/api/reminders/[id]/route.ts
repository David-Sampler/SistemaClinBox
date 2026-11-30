// Rota de UM lembrete: concluir / adiar / reabrir (PATCH) e excluir (DELETE).
// PATCH { action: "done" } → marca feito; se repete, já cria o próximo.
// PATCH { action: "snooze", minutes } → empurra o aviso pra mais tarde.
// PATCH { action: "reopen" } → volta pra pendente (desfazer "feito").
import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { Reminder, nextOccurrence, visibleTo } from "@/models/Reminder";
import { requireSession } from "@/lib/api-auth";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  const { session, error } = await requireSession();
  if (error) return error;
  const userId = session!.user.id;
  const { id } = await params;
  const body = await req.json().catch(() => ({}));

  await connectDB();
  const reminder = await Reminder.findOne({ _id: id, ...visibleTo(userId) });
  if (!reminder) return NextResponse.json({ error: "Lembrete não encontrado" }, { status: 404 });

  if (body.action === "done") {
    if (reminder.done) return NextResponse.json({ reminder });
    reminder.done = true;
    reminder.doneAt = new Date();
    reminder.doneBy = session!.user.id as unknown as typeof reminder.doneBy;
    await reminder.save();
    // Repete: cria a próxima ocorrência com as mesmas configurações.
    const next = nextOccurrence(reminder.dueAt, reminder.repeat);
    let created = null;
    if (next) {
      created = await Reminder.create({
        title: reminder.title,
        dueAt: next,
        notifyBefore: reminder.notifyBefore,
        notifyAt: new Date(next.getTime() - reminder.notifyBefore * 60000),
        audience: reminder.audience,
        assignee: reminder.assignee,
        repeat: reminder.repeat,
        createdBy: reminder.createdBy,
      });
    }
    return NextResponse.json({ reminder, next: created });
  }

  if (body.action === "snooze") {
    const minutes = Math.min(Math.max(Number(body.minutes) || 60, 5), 60 * 24 * 7);
    reminder.notifyAt = new Date(Date.now() + minutes * 60000);
    // Se o próprio compromisso já passou, ele "anda" junto com o adiamento.
    if (reminder.dueAt < reminder.notifyAt) reminder.dueAt = reminder.notifyAt;
    await reminder.save();
    return NextResponse.json({ reminder });
  }

  if (body.action === "reopen") {
    reminder.done = false;
    reminder.doneAt = undefined;
    reminder.doneBy = undefined;
    await reminder.save();
    return NextResponse.json({ reminder });
  }

  return NextResponse.json({ error: "Ação inválida" }, { status: 400 });
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  const { session, error } = await requireSession();
  if (error) return error;
  const { id } = await params;

  await connectDB();
  // Só quem criou (ou o admin) apaga — os outros só marcam como feito.
  const filter: Record<string, unknown> = { _id: id };
  if (session!.user.role !== "admin") filter.createdBy = session!.user.id;
  const deleted = await Reminder.findOneAndDelete(filter);
  if (!deleted) return NextResponse.json({ error: "Só quem criou o lembrete pode excluir" }, { status: 403 });
  return NextResponse.json({ ok: true });
}
