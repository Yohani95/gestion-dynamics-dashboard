"use client";

import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";

const AppShell = dynamic(() => import("./AppShell"), {
  loading: () => (
    <div className="flex min-h-screen items-center justify-center bg-zinc-50">
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-zinc-300 border-t-zinc-800" />
    </div>
  ),
});

export default function ConditionalAppShell({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();

  if (pathname === "/login") {
    return <>{children}</>;
  }

  return <AppShell>{children}</AppShell>;
}
