import type { CSSProperties } from "react";

/** Inline style that gives a `.badge-tint` element its colour. */
export const tint = (color: string) => ({ "--tint": color }) as CSSProperties;
