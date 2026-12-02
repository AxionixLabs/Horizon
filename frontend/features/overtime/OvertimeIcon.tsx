const paths = {
  plus: "M12 5v14M5 12h14", close: "m6 6 12 12M18 6 6 18", left: "m14 6-6 6 6 6", right: "m10 6 6 6-6 6", down: "m6 9 6 6 6-6",
  download: "M12 3v12m-5-5 5 5 5-5M5 15v5h14v-5", list: "M8 6h12M8 12h12M8 18h12M3 6h1M3 12h1M3 18h1",
  calendar: "M5 4h14v17H5ZM8 2v5m8-5v5M5 10h14", search: "M21 21l-5-5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0",
  person: "M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M4 21v-2a8 8 0 0 1 16 0v2", layers: "m3 8 9-5 9 5-9 5ZM3 13l9 5 9-5M3 18l9 5 9-5",
  trash: "M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7",
  sheet: "M6 3h9l4 4v14H6ZM15 3v5h4M9 12h7M9 16h7m-4-4v7",
} as const;
export function OvertimeIcon({ name }: { name: keyof typeof paths }) { return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>; }
