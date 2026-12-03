"use client";

import { createClient } from "../lib";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ChatConversation } from "../types";
import { messageDeletionKey, patchCachedMessage } from "./messageCache";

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
        data: { session },
        error: authError,
      } = await supabase.auth.getSession();

      if (authError || !session?.user) {
        throw new Error("You must be logged in.");
      }
      const user = session.user;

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
        userId: user.id,
      };
    },

    onSuccess: ({ messageIds, mediaGroupId, conversationId, deleteForEveryone, userId }) => {
      const deletedIds = new Set(messageIds);

      if (!deleteForEveryone) {
        for (const id of messageIds) {
          queryClient.setQueryData(messageDeletionKey(id, userId), true);
        }
      }

      for (const id of messageIds) {
        patchCachedMessage(
          queryClient,
          conversationId,
          id,
          deleteForEveryone
            ? {
                is_deleted_for_everyone: true,
                media_group_deleted: Boolean(mediaGroupId),
              }
            : { deleted_for_me: true },
        );
      }

      // Refresh only the conversation summary when this deletion affects its
      // latest message; otherwise the cached sidebar preview is still valid.
      const deletedLatestMessage = queryClient
        .getQueriesData<ChatConversation[]>({ queryKey: ["conversations"] })
        .some(([, conversations]) =>
          conversations?.some(
            (conversation) =>
              conversation.id === conversationId &&
              !!conversation.last_message_id &&
              deletedIds.has(conversation.last_message_id),
          ),
        );

      if (deletedLatestMessage) {
        void queryClient.invalidateQueries({
          queryKey: ["conversations"],
        });
      }
    },
  });
}
