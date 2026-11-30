export const ASSET_CATEGORIES = ["LAND", "BUILDING", "IMPROVEMENT", "EQUIPMENT", "OTHER"] as const;
export type AssetCategory = (typeof ASSET_CATEGORIES)[number];
export const ASSET_CATEGORY_LABELS: Record<AssetCategory, string> = {
  LAND: "Land",
  BUILDING: "Building",
  IMPROVEMENT: "Improvement",
  EQUIPMENT: "Equipment / appliances",
  OTHER: "Other",
};

export const ASSET_CONVENTIONS = ["MID_MONTH", "HALF_YEAR", "FULL_MONTH"] as const;
export type AssetConvention = (typeof ASSET_CONVENTIONS)[number];
export const ASSET_CONVENTION_LABELS: Record<AssetConvention, string> = {
  MID_MONTH: "Mid-month",
  HALF_YEAR: "Half-year",
  FULL_MONTH: "Full month",
};

export type AssetLike = {
  placedInService: Date;
  cost: number; // cents
  lifeYears: number; // 0 = not depreciated
  convention: string;
  disposedAt: Date | null;
};

/**
 * Months of service in `year` (0–12) under the asset's convention:
 *  - MID_MONTH:  half a month in the month placed in service and the month disposed of
 *  - HALF_YEAR:  half a year in the year placed in service and the year disposed of
 *  - FULL_MONTH: from the start of the month placed in service to the start of the month disposed of
 */
export function monthsInService(asset: AssetLike, year: number): number {
  const startYear = asset.placedInService.getUTCFullYear();
  const startMonth = asset.placedInService.getUTCMonth() + 1;
  const endYear = asset.disposedAt?.getUTCFullYear();
  if (year < startYear || (endYear !== undefined && year > endYear)) return 0;
  const first = year === startYear;
  const last = endYear !== undefined && year === endYear;
  let start = 0;
  let end = 12;
  if (asset.convention === "HALF_YEAR") {
    if (first && last) return 6;
    if (first) start = 6;
    if (last) end = 6;
  } else {
    const half = asset.convention === "FULL_MONTH" ? 0 : 0.5;
    if (first) start = startMonth - 1 + half;
    if (last) end = asset.disposedAt!.getUTCMonth() + (asset.convention === "FULL_MONTH" ? 0 : 0.5);
  }
  return Math.max(0, end - start);
}

/**
 * Straight-line depreciation for one asset through `year`, in cents:
 * cost ÷ life per full year, pro-rated by months in service, never past cost.
 */
export function depreciationSchedule(asset: AssetLike, year: number) {
  const startYear = asset.placedInService.getUTCFullYear();
  let prior = 0;
  let current = 0;
  if (asset.lifeYears > 0 && asset.cost > 0) {
    const annual = asset.cost / asset.lifeYears;
    let accumulated = 0;
    for (let y = startYear; y <= year; y++) {
      const amount = Math.min(Math.round((annual * monthsInService(asset, y)) / 12), asset.cost - accumulated);
      if (y < year) prior += amount;
      else current = amount;
      accumulated += amount;
    }
  }
  const accumulated = prior + current;
  return { prior, current, accumulated, netBookValue: asset.cost - accumulated };
}
