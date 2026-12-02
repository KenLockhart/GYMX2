"use client";

export function PrintButton() {
  return (
    <button className="btn-primary print:hidden" type="button" onClick={() => window.print()}>
      Print this page
    </button>
  );
}
