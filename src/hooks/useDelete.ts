"use client";

import { createClient } from "../lib";
import { useMutation, useQueryClient } from "@tanstack/react-query";

type CachedMessage = {
  id: string;
  is_deleted_for_everyone?: boolean;
  deleted_for_me?: boolean;
  [key: string]: unknown;
};

type CachedMessagePages = {
  pages: CachedMessage[][];
  pageParams: unknown[];
  [key: string]: unknown;
};

export function useDeleteMessage() {
  const supabase = createClient();
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: ["deleteMessage"],

    mutationFn: async ({
      messageId,
      messageIds,
      mediaGroupId,
      conversationId,
      deleteForEveryone,
    }: {
      messageId: string;
      messageIds?: string[];
      mediaGroupId?: string | null;
      conversationId: string;
      deleteForEveryone: boolean;
    }) => {
      let targetMessageIds = [
        ...new Set(messageIds?.length ? messageIds : [messageId]),
      ];

      const {
        data: { user },
        error: authError,
      } = await supabase.auth.getUser();

      if (authError || !user) {
        throw new Error("You must be logged in.");
      }

      if (deleteForEveryone) {
        // Only the original sender can delete for everyone.
        let request = supabase
          .from("messages")
          .update({
            is_deleted_for_everyone: true,
            media_group_deleted: Boolean(mediaGroupId),
            deleted_at: new Date().toISOString(),
          })
          .eq("conversation_id", conversationId)
          .eq("sender_id", user.id);

        request = mediaGroupId
          ? request.eq("media_group_id", mediaGroupId)
          : request.in("id", targetMessageIds);

        const { data, error } = await request.select("id");

        if (error) throw error;

        if (
          !data?.length ||
          (!mediaGroupId && data.length !== targetMessageIds.length)
        ) {
          throw new Error(
            "This message could not be deleted. It may not exist, may already be deleted, or may belong to another sender.",
          );
        }
        targetMessageIds = data.map((row) => row.id);
      } else {
        // Hide the message only for the current user.
        if (mediaGroupId) {
          const { data, error } = await supabase
            .from("messages")
            .select("id")
            .eq("conversation_id", conversationId)
            .eq("media_group_id", mediaGroupId);

          if (error) throw error;
          targetMessageIds = (data ?? []).map((row) => row.id);
          if (targetMessageIds.length === 0) {
            throw new Error("This image group could not be found.");
          }
        }

        const { error } = await supabase.from("message_deletions").upsert(
          targetMessageIds.map((targetMessageId) => ({
            message_id: targetMessageId,
            user_id: user.id,
            deleted_at: new Date().toISOString(),
          })),
          {
            onConflict: "message_id,user_id",
            ignoreDuplicates: true,
          },
        );

        if (error) throw error;
      }

      return {
        messageId,
        messageIds: targetMessageIds,
        mediaGroupId,
        conversationId,
        deleteForEveryone,
      };
    },

    onSuccess: ({ messageIds, mediaGroupId, conversationId, deleteForEveryone }) => {
      const queryKey = ["messages", conversationId];
      const deletedIds = new Set(messageIds);

      // Keep the message in the cache and mark it as deleted.
      queryClient.setQueryData<CachedMessagePages>(queryKey, (old) => {
        if (!old?.pages) return old;

        return {
          ...old,
          pages: old.pages.map((page) =>
            page.map((message) => {
              if (!deletedIds.has(message.id)) return message;

              return deleteForEveryone
                ? {
                    ...message,
                    is_deleted_for_everyone: true,
                    media_group_deleted: Boolean(mediaGroupId),
                  }
                : {
                    ...message,
                    deleted_for_me: true,
                  };
            }),
          ),
        };
      });

      void queryClient.invalidateQueries({
        queryKey,
        exact: true,
      });

      void queryClient.invalidateQueries({
        queryKey: ["conversations"],
      });
    },
  });
}
