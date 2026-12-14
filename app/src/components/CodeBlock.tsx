import { useEffect, useState } from "react";

import { copyText } from "../lib/hooks";

export function CodeBlock({ file, code, className = "" }: { file: string; code: string; className?: string }) {
  const [copied, setCopied] = useState<"idle" | "done" | "failed">("idle");
  useEffect(() => {
    if (copied === "idle") return;
    const t = window.setTimeout(() => setCopied("idle"), 1600);
    return () => window.clearTimeout(t);
  }, [copied]);

  return (
    <div className={`code ${className}`.trim()}>
      <div className="code__bar">
        <span>{file}</span>
        <button
          type="button"
          className="code__copy"
          onClick={async () => setCopied((await copyText(code)) ? "done" : "failed")}
        >
          {copied === "done" ? "Copied" : copied === "failed" ? "Select and copy" : "Copy"}
        </button>
      </div>
      <pre>
        <code>{code}</code>
      </pre>
    </div>
  );
}
