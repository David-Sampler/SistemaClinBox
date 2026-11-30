// BLOQUEIOS DE AGENDA (férias, folga, feriado): listar (GET) e criar (POST).
// GET ?from=&to= traz os bloqueios que tocam o período (os semanais vêm
// sempre — a tela "expande" pra cada dia, no fuso do navegador).
// Qualquer pessoa logada cria/remove: quem cuida da agenda é a recepção.
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { connectDB } from "@/lib/db";
import { ScheduleBlock } from "@/models/ScheduleBlock";
import { Appointment } from "@/models/Appointment";
import { requireSession } from "@/lib/api-auth";
import { toMinutes } from "@/lib/clinic-schedule";

const time = z.string().regex(/^\d{2}:\d{2}$/);
const schema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("once"),
    title: z.string().trim().min(2).max(80),
    dentist: z.string().optional(),
    start: z.string().min(1),
    end: z.string().min(1),
    force: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal("weekly"),
    title: z.string().trim().min(2).max(80),
    dentist: z.string().optional(),
    weekday: z.number().int().min(0).max(6),
    fromTime: time,
    toTime: time,
    force: z.boolean().optional(),
  }),
]);

export async function GET(req: NextRequest) {
  const { error } = await requireSession();
  if (error) return error;
  await connectDB();
  const from = req.nextUrl.searchParams.get("from");
  const to = req.nextUrl.searchParams.get("to");
  const onceFilter: Record<string, unknown> = { kind: "once" };
  if (from) onceFilter.end = { $gt: new Date(from) };
  if (to) onceFilter.start = { $lt: new Date(to) };
  const blocks = await ScheduleBlock.find({ $or: [{ kind: "weekly" }, onceFilter] })
    .populate("dentist", "name")
    .sort({ kind: -1, weekday: 1, start: 1 })
    .lean();
  return NextResponse.json({ blocks });
}

export async function POST(req: NextRequest) {
  const { session, error } = await requireSession();
  if (error) return error;
  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Confira os campos do bloqueio" }, { status: 400 });
  const data = parsed.data;
  const dentist = data.dentist || undefined;

  await connectDB();
  if (data.kind === "once") {
    const start = new Date(data.start);
    const end = new Date(data.end);
    if (!(end > start)) return NextResponse.json({ error: "O fim precisa ser depois do início" }, { status: 400 });

    // Avisa se já tem consulta marcada no período (a pessoa confirma e
    // salva mesmo assim — as consultas não são canceladas sozinhas).
    if (!data.force) {
      const filter: Record<string, unknown> = {
        status: { $in: ["agendado", "confirmado"] },
        start: { $lt: end },
        end: { $gt: start },
      };
      if (dentist) filter.dentist = dentist;
      const count = await Appointment.countDocuments(filter);
      if (count > 0) {
        return NextResponse.json(
          { error: `Já existem ${count} consulta(s) marcada(s) nesse período. Salvar o bloqueio mesmo assim?`, code: "HAS_APPOINTMENTS" },
          { status: 409 }
        );
      }
    }
    const block = await ScheduleBlock.create({ kind: "once", title: data.title, dentist, start, end, createdBy: session!.user.id });
    return NextResponse.json({ block }, { status: 201 });
  }

  if (toMinutes(data.toTime) <= toMinutes(data.fromTime)) {
    return NextResponse.json({ error: "O horário final precisa ser depois do inicial" }, { status: 400 });
  }
  const block = await ScheduleBlock.create({
    kind: "weekly",
    title: data.title,
    dentist,
    weekday: data.weekday,
    fromTime: data.fromTime,
    toTime: data.toTime,
    createdBy: session!.user.id,
  });
  return NextResponse.json({ block }, { status: 201 });
}
