"use client";
import qrcode from "qrcode-generator";
import { useMemo } from "react";

/** The card's QR code to techphase.app (owner pack share-board-2-1201 §4), drawn here with the library RESOLUTE's wallpaper already uses
 * (no outside QR service). A two-module quiet zone inside the white rounded box (the box is light all round), so the modules stay as large
 * as the ~56px box allows and a phone camera reads it off the screen and off the saved image. Error correction M. */
export const QR_MARGIN = 2;
export function qrModules(value: string): { count: number; d: string } {
  const code = qrcode(0, "M");
  code.addData(value);
  code.make();
  const count = code.getModuleCount();
  let d = "";
  for (let row = 0; row < count; row++) for (let col = 0; col < count; col++) if (code.isDark(row, col)) d += `M${col + QR_MARGIN} ${row + QR_MARGIN}h1v1h-1z`;
  return { count, d };
}
export default function ShareQr({ value, label }: { value: string; label: string }) {
  const { count, d } = useMemo(() => qrModules(value), [value]);
  const size = count + QR_MARGIN * 2;
  return <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} shapeRendering="crispEdges">
    <rect width={size} height={size} fill="#fff" />
    <path d={d} fill="#000" />
  </svg>;
}
