"use client";

import { createClient } from "@/src/lib";
import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { ChatConversation, ChatMessage } from "../types";
import { getSignedAttachmentUrl } from "@/src/utils/signedAttachmentUrls";
import {
  messageDeletionKey,
  patchCachedMessage,
  patchCachedMessageStatus,
  upsertCachedMessage,
  updateConversationPreview,
} from "./messageCache";
import {
  applyMessageReactionChange,
  ensureMessageReactionCache,
  isMessageReactionChangeNew,
  type MessageReactionData,
  type MessageReactionRow,
} from "./useMessageReaction";

const pendingDeliveryRequests = new Map<string, Promise<void>>();

export function useRealtimeConversations(
  userId: string,
  conversationIds: string[],
) {
  const supabase = useMemo(() => createClient(), []);
  const queryClient = useQueryClient();

  // Rebuild message subscriptions when the user joins a conversation.
  const [membershipVersion, setMembershipVersion] = useState(0);

  // 1. Refresh membership state when this user's membership changes.
  useEffect(() => {
    if (!userId) return;

    const membershipChannel = supabase
      .channel(`user-memberships:${userId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "conversation_members",
          filter: `user_id=eq.${userId}`,
        },
        (payload) => {
          setMembershipVersion((version) => version + 1);

          const membership = (
            payload.eventType === "DELETE" ? payload.old : payload.new
          ) as { conversation_id?: string };
          if (membership.conversation_id) {
            void queryClient.invalidateQueries({
              queryKey: [
                "conversation-group-members",
                membership.conversation_id,
                userId,
              ],
              exact: true,
            });
          }

          void queryClient.invalidateQueries({
            queryKey: ["conversations", userId],
            exact: true,
          });
        },
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "message_deletions",
          filter: `user_id=eq.${userId}`,
        },
        (payload) => {
          const isDeleted = payload.eventType !== "DELETE";
          const deletion = (isDeleted ? payload.new : payload.old) as {
            message_id?: string;
          };
          if (!deletion.message_id) return;
          queryClient.setQueryData(
            messageDeletionKey(deletion.message_id, userId),
            isDeleted,
          );

          for (const query of queryClient.getQueryCache().findAll({
            queryKey: ["messages"],
          })) {
            const conversationId = query.queryKey[1];
            if (typeof conversationId !== "string") continue;
            const cached = query.state.data as
              | { pages?: ChatMessage[][] }
              | undefined;
            const message = cached?.pages
              ?.flat()
              .find((item) => item.id === deletion.message_id);
            if (!message || message.deleted_for_me === isDeleted) continue;

            patchCachedMessage(queryClient, conversationId, message.id, {
              deleted_for_me: isDeleted,
            });
          }

          queryClient.setQueriesData<ChatConversation[]>(
            { queryKey: ["conversations"] },
            (conversations) =>
              conversations?.map((conversation) =>
                conversation.last_message_id === deletion.message_id
                  ? { ...conversation, is_deleted_for_me: isDeleted }
                  : conversation,
              ),
          );
        },
      )
      .subscribe((status) => {
        console.log("Membership realtime status:", status);
      });

    return () => {
      void supabase.removeChannel(membershipChannel);
    };
  }, [userId, supabase, queryClient]);

  // 2. One channel handles messages, reactions, and conversation changes for
  // all conversations this user belongs to.
  useEffect(() => {
    if (!userId || conversationIds.length === 0) return;

    let active = true;
    let channel: ReturnType<typeof supabase.channel> | null = null;
    const conversationKey = ["conversations", userId];

    const setupSubscriptions = () => {
      if (!active) return;
      const conversationIdSet = new Set(conversationIds);
      let newChannel = supabase.channel(
        `user-conversations:${userId}:${membershipVersion}`,
      );

      // Receipt updates use one channel binding, then route by the row's
      // conversation_id. This avoids relying on a Postgres Changes filter for
      // UPDATE events while preserving RLS-based visibility for this user.
      newChannel = newChannel.on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "messages",
        },

        (payload) => {
          const updated = payload.new as ChatMessage;
          const conversationId = updated.conversation_id;
          if (process.env.NODE_ENV === "development") {
            console.debug("[read-receipt] realtime message update", {
              id: updated.id,
              conversationId,
              senderId: updated.sender_id,
              readAt: updated.read_at,
              conversationSubscribed: conversationIdSet.has(conversationId),
            });
          }
          if (
            !updated.id ||
            !conversationId ||
            !conversationIdSet.has(conversationId)
          ) {
            return;
          }

          patchCachedMessageStatus(queryClient, conversationId, updated);
          if (process.env.NODE_ENV === "development") {
            console.debug("[read-receipt] realtime cache patch applied", {
              id: updated.id,
              conversationId,
              readAt: updated.read_at,
            });
          }

          queryClient.setQueryData<ChatConversation[]>(
            conversationKey,
            (conversations) =>
              conversations?.map((conversation) => {
                if (
                  conversation.id !== conversationId ||
                  conversation.last_message_id !== updated.id
                ) {
                  return conversation;
                }

                const isDeleted = updated.is_deleted_for_everyone === true;
                return {
                  ...conversation,
                  last_message_delivered: isDeleted
                    ? false
                    : conversation.last_message_delivered ||
                      !!updated.delivered_at,
                  last_message_read: isDeleted
                    ? false
                    : conversation.last_message_read || !!updated.read_at,
                  ...(updated.is_deleted_for_everyone !== undefined
                    ? {
                        is_deleted_for_everyone: isDeleted,
                        is_deleted: isDeleted || conversation.is_deleted_for_me,
                        last_message: isDeleted ? "" : updated.content || "",
                        last_message_type: isDeleted
                          ? "deleted"
                          : updated.message_type || "text",
                        last_message_media_url: isDeleted
                          ? null
                          : (updated.sticker_url ?? null),
                      }
                    : {}),
                };
              }),
          );
        },
      );

      for (const conversationId of conversationIds) {
        newChannel = newChannel.on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "conversation_members",
            filter: `conversation_id=eq.${conversationId}`,
          },
          (payload) => {
            const member = (
              payload.eventType === "DELETE" ? payload.old : payload.new
            ) as { user_id?: string };
            // The dedicated user-membership channel handles this user's own
            // joins, bans and removals. This listener covers other members.
            if (!member.user_id || member.user_id === userId) return;
            void queryClient.invalidateQueries({
              queryKey: ["conversation-group-members", conversationId, userId],
              exact: true,
            });
          },
        );

        // Insert/update the new message in any cached chat without refetching
        // all loaded pages and their related metadata.
        newChannel = newChannel.on(
          "postgres_changes",
          {
            event: "INSERT",
            schema: "public",
            table: "messages",
            filter: `conversation_id=eq.${conversationId}`,
          },
          async (payload) => {
            const message = payload.new as ChatMessage;
            ensureMessageReactionCache(queryClient, message.id, userId);
            updateConversationPreview(queryClient, message, userId, true);

            const messageQueryKey = ["messages", conversationId] as const;
            const messageQuery = queryClient.getQueryCache().find({
              queryKey: messageQueryKey,
              exact: true,
            });
            if (messageQuery?.state.data) {
              const cachedPages = queryClient.getQueryData<{
                pages: ChatMessage[][];
              }>(messageQueryKey);
              const existing = cachedPages?.pages
                .flat()
                .find((cached) => cached.id === message.id);
              const cachedConversation = queryClient
                .getQueryData<ChatConversation[]>(conversationKey)
                ?.find((item) => item.id === conversationId);
              const groupMember = cachedConversation?.group_members?.find(
                (member) => member.id === message.sender_id,
              );
              const senderProfile =
                existing?.sender_profile ??
                (groupMember
                  ? {
                      id: groupMember.id,
                      username: groupMember.username,
                      full_name: groupMember.full_name,
                      avatar_url: groupMember.avatar_url,
                    }
                  : cachedConversation?.other_user_id === message.sender_id
                    ? {
                        id: message.sender_id,
                        username: cachedConversation.other_user_username,
                        full_name: cachedConversation.name,
                        avatar_url: cachedConversation.other_user_avatar,
                      }
                    : null);
              const isObserved = (messageQuery.getObserversCount?.() ?? 0) > 0;
              let attachmentUrl = existing?.attachment_url ?? null;
              if (isObserved && message.attachment_path && !attachmentUrl) {
                try {
                  attachmentUrl = await getSignedAttachmentUrl(
                    message.attachment_path,
                  );
                } catch (error) {
                  console.error(
                    "Realtime attachment URL signing failed:",
                    error,
                  );
                }
              }
              const replyToMessage = message.reply_to_id
                ? (cachedPages?.pages
                    .flat()
                    .find((cached) => cached.id === message.reply_to_id) ??
                  null)
                : null;
              upsertCachedMessage(queryClient, conversationId, {
                ...message,
                content: message.content || "",
                attachment_url: attachmentUrl,
                sender_profile: senderProfile,
                reply_to_message: replyToMessage,
                deleted_for_me: false,
                status: message.read_at
                  ? "read"
                  : message.delivered_at
                    ? "delivered"
                    : "sent",
              });
            }

            if (message.sender_id !== userId) {
              let pendingDelivery = pendingDeliveryRequests.get(conversationId);
              if (!pendingDelivery) {
                const deliveryRequest = Promise.resolve(
                  supabase.rpc("mark_conversation_messages_delivered", {
                    p_conversation_id: conversationId,
                  }),
                )
                  .then(({ error }) => {
                    if (error) throw error;
                  })
                  .catch((error) => {
                    console.error("Delivery receipt failed:", error);
                  })
                  .finally(() =>
                    pendingDeliveryRequests.delete(conversationId),
                  );
                pendingDelivery = deliveryRequest;
                pendingDeliveryRequests.set(conversationId, deliveryRequest);
              }
              await pendingDelivery;
            }
          },
        );

        newChannel = newChannel.on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "message_reactions",
            filter: `conversation_id=eq.${conversationId}`,
          },
          (payload) => {
            const isDelete = payload.eventType === "DELETE";
            const reaction = (isDelete ? payload.old : payload.new) as
              | MessageReactionRow
              | undefined;
            if (!reaction?.message_id || !reaction.user_id) return;

            const reactionKey = [
              "message-reactions",
              reaction.message_id,
              userId,
            ] as const;
            ensureMessageReactionCache(
              queryClient,
              reaction.message_id,
              userId,
            );
            let changed = false;
            queryClient.setQueryData<MessageReactionData>(
              reactionKey,
              (current) => {
                if (!current) return current;
                changed = isMessageReactionChangeNew(
                  current,
                  reaction,
                  isDelete,
                );
                return changed
                  ? applyMessageReactionChange(current, reaction, isDelete)
                  : current;
              },
            );

            if (reaction.user_id === userId && changed) {
              void queryClient.invalidateQueries({
                queryKey: ["my-top-reactions", userId],
                exact: true,
              });
            }
          },
        );

        newChannel = newChannel.on(
          "postgres_changes",
          {
            event: "UPDATE",
            schema: "public",
            table: "conversations",
            filter: `id=eq.${conversationId}`,
          },
          (payload) => {
            const updated = payload.new as {
              id?: string;
              title?: string | null;
              avatar_url?: string | null;
            };
            if (updated.id !== conversationId) return;

            queryClient.setQueryData(
              conversationKey,
              (old: ChatConversation[] | undefined) =>
                old?.map((conversation) =>
                  conversation.id !== conversationId
                    ? conversation
                    : {
                        ...conversation,
                        ...(typeof updated.title === "string"
                          ? { name: updated.title }
                          : {}),
                        ...(updated.avatar_url !== undefined
                          ? {
                              avatar_url: updated.avatar_url,
                              avatar: updated.avatar_url ?? "",
                            }
                          : {}),
                      },
                ),
            );
          },
        );
      }

      if (!active) return;

      channel = newChannel;

      channel.subscribe((status, error) => {
        console.log("USER CONVERSATIONS REALTIME STATUS:", status, error);
      });
    };

    setupSubscriptions();

    return () => {
      active = false;

      if (channel) {
        void supabase.removeChannel(channel);
      }
    };
  }, [userId, supabase, queryClient, membershipVersion, conversationIds]);
}
