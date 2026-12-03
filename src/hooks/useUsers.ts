"use client";

import { useEffect, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { QUERY_KEYS } from "../lib";
import { ChatUser } from "../types";
import type { ChatConversation, ChatMessage } from "../types";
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
        data: { session },
        error: authError,
      } = await supabase.auth.getSession();

      if (authError) throw authError;

      if (!session?.user || session.user.id !== currentUserId) {
        throw new Error("Authentication is not ready for loading users.");
      }

      const { data, error } = await supabase
        .from("profiles")
        .select("id, username, full_name, avatar_url")
        .order("full_name", { ascending: true, nullsFirst: false });

      if (error) throw error;

      return (data ?? []) as ChatUser[];
    },

    staleTime: 2 * 60_000,
    gcTime: 15 * 60_000,
    refetchOnMount: true,
    refetchOnWindowFocus: false,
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
        (payload) => {
          if (!active) return;

          const profile = (payload.eventType === "DELETE"
            ? payload.old
            : payload.new) as ChatUser;
          if (!profile.id) return;

          if (payload.eventType === "DELETE") {
            queryClient.removeQueries({ queryKey: ["profile", profile.id], exact: true });
            queryClient.setQueryData<ChatUser[]>(queryKey, (users) =>
              users?.filter((user) => user.id !== profile.id),
            );
            queryClient.setQueriesData<ChatConversation[]>(
              { queryKey: ["conversations"] },
              (conversations) => conversations?.map((conversation) => ({
                ...conversation,
                group_members: conversation.group_members?.map((member) =>
                  member.id === profile.id
                    ? { ...member, username: null, full_name: null, avatar_url: null }
                    : member,
                ),
              })),
            );
            queryClient.setQueriesData(
              { queryKey: ["messages"] },
              (cached: unknown) => {
                const pages = (cached as { pages?: ChatMessage[][] } | undefined)?.pages;
                if (!pages) return cached;
                return {
                  ...(cached as object),
                  pages: pages.map((page) => page.map((message) =>
                    message.sender_id === profile.id
                      ? {
                          ...message,
                          sender_profile: {
                            id: profile.id,
                            username: null,
                            full_name: null,
                            avatar_url: null,
                          },
                        }
                      : message,
                  )),
                };
              },
            );
            return;
          }

          queryClient.setQueryData(["profile", profile.id], profile);
          queryClient.setQueryData<ChatUser[]>(queryKey, (users) => {
            if (!users) return users;
            const exists = users.some((user) => user.id === profile.id);
            const next = exists
              ? users.map((user) => user.id === profile.id ? { ...user, ...profile } : user)
              : [...users, profile];
            return next.sort((first, second) =>
              (first.full_name ?? "").localeCompare(second.full_name ?? ""),
            );
          });
          queryClient.setQueriesData<ChatConversation[]>(
            { queryKey: ["conversations"] },
            (conversations) => conversations?.map((conversation) => ({
              ...conversation,
              group_members: conversation.group_members?.map((member) =>
                member.id === profile.id
                  ? {
                      ...member,
                      username: profile.username,
                      full_name: profile.full_name,
                      avatar_url: profile.avatar_url,
                    }
                  : member,
              ),
              ...(conversation.other_user_id === profile.id
                ? {
                    other_user_username: profile.username ?? "",
                    other_user_avatar: profile.avatar_url ?? "",
                    name: profile.full_name || profile.username || "User",
                  }
                : {}),
            })),
          );
          queryClient.setQueriesData(
            { queryKey: ["messages"] },
            (cached: unknown) => {
              const pages = (cached as { pages?: ChatMessage[][] } | undefined)?.pages;
              if (!pages) return cached;
              return {
                ...(cached as object),
                pages: pages.map((page) => page.map((message) =>
                  message.sender_id === profile.id
                    ? { ...message, sender_profile: profile }
                    : message,
                )),
              };
            },
          );
        },
      )
      .subscribe((status) => {
        if (active) console.log("Profiles realtime status:", status);
      });

    return () => {
      active = false;
      void supabase.removeChannel(channel);
    };
  }, [currentUserId, queryClient, queryKey, supabase]);

  return usersQuery;
}
