import { NextRequest, NextResponse } from "next/server";
import { getActiveBusiness } from "../../../lib/business";
import { reportCsv } from "../../../lib/exportCsv";
import { taxPacketReports } from "../../../lib/taxPacket";
import { todayUTC } from "../../../lib/money";
import { zipFiles } from "../../../lib/zip";
import { verifiedDownload } from "../../../lib/auth";
import { canEdit } from "../../../lib/access";

/** Every tax-time report for a year as CSVs in one ZIP. */
export async function GET(request: NextRequest) {
  const business = await getActiveBusiness();
  if (!business) return NextResponse.json({ error: "No business" }, { status: 400 });
  if (!(await canEdit(business.id))) return NextResponse.json({ error: "Your role doesn't include this." }, { status: 403 });
  const prompt = await verifiedDownload("/reports/tax-packet"); // includes payees' tax IDs
  if (prompt) return prompt;

  const yearParam = Number(request.nextUrl.searchParams.get("year"));
  const year = Number.isInteger(yearParam) && yearParam > 1900 ? yearParam : todayUTC().getUTCFullYear() - 1;
  const folder = `tax-packet-${year}`;

  const files: { name: string; content: string }[] = [];
  for (const report of taxPacketReports(year)) {
    const result = await reportCsv(business, new URLSearchParams(report.query));
    if ("error" in result) {
      return NextResponse.json({ error: `${report.title}: ${result.error}` }, { status: 500 });
    }
    files.push({ name: `${folder}/${report.file}.csv`, content: result.csv });
  }

  return new NextResponse(Buffer.from(zipFiles(files)), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${folder}.zip"`,
    },
  });
}
