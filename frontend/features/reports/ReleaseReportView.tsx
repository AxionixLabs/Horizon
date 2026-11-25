import { useEffect, useMemo, useRef } from "react";
import type { TestReport } from "../../../src/test-reports/types.js";
import { renderTestReportDocument } from "../../../src/test-reports/document.js";
import { mountReportInteractions } from "./report-interactions.js";
import "../../public/release-report.css";

export function ReleaseReportView({ report, embedded = false }: { report: TestReport; embedded?: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  // All report values and links are escaped by the shared document renderer.
  const html = useMemo(() => renderTestReportDocument(report), [report]);
  const markup = useMemo(() => ({ __html: html }), [html]);
  useEffect(() => root.current ? mountReportInteractions(root.current) : undefined, [markup]);
  return <div className={`rd-document release-report${embedded ? " is-embedded" : ""}`} ref={root} dangerouslySetInnerHTML={markup} />;
}
