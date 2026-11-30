// Remover um BLOQUEIO de agenda.
import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { ScheduleBlock } from "@/models/ScheduleBlock";
import { requireSession } from "@/lib/api-auth";

type Params = { params: Promise<{ id: string }> };

export async function DELETE(_req: NextRequest, { params }: Params) {
  const { error } = await requireSession();
  if (error) return error;
  const { id } = await params;
  await connectDB();
  const deleted = await ScheduleBlock.findByIdAndDelete(id);
  if (!deleted) return NextResponse.json({ error: "Bloqueio não encontrado" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
