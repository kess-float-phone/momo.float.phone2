"use client";

import { RootCrashScreen } from "@/components/root-crash-screen";

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="zh-TW">
      <body style={{ margin: 0 }}>
        <RootCrashScreen error={error} onRetry={reset} />
      </body>
    </html>
  );
}
