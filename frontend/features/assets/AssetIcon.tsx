const paths = {
  plus: "M12 5v14M5 12h14",
  search: "M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0Zm-2 5.4 5 5",
  reset: "M3 4v6h6M3.6 10a8.5 8.5 0 1 1 .7 6",
  download: "M12 3v12m-5-5 5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4",
  shield: "M12 2 4 5v6c0 5 4 9 8 11 4-2 8-6 8-11V5l-8-3ZM8.8 11.7l2.2 2.2 4.5-4.6",
  bell: "M5 10a7 7 0 0 1 14 0c0 4 2 5 2 7H3c0-2 2-3 2-7Zm5 10a2.5 2.5 0 0 0 4 0",
  edit: "m4 15 12-12a2.1 2.1 0 0 1 3 0l2 2a2.1 2.1 0 0 1 0 3L9 20l-6 1 1-6Zm10-10 5 5M14 21h7",
  calendar: "M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM7 3v4m10-4v4M3 10h18M7 14h2m3 0h2",
  check: "m4.5 12.5 5 5 10-11",
  back: "M20 12H4m7-7-7 7 7 7",
  arrow: "M4 12h16m-7-7 7 7-7 7",
  "chevron-left": "m15 6-6 6 6 6",
  "chevron-right": "m9 6 6 6-6 6",
  close: "m6 6 12 12M6 18 18 6",
  phone: "M8 2h8a2.5 2.5 0 0 1 2.5 2.5v15A2.5 2.5 0 0 1 16 22H8a2.5 2.5 0 0 1-2.5-2.5v-15A2.5 2.5 0 0 1 8 2Zm2 3h4m-3 14h2",
  tablet: "M6 3h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm5 15h2",
  laptop: "M4 16V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v10M3 16h18l1 2a1.5 1.5 0 0 1-1.5 2h-17A1.5 1.5 0 0 1 2 18l1-2Zm7 1h4",
  accessory: "M4 10a8 8 0 0 1 16 0v4M4 10v4m3-2H5a2 2 0 0 0-2 2v4a2 2 0 0 0 2 2h2V12Zm10 0h2a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2v-8Z",
  all: "m12 3 10 5-10 5L2 8l10-5Zm-10 9 10 5 10-5M2 16l10 5 10-5",
};

export function AssetIcon({ name }: { name: keyof typeof paths }) {
  return <svg className="asset-icon" aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none"
    stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}
