import { useEffect, useMemo, useRef } from "react";
import type { TestReport } from "../../../src/test-reports/types.js";
import { renderTestReportDocument } from "../../../src/test-reports/document.js";
import { mountReportInteractions } from "./report-interactions.js";
import "../../public/release-report.css";

export function ReleaseReportView({ report }: { report: TestReport }) {
  const root = useRef<HTMLDivElement>(null);
  // All report values and links are escaped by the shared document renderer.
  const markup = useMemo(() => ({ __html: renderTestReportDocument(report) }), [report]);
  useEffect(() => root.current ? mountReportInteractions(root.current) : undefined, [markup]);
  return <div className="rd-document release-report" ref={root} dangerouslySetInnerHTML={markup} />;
}
