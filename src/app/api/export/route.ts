import { NextRequest, NextResponse } from "next/server";
import { getActiveBusiness } from "../../../lib/business";
import { reportCsv } from "../../../lib/exportCsv";

export async function GET(request: NextRequest) {
  const business = await getActiveBusiness();
  if (!business) return NextResponse.json({ error: "No business" }, { status: 400 });

  const result = await reportCsv(business, request.nextUrl.searchParams);
  if ("error" in result) return NextResponse.json({ error: result.error }, { status: 400 });

  return new NextResponse(result.csv, {
    headers: {
      "Content-Type": "text/csv",
      "Content-Disposition": `attachment; filename="${result.filename}"`,
    },
  });
}
