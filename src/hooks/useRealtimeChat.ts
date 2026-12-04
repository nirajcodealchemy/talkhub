"use client";

import { createClient } from "@/src/lib";
import { useEffect, useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { ChatConversation, ChatMessage } from "../types";
import { getSignedAttachmentUrl } from "@/src/utils/signedAttachmentUrls";
import {
  buildMediaGroupReplyPreview,
  type MessageWithDeletionRows,
} from "@/src/utils/mediaGroupReplyPreview";
import {
  patchConversationMessageDeletion,
  patchCachedMessageStatus,
  updateConversationPreview,
  upsertCachedMessage,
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
        () => {
          void queryClient.invalidateQueries({
            queryKey: ["conversations", userId],
            exact: true,
          });
        },
      )

      .subscribe((status) =>
        console.log("Membership realtime status:", status),
      );

    return () => {
      void supabase.removeChannel(membershipChannel);
    };
  }, [userId, supabase, queryClient]);

  // 2. Subscribe using IDs already returned by get_user_conversations.

  useEffect(() => {
    if (!userId || conversationIds.length === 0) return;

    let active = true;
    let channel: ReturnType<typeof supabase.channel> | null = null;

    const conversationKey = ["conversations", userId];

    const setupSubscriptions = () => {
      if (!active) return;
      let newChannel = supabase.channel(`user-conversations:${userId}`);

      // This table is user-scoped rather than conversation-scoped. Register
      // one listener so each deletion event is handled once, even when the
      // user belongs to many conversations.
      newChannel = newChannel.on(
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
          const deletedMessageId = deletion.message_id;
          queryClient.setQueryData(
            ["message-deletion", deletedMessageId, userId],
            isDeleted,
          );
          queryClient.setQueriesData<MessageWithDeletionRows[]>(
            { queryKey: ["media-group-reply"] },
            (rows) =>
              rows?.map((row) =>
                row.id === deletedMessageId
                  ? {
                      ...row,
                      deleted_for_me: isDeleted,
                      message_deletions: isDeleted
                        ? [{ message_id: deletedMessageId }]
                        : [],
                    }
                  : row,
              ),
          );

          for (const cachedQuery of queryClient.getQueryCache().findAll({
            queryKey: ["messages"],
          })) {
            const cachedConversationId = cachedQuery.queryKey[1];
            const cached = cachedQuery.state.data as
              | { pages?: ChatMessage[][] }
              | undefined;
            if (
              typeof cachedConversationId !== "string" ||
              !cached?.pages?.some((page) =>
                page.some((item) => item.id === deletedMessageId),
              )
            )
              continue;

            queryClient.setQueryData<{
              pages: ChatMessage[][];
              pageParams: unknown[];
            }>(["messages", cachedConversationId], (old) =>
              old
                ? {
                    ...old,
                    pages: old.pages.map((page) =>
                      page.map((item) =>
                        item.id === deletedMessageId
                          ? { ...item, deleted_for_me: isDeleted }
                          : item,
                      ),
                    ),
                  }
                : old,
            );
          }

          patchConversationMessageDeletion(queryClient, [deletedMessageId], {
            deleted_for_me: isDeleted,
          });
        },
      );

      for (const conversationId of conversationIds) {
        // INSERT: New messages in this conversation only.

        newChannel = newChannel.on(
          "postgres_changes",
          {
            event: "INSERT",
            schema: "public",
            table: "messages",
            filter: `conversation_id=eq.${conversationId}`,
          },
          async (payload) => {
            const row = payload.new as Record<string, unknown>;
            const messageId = row.id;
            const senderId = row.sender_id;
            const eventConversationId = row.conversation_id;
            const createdAt = row.created_at;
            if (
              typeof messageId !== "string" ||
              typeof senderId !== "string" ||
              typeof eventConversationId !== "string" ||
              typeof createdAt !== "string"
            )
              return;

            const message = {
              ...row,
              id: messageId,
              conversation_id: eventConversationId,
              sender_id: senderId,
              created_at: createdAt,
              content: typeof row.content === "string" ? row.content : "",
              message_type: (row.message_type ??
                "text") as ChatMessage["message_type"],
              reply_to_id:
                typeof row.reply_to_id === "string" ? row.reply_to_id : null,
              read_at: typeof row.read_at === "string" ? row.read_at : null,
              delivered_at:
                typeof row.delivered_at === "string" ? row.delivered_at : null,
              direction: senderId === userId ? "outgoing" : "incoming",
              from_me: senderId === userId,
              is_own: senderId === userId,
              sender_profile:
                queryClient.getQueryData(["profile", senderId]) ?? null,
              attachment_url: null,
              reply_to_message: null,
              deleted_for_me: false,
              status: row.read_at
                ? "read"
                : row.delivered_at
                  ? "delivered"
                  : "sent",
            } as ChatMessage;

            // The active message query already contains sender/reply/deletion
            // metadata. Keep its cache current without refetching that page.
            const messagesKey = ["messages", eventConversationId] as const;
            const hasMessagesCache = !!queryClient.getQueryData(messagesKey);
            const hasActiveObserver =
              (queryClient
                .getQueryCache()
                .find({
                  queryKey: messagesKey,
                  exact: true,
                })
                ?.getObserversCount() ?? 0) > 0;

            if (hasMessagesCache) {
              if (message.reply_to_id) {
                const cachedPages = queryClient.getQueryData<{
                  pages?: ChatMessage[][];
                }>(messagesKey);
                message.reply_to_message =
                  cachedPages?.pages
                    ?.flat()
                    .find((item) => item.id === message.reply_to_id) ?? null;
                const cachedReplyHasGroupPreview =
                  !!message.reply_to_message &&
                  Object.prototype.hasOwnProperty.call(
                    message.reply_to_message,
                    "media_group_reply_preview",
                  );
                if (
                  !message.reply_to_message ||
                  (message.reply_to_message.media_group_id &&
                    !cachedReplyHasGroupPreview)
                ) {
                  const { data: replyRow, error: replyError } = await supabase
                    .from("messages")
                    .select("*")
                    .eq("id", message.reply_to_id)
                    .maybeSingle();
                  if (replyError) {
                    console.error("Realtime reply lookup failed:", replyError);
                  } else if (replyRow) {
                    let deletedForMe = queryClient.getQueryData<boolean>([
                      "message-deletion",
                      replyRow.id,
                      userId,
                    ]);
                    if (deletedForMe === undefined) {
                      const { data: deletion, error: deletionError } =
                        await supabase
                          .from("message_deletions")
                          .select("message_id")
                          .eq("message_id", replyRow.id)
                          .eq("user_id", userId)
                          .maybeSingle();
                      if (deletionError) {
                        console.error(
                          "Realtime reply deletion lookup failed:",
                          deletionError,
                        );
                      } else {
                        deletedForMe = !!deletion;
                        queryClient.setQueryData(
                          ["message-deletion", replyRow.id, userId],
                          deletedForMe,
                        );
                      }
                    }
                    let replyProfile = queryClient.getQueryData<
                      ChatMessage["sender_profile"]
                    >(["profile", replyRow.sender_id]);
                    if (!replyProfile) {
                      const { data: profile, error: profileError } =
                        await supabase
                          .from("profiles")
                          .select("id, full_name, username, avatar_url")
                          .eq("id", replyRow.sender_id)
                          .maybeSingle();
                      if (profileError) {
                        console.error(
                          "Realtime reply profile lookup failed:",
                          profileError,
                        );
                      } else if (profile) {
                        replyProfile = profile;
                        queryClient.setQueryData(
                          ["profile", profile.id],
                          profile,
                        );
                      }
                    }
                    let replyAttachmentUrl: string | null = null;
                    if (
                      replyRow.attachment_path &&
                      hasActiveObserver &&
                      !deletedForMe &&
                      !replyRow.is_deleted_for_everyone
                    ) {
                      try {
                        replyAttachmentUrl = await getSignedAttachmentUrl(
                          replyRow.attachment_path,
                        );
                      } catch (error) {
                        console.error(
                          "Realtime reply attachment URL failed:",
                          error,
                        );
                      }
                    }
                    let mediaGroupReplyPreview = null;
                    if (replyRow.media_group_id) {
                      const groupCacheKey = [
                        "media-group-reply",
                        eventConversationId,
                        replyRow.media_group_id,
                      ] as const;
                      let groupRows =
                        queryClient.getQueryData<MessageWithDeletionRows[]>(
                          groupCacheKey,
                        );
                      if (!groupRows) {
                        const { data: fetchedGroupRows, error: groupError } =
                          await supabase
                            .from("messages")
                            .select("*, message_deletions(message_id)")
                            .eq("conversation_id", eventConversationId)
                            .eq("media_group_id", replyRow.media_group_id)
                            .order("media_group_order", {
                              ascending: true,
                              nullsFirst: false,
                            })
                            .order("created_at", { ascending: true });
                        if (groupError) {
                          console.error(
                            "Realtime reply media group lookup failed:",
                            groupError,
                          );
                        } else {
                          groupRows = (fetchedGroupRows ?? []) as MessageWithDeletionRows[];
                          queryClient.setQueryData(groupCacheKey, groupRows);
                        }
                      }

                      if (groupRows) {
                        const hiddenGroupIds = new Set<string>();
                        for (const groupRow of groupRows) {
                          const cachedHidden = queryClient.getQueryData<boolean>([
                            "message-deletion",
                            groupRow.id,
                            userId,
                          ]);
                          if (
                            cachedHidden === true ||
                            groupRow.message_deletions?.some(
                              (item) => item.message_id === groupRow.id,
                            )
                          ) {
                            hiddenGroupIds.add(groupRow.id);
                          }
                        }
                        const groupPreview = buildMediaGroupReplyPreview(
                          groupRows,
                          hiddenGroupIds,
                          new Map(),
                        );
                        const previewUrls = new Map<string, string>();
                        if (
                          groupPreview?.thumbnailPath &&
                          hasActiveObserver
                        ) {
                          try {
                            previewUrls.set(
                              groupPreview.thumbnailPath,
                              await getSignedAttachmentUrl(
                                groupPreview.thumbnailPath,
                              ),
                            );
                          } catch (error) {
                            console.error(
                              "Realtime reply media thumbnail URL failed:",
                              error,
                            );
                          }
                        }
                        mediaGroupReplyPreview = buildMediaGroupReplyPreview(
                          groupRows,
                          hiddenGroupIds,
                          previewUrls,
                        );
                      }
                    }
                    message.reply_to_message = {
                      ...replyRow,
                      direction:
                        replyRow.sender_id === userId ? "outgoing" : "incoming",
                      from_me: replyRow.sender_id === userId,
                      is_own: replyRow.sender_id === userId,
                      sender_profile: replyProfile ?? null,
                      attachment_url: replyAttachmentUrl,
                      media_group_reply_preview: mediaGroupReplyPreview,
                      reply_to_message: null,
                      deleted_for_me: !!deletedForMe,
                    } as ChatMessage;
                  }
                }
              }
              if (message.attachment_path && hasActiveObserver) {
                try {
                  message.attachment_url = await getSignedAttachmentUrl(
                    String(message.attachment_path),
                  );
                } catch (error) {
                  console.error("Realtime attachment URL failed:", error);
                }
              }
              upsertCachedMessage(queryClient, eventConversationId, message);
              ensureMessageReactionCache(queryClient, messageId, userId);
            }

            updateConversationPreview(
              queryClient,
              message,
              userId,
              senderId !== userId,
            );

            if (senderId !== userId) {
              // Keep delivered ticks: coalesce simultaneous inserts (such as
              // grouped media) into one idempotent conversation RPC.
              const existingRequest =
                pendingDeliveryRequests.get(eventConversationId);
              const deliveryRequest =
                existingRequest ??
                (async () => {
                  try {
                    const { error } = await supabase.rpc(
                      "mark_conversation_messages_delivered",
                      { p_conversation_id: eventConversationId },
                    );
                    if (error) throw error;
                  } catch (error) {
                    console.error("Delivery receipt failed:", error);
                  } finally {
                    pendingDeliveryRequests.delete(eventConversationId);
                  }
                })();
              if (!existingRequest) {
                pendingDeliveryRequests.set(
                  eventConversationId,
                  deliveryRequest,
                );
              }
              await deliveryRequest;
            }
          },
        );

        // UPDATE: Read receipts, delivery receipts and message edits.
        newChannel = newChannel.on(
          "postgres_changes",
          {
            event: "UPDATE",
            schema: "public",
            table: "messages",
            filter: `conversation_id=eq.${conversationId}`,
          },
          (payload) => {
            const updated = payload.new as unknown as ChatMessage;
            if (!updated.id || !updated.conversation_id) return;

            patchCachedMessageStatus(
              queryClient,
              updated.conversation_id,
              updated,
            );

            if (updated.is_deleted_for_everyone) {
              queryClient.setQueriesData<MessageWithDeletionRows[]>(
                { queryKey: ["media-group-reply"] },
                (rows) =>
                  rows?.map((row) =>
                    row.id === updated.id
                      ? { ...row, is_deleted_for_everyone: true }
                      : row,
                  ),
              );
              patchConversationMessageDeletion(queryClient, [updated.id], {
                is_deleted_for_everyone: true,
              });
              return;
            }

            // Update the latest message indicators immediately.
            queryClient.setQueryData(
              conversationKey,
              (old: ChatConversation[] | undefined) => {
                if (!old) return old;

                return old.map((conversation) => {
                  if (
                    conversation.id !== updated.conversation_id ||
                    conversation.last_message_id !== updated.id
                  ) {
                    return conversation;
                  }

                  return {
                    ...conversation,
                    last_message_delivered: !!updated.delivered_at,
                    last_message_read: !!updated.read_at,
                    last_message: updated.content,
                    last_message_type: updated.message_type,
                    last_message_media_url: updated.sticker_url ?? null,
                    ...(updated.read_at && updated.sender_id !== userId
                      ? { unread_count: 0 }
                      : {}),
                  };
                });
              },
            );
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
            const reaction = (
              isDelete ? payload.old : payload.new
            ) as MessageReactionRow;
            if (!reaction.message_id || !reaction.user_id) return;
            ensureMessageReactionCache(
              queryClient,
              reaction.message_id,
              userId,
            );
            const key = [
              "message-reactions",
              reaction.message_id,
              userId,
            ] as const;
            queryClient.setQueryData<MessageReactionData>(key, (current) => {
              if (
                !current ||
                !isMessageReactionChangeNew(current, reaction, isDelete)
              )
                return current;
              return applyMessageReactionChange(current, reaction, isDelete);
            });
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
  }, [userId, supabase, queryClient, conversationIds]);
}
