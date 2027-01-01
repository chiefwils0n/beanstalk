import { NextRequest, NextResponse } from "next/server";
import { getActiveBusiness } from "../../../lib/business";
import { prisma } from "../../../lib/db";
import { interestPaidByPayee } from "../../../lib/reports";
import { fillForm1099Int, loadForm1099IntTemplate } from "../../../lib/form1099IntPdf";
import { prepareForm1099Int } from "../../../lib/form1099IntPrep";
import { verifiedDownload } from "../../../lib/auth";
import { canEdit } from "../../../lib/access";

/** A filled-in Form 1099-INT (Copy B, Copy 2, Copy 1) for one payee and year. */
export async function GET(request: NextRequest) {
  const business = await getActiveBusiness();
  if (!business) return NextResponse.json({ error: "No business" }, { status: 400 });
  if (!(await canEdit(business.id))) return NextResponse.json({ error: "Your role doesn't include this." }, { status: 403 });

  const params = request.nextUrl.searchParams;
  if (params.get("truncate") !== "1") {
    const prompt = await verifiedDownload("/reports/form-1099-int"); // shows the full tax ID
    if (prompt) return prompt;
  }
  const year = Number(params.get("year"));
  const contactId = params.get("contact") ?? "";
  if (!Number.isInteger(year) || year < 1990 || year > 2100) {
    return NextResponse.json({ error: "Invalid year" }, { status: 400 });
  }
  const contact = await prisma.contact.findFirst({ where: { id: contactId, businessId: business.id } });
  if (!contact) return NextResponse.json({ error: "Unknown contact" }, { status: 404 });

  const report = await interestPaidByPayee(business.id, year);
  const interest = report.rows.find((r) => r.contact.id === contact.id)?.total ?? 0;
  const prepared = prepareForm1099Int({
    business,
    contact,
    year,
    interest,
    truncate: params.get("truncate") === "1",
  });
  if (prepared.blocking) return NextResponse.json({ error: prepared.problems.join(" ") }, { status: 400 });

  const pdf = await fillForm1099Int(await loadForm1099IntTemplate(), prepared.data);
  const safeName = contact.name.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return new NextResponse(Buffer.from(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="1099-INT_${year}_${safeName}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}
