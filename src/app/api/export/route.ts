import { NextRequest, NextResponse } from "next/server";
import { getActiveBusiness } from "../../../lib/business";
import { reportCsv } from "../../../lib/exportCsv";
import { verifiedDownload } from "../../../lib/auth";
import { canEdit } from "../../../lib/access";

export async function GET(request: NextRequest) {
  const business = await getActiveBusiness();
  if (!business) return NextResponse.json({ error: "No business" }, { status: 400 });

  const maskTaxIds = !(await canEdit(business.id)); // viewers get the report without full tax IDs
  if (!maskTaxIds && request.nextUrl.searchParams.get("report") === "vendor-payments") {
    const prompt = await verifiedDownload("/reports/vendor-payments"); // includes payees' tax IDs
    if (prompt) return prompt;
  }
  const result = await reportCsv(business, request.nextUrl.searchParams, { maskTaxIds });
  if ("error" in result) return NextResponse.json({ error: result.error }, { status: 400 });

  return new NextResponse(result.csv, {
    headers: {
      "Content-Type": "text/csv",
      "Content-Disposition": `attachment; filename="${result.filename}"`,
    },
  });
}
