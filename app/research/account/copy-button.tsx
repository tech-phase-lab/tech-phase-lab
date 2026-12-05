"use client";
import { useEffect, useState } from "react";

/** Copies one number; the label reads 「コピーしました」 / "Copied" for 2 seconds (owner pack pro-thanks-1205). */
export default function CopyButton({ ja, value, className }: { ja: boolean; value: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => { if (!copied) return; const id = setTimeout(() => setCopied(false), 2000); return () => clearTimeout(id); }, [copied]);
  async function copy() {
    try { await navigator.clipboard.writeText(value); setCopied(true); }
    catch {
      // Older browsers: select the text in a hidden field and copy it.
      const field = document.createElement("textarea"); field.value = value; field.setAttribute("readonly", ""); field.style.position = "fixed"; field.style.opacity = "0";
      document.body.appendChild(field); field.select();
      try { if (document.execCommand("copy")) setCopied(true); } finally { field.remove(); }
    }
  }
  return <button type="button" className={className} data-copy={value} onClick={() => void copy()}>{copied ? (ja ? "コピーしました" : "Copied") : (ja ? "コピー" : "Copy")}</button>;
}
