"use client";

import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

export default function QueryProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [queryClient] = useState(() => {
    const client = new QueryClient();
    const relatedMessageCacheDefaults = {
      staleTime: Infinity,
      gcTime: 15 * 60_000,
    };
    client.setQueryDefaults(["message-deletion"], relatedMessageCacheDefaults);
    client.setQueryDefaults(["message-reactions"], relatedMessageCacheDefaults);
    return client;
  });

  return (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}
