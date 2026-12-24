"use client";

import { RootCrashScreen } from "@/components/root-crash-screen";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <RootCrashScreen error={error} onRetry={reset} />;
}
