// "use client";

// import { QUERY_KEYS } from "../lib";
// import { ChatUser } from "../types";
// import { createClient } from "@/src/lib";
// import { useQuery } from "@tanstack/react-query";

// export function useUsers() {
//   const supabase = createClient();

//   return useQuery({
//     queryKey: QUERY_KEYS.users,
//     queryFn: async () => {
//       const { data, error } = await supabase
//         .from("profiles")
//         .select("id, username, full_name, avatar_url")
//         .order("full_name", { ascending: true, nullsFirst: false });

//       if (error) throw error;

//       return (data ?? []) as ChatUser[];
//     },
//     staleTime: 30_000,
//     retry: 1,
//   });
// }
"use client";

import { useEffect, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { QUERY_KEYS } from "../lib";
import { ChatUser } from "../types";
import { createClient } from "@/src/lib";

export function useUsers(currentUserId?: string) {
  const supabase = useMemo(() => createClient(), []);
  const queryClient = useQueryClient();

  // const queryKey = [...QUERY_KEYS.users, currentUserId] as const;
  const queryKey = useMemo(
    () => [...QUERY_KEYS.users, currentUserId] as const,
    [currentUserId],
  );

  const usersQuery = useQuery({
    queryKey,
    enabled: Boolean(currentUserId),

    queryFn: async () => {
      // Confirm the browser client has the expected authenticated user.
      const {
        data: { user },
        error: authError,
      } = await supabase.auth.getUser();

      if (authError) throw authError;

      if (!user || user.id !== currentUserId) {
        throw new Error("Authentication is not ready for loading users.");
      }

      const { data, error } = await supabase
        .from("profiles")
        .select("id, username, full_name, avatar_url")
        .order("full_name", { ascending: true, nullsFirst: false });

      if (error) throw error;

      return (data ?? []) as ChatUser[];
    },

    staleTime: 0,
    refetchOnMount: "always",
    retry: 1,
  });

  useEffect(() => {
    if (!currentUserId) return;

    let active = true;

    const channel = supabase
      .channel(`profiles-list-${currentUserId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "profiles",
        },
        () => {
          if (!active) return;

          void queryClient.invalidateQueries({
            queryKey,
          });
        },
      )
      .subscribe((status) => {
        // Refetch after the listener is ready, so changes that happened
        // during initial loading are not left out of the list.
        if (active && status === "SUBSCRIBED") {
          void queryClient.invalidateQueries({
            queryKey,
          });
        }
      });

    return () => {
      active = false;
      void supabase.removeChannel(channel);
    };
  }, [currentUserId, queryClient, supabase]);

  return usersQuery;
}
