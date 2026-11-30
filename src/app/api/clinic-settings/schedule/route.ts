// HORÁRIO DE FUNCIONAMENTO da clínica: ver (GET — qualquer pessoa logada,
// a agenda usa pra montar a grade) e alterar (PUT — só administrador).
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { connectDB } from "@/lib/db";
import { getClinicSettings } from "@/models/ClinicSettings";
import { requireRole, requireSession } from "@/lib/api-auth";
import { normalizeSchedule, toMinutes } from "@/lib/clinic-schedule";

const time = z.string().regex(/^\d{2}:\d{2}$/);
const schema = z.object({
  days: z.array(z.object({ open: z.boolean(), from: time, to: time })).length(7),
  lunchFrom: z.union([time, z.literal("")]).optional(),
  lunchTo: z.union([time, z.literal("")]).optional(),
});

export async function GET() {
  const { error } = await requireSession();
  if (error) return error;
  await connectDB();
  const settings = await getClinicSettings();
  return NextResponse.json({ schedule: normalizeSchedule(settings.schedule) });
}

export async function PUT(req: NextRequest) {
  const { session, error } = await requireSession();
  if (error) return error;
  const forbidden = requireRole(session!.user.role, ["admin"]);
  if (forbidden) return forbidden;

  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Confira os horários" }, { status: 400 });
  const { days, lunchFrom, lunchTo } = parsed.data;
  if (days.some((d) => d.open && toMinutes(d.to) <= toMinutes(d.from))) {
    return NextResponse.json({ error: "O horário de fechar precisa ser depois do de abrir" }, { status: 400 });
  }
  if ((lunchFrom && !lunchTo) || (!lunchFrom && lunchTo) || (lunchFrom && lunchTo && toMinutes(lunchTo) <= toMinutes(lunchFrom))) {
    return NextResponse.json({ error: "Confira o intervalo de almoço" }, { status: 400 });
  }

  await connectDB();
  const settings = await getClinicSettings();
  settings.schedule = { days, lunchFrom: lunchFrom || undefined, lunchTo: lunchTo || undefined };
  settings.updatedBy = session!.user.id as unknown as typeof settings.updatedBy;
  await settings.save();
  return NextResponse.json({ schedule: normalizeSchedule(settings.schedule) });
}
