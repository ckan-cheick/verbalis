"use client";

import React, { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { I18nProvider } from "@/components/i18n-provider";
import { MotionStyle } from "@/components/keyframery/motion-style";
import { ToastRegion } from "@/components/keyframery/toast";
import { ThemeProvider } from "@/components/theme-provider";

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 15_000,
            retry: 1,
            refetchOnWindowFocus: false,
          },
        },
      })
  );
  return (
    <QueryClientProvider client={queryClient}>
      <I18nProvider>
        <ThemeProvider>
          <MotionStyle />
          {children}
          <ToastRegion />
        </ThemeProvider>
      </I18nProvider>
    </QueryClientProvider>
  );
}
