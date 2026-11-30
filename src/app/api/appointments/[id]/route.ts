import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { Appointment } from "@/models/Appointment";
import { appointmentSchema } from "@/lib/validators";
import { requireSession } from "@/lib/api-auth";
import { scheduleConflict } from "@/lib/schedule-check";

// Rota de API de UMA consulta específica: editar (PUT, usado para trocar
// status ou reagendar) e excluir (DELETE — remove de vez do banco).
// "Cancelado" (status) e "excluir" (DELETE) são coisas diferentes de
// propósito: cancelar mantém a consulta visível na agenda (riscada, pra
// manter o histórico de que existiu e foi cancelada); excluir tira do
// banco de vez, pra quando a consulta foi um engano e nem deveria contar.
type Params = { params: Promise<{ id: string }> };

export async function PUT(req: NextRequest, { params }: Params) {
  const { error } = await requireSession();
  if (error) return error;

  const { id } = await params;
  const body = await req.json();
  const parsed = appointmentSchema.partial().safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  await connectDB();
  const update: Record<string, unknown> = { ...parsed.data };
  if (parsed.data.start) update.start = new Date(parsed.data.start);
  if (parsed.data.end) update.end = new Date(parsed.data.end);
  // "Enviei o lembrete no WhatsApp" (tela Confirmar amanhã).
  if (body?.reminderSent === true) update.reminderSentAt = new Date();

  // Reagendar pra fora do horário / bloqueio: mesmo aviso do agendamento novo.
  if (parsed.data.start && parsed.data.end && parsed.data.dentist && body?.force !== true) {
    const reason = await scheduleConflict(parsed.data.dentist, update.start as Date, update.end as Date);
    if (reason) return NextResponse.json({ error: reason, code: "BLOCKED" }, { status: 409 });
  }

  const appointment = await Appointment.findByIdAndUpdate(id, update, { new: true });
  if (!appointment) return NextResponse.json({ error: "Agendamento não encontrado" }, { status: 404 });

  return NextResponse.json({ appointment });
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  const { error } = await requireSession();
  if (error) return error;

  const { id } = await params;
  await connectDB();
  const appointment = await Appointment.findByIdAndDelete(id);
  if (!appointment) return NextResponse.json({ error: "Agendamento não encontrado" }, { status: 404 });

  return NextResponse.json({ ok: true });
}
