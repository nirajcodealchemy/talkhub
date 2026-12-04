"use client";

// import { createClient } from "@/src/lib";
// import { useEffect, useMemo, useState } from "react";
// import { useQueryClient } from "@tanstack/react-query";
// import type { ChatConversation, ChatMessage } from "../types";
// import { getSignedAttachmentUrl } from "@/src/utils/signedAttachmentUrls";
// import {
//   messageDeletionKey,
//   patchCachedMessage,
//   patchCachedMessageStatus,
//   upsertCachedMessage,
//   updateConversationPreview,
// } from "./messageCache";
// import {
//   applyMessageReactionChange,
//   ensureMessageReactionCache,
//   isMessageReactionChangeNew,
//   type MessageReactionData,
//   type MessageReactionRow,
// } from "./useMessageReaction";

// const pendingDeliveryRequests = new Map<string, Promise<void>>();

// export function useRealtimeConversations(
//   userId: string,
//   conversationIds: string[],
// ) {
//   const supabase = useMemo(() => createClient(), []);
//   const queryClient = useQueryClient();

//   // Rebuild message subscriptions when the user joins a conversation.
//   const [membershipVersion, setMembershipVersion] = useState(0);

//   // 1. Refresh membership state when this user's membership changes.
//   useEffect(() => {
//     if (!userId) return;

//     const membershipChannel = supabase
//       .channel(`user-memberships:${userId}`)
//       .on(
//         "postgres_changes",
//         {
//           event: "*",
//           schema: "public",
//           table: "conversation_members",
//           filter: `user_id=eq.${userId}`,
//         },
//         (payload) => {
//           setMembershipVersion((version) => version + 1);

//           const membership = (
//             payload.eventType === "DELETE" ? payload.old : payload.new
//           ) as { conversation_id?: string };
//           if (membership.conversation_id) {
//             void queryClient.invalidateQueries({
//               queryKey: [
//                 "conversation-group-members",
//                 membership.conversation_id,
//                 userId,
//               ],
//               exact: true,
//             });
//           }

//           void queryClient.invalidateQueries({
//             queryKey: ["conversations", userId],
//             exact: true,
//           });
//         },
//       )
//       .on(
//         "postgres_changes",
//         {
//           event: "*",
//           schema: "public",
//           table: "message_deletions",
//           filter: `user_id=eq.${userId}`,
//         },
//         (payload) => {
//           const isDeleted = payload.eventType !== "DELETE";
//           const deletion = (isDeleted ? payload.new : payload.old) as {
//             message_id?: string;
//           };
//           if (!deletion.message_id) return;
//           queryClient.setQueryData(
//             messageDeletionKey(deletion.message_id, userId),
//             isDeleted,
//           );

//           for (const query of queryClient.getQueryCache().findAll({
//             queryKey: ["messages"],
//           })) {
//             const conversationId = query.queryKey[1];
//             if (typeof conversationId !== "string") continue;
//             const cached = query.state.data as
//               | { pages?: ChatMessage[][] }
//               | undefined;
//             const message = cached?.pages
//               ?.flat()
//               .find((item) => item.id === deletion.message_id);
//             if (!message || message.deleted_for_me === isDeleted) continue;

//             patchCachedMessage(queryClient, conversationId, message.id, {
//               deleted_for_me: isDeleted,
//             });
//           }

//           queryClient.setQueriesData<ChatConversation[]>(
//             { queryKey: ["conversations"] },
//             (conversations) =>
//               conversations?.map((conversation) =>
//                 conversation.last_message_id === deletion.message_id
//                   ? { ...conversation, is_deleted_for_me: isDeleted }
//                   : conversation,
//               ),
//           );
//         },
//       )
//       .subscribe((status) => {
//         console.log("Membership realtime status:", status);
//       });

//     return () => {
//       void supabase.removeChannel(membershipChannel);
//     };
//   }, [userId, supabase, queryClient]);

//   // 2. One channel handles messages, reactions, and conversation changes for
//   // all conversations this user belongs to.
//   useEffect(() => {
//     if (!userId || conversationIds.length === 0) return;

//     let active = true;
//     let channel: ReturnType<typeof supabase.channel> | null = null;
//     const conversationKey = ["conversations", userId];

//     const setupSubscriptions = () => {
//       if (!active) return;
//       const conversationIdSet = new Set(conversationIds);
//       let newChannel = supabase.channel(
//         `user-conversations:${userId}:${membershipVersion}`,
//       );

//       // Receipt updates use one channel binding, then route by the row's
//       // conversation_id. This avoids relying on a Postgres Changes filter for
//       // UPDATE events while preserving RLS-based visibility for this user.
//       newChannel = newChannel.on(
//         "postgres_changes",
//         {
//           event: "UPDATE",
//           schema: "public",
//           table: "messages",
//         },
//         (payload) => {
//           const updated = payload.new as ChatMessage;
//           const conversationId = updated.conversation_id;

//           // Update message read/delivery status without replacing joined fields.
//           patchCachedMessageStatus(queryClient, conversationId, updated);

//           // Update sidebar indicators only for the latest message.
//           queryClient.setQueryData<ChatConversation[]>(
//             conversationKey,
//             (conversations) =>
//               conversations?.map((conversation) => {
//                 if (
//                   conversation.id !== conversationId ||
//                   conversation.last_message_id !== updated.id
//                 ) {
//                   return conversation;
//                 }

//                 const isDeleted = updated.is_deleted_for_everyone === true;

//                 return {
//                   ...conversation,
//                   last_message_delivered: isDeleted
//                     ? false
//                     : conversation.last_message_delivered ||
//                       !!updated.delivered_at,
//                   last_message_read: isDeleted
//                     ? false
//                     : conversation.last_message_read || !!updated.read_at,

//                   ...(updated.is_deleted_for_everyone !== undefined && {
//                     is_deleted_for_everyone: isDeleted,
//                     is_deleted: isDeleted || conversation.is_deleted_for_me,
//                     last_message: isDeleted ? "" : updated.content || "",
//                     last_message_type: isDeleted
//                       ? "deleted"
//                       : updated.message_type || "text",
//                     last_message_media_url: isDeleted
//                       ? null
//                       : (updated.sticker_url ?? null),
//                   }),
//                 };
//               }),
//           );
//         },
//       );

//       for (const conversationId of conversationIds) {
//         newChannel = newChannel.on(
//           "postgres_changes",
//           {
//             event: "*",
//             schema: "public",
//             table: "conversation_members",
//             filter: `conversation_id=eq.${conversationId}`,
//           },
//           (payload) => {
//             const member = (
//               payload.eventType === "DELETE" ? payload.old : payload.new
//             ) as { user_id?: string };
//             // The dedicated user-membership channel handles this user's own
//             // joins, bans and removals. This listener covers other members.
//             if (!member.user_id || member.user_id === userId) return;
//             void queryClient.invalidateQueries({
//               queryKey: ["conversation-group-members", conversationId, userId],
//               exact: true,
//             });
//           },
//         );

//         // Insert/update the new message in any cached chat without refetching
//         // all loaded pages and their related metadata.
//         newChannel = newChannel.on(
//           "postgres_changes",
//           {
//             event: "INSERT",
//             schema: "public",
//             table: "messages",
//             filter: `conversation_id=eq.${conversationId}`,
//           },
//           async (payload) => {
//             const message = payload.new as ChatMessage;
//             ensureMessageReactionCache(queryClient, message.id, userId);
//             updateConversationPreview(queryClient, message, userId, true);

//             const messageQueryKey = ["messages", conversationId] as const;
//             const messageQuery = queryClient.getQueryCache().find({
//               queryKey: messageQueryKey,
//               exact: true,
//             });
//             if (messageQuery?.state.data) {
//               const cachedPages = queryClient.getQueryData<{
//                 pages: ChatMessage[][];
//               }>(messageQueryKey);
//               const existing = cachedPages?.pages
//                 .flat()
//                 .find((cached) => cached.id === message.id);
//               const cachedConversation = queryClient
//                 .getQueryData<ChatConversation[]>(conversationKey)
//                 ?.find((item) => item.id === conversationId);
//               const groupMember = cachedConversation?.group_members?.find(
//                 (member) => member.id === message.sender_id,
//               );
//               const senderProfile =
//                 existing?.sender_profile ??
//                 (groupMember
//                   ? {
//                       id: groupMember.id,
//                       username: groupMember.username,
//                       full_name: groupMember.full_name,
//                       avatar_url: groupMember.avatar_url,
//                     }
//                   : cachedConversation?.other_user_id === message.sender_id
//                     ? {
//                         id: message.sender_id,
//                         username: cachedConversation.other_user_username,
//                         full_name: cachedConversation.name,
//                         avatar_url: cachedConversation.other_user_avatar,
//                       }
//                     : null);
//               const isObserved = (messageQuery.getObserversCount?.() ?? 0) > 0;
//               let attachmentUrl = existing?.attachment_url ?? null;
//               if (isObserved && message.attachment_path && !attachmentUrl) {
//                 try {
//                   attachmentUrl = await getSignedAttachmentUrl(
//                     message.attachment_path,
//                   );
//                 } catch (error) {
//                   console.error(
//                     "Realtime attachment URL signing failed:",
//                     error,
//                   );
//                 }
//               }
//               const replyToMessage = message.reply_to_id
//                 ? (cachedPages?.pages
//                     .flat()
//                     .find((cached) => cached.id === message.reply_to_id) ??
//                   null)
//                 : null;
//               upsertCachedMessage(queryClient, conversationId, {
//                 ...message,
//                 content: message.content || "",
//                 attachment_url: attachmentUrl,
//                 sender_profile: senderProfile,
//                 reply_to_message: replyToMessage,
//                 deleted_for_me: false,
//                 status: message.read_at
//                   ? "read"
//                   : message.delivered_at
//                     ? "delivered"
//                     : "sent",
//               });
//             }

//             if (message.sender_id !== userId) {
//               let pendingDelivery = pendingDeliveryRequests.get(conversationId);
//               if (!pendingDelivery) {
//                 const deliveryRequest = Promise.resolve(
//                   supabase.rpc("mark_conversation_messages_delivered", {
//                     p_conversation_id: conversationId,
//                   }),
//                 )
//                   .then(({ error }) => {
//                     if (error) throw error;
//                   })
//                   .catch((error) => {
//                     console.error("Delivery receipt failed:", error);
//                   })
//                   .finally(() =>
//                     pendingDeliveryRequests.delete(conversationId),
//                   );
//                 pendingDelivery = deliveryRequest;
//                 pendingDeliveryRequests.set(conversationId, deliveryRequest);
//               }
//               await pendingDelivery;
//             }
//           },
//         );

//         newChannel = newChannel.on(
//           "postgres_changes",
//           {
//             event: "*",
//             schema: "public",
//             table: "message_reactions",
//             filter: `conversation_id=eq.${conversationId}`,
//           },
//           (payload) => {
//             const isDelete = payload.eventType === "DELETE";
//             const reaction = (isDelete ? payload.old : payload.new) as
//               | MessageReactionRow
//               | undefined;
//             if (!reaction?.message_id || !reaction.user_id) return;

//             const reactionKey = [
//               "message-reactions",
//               reaction.message_id,
//               userId,
//             ] as const;
//             ensureMessageReactionCache(
//               queryClient,
//               reaction.message_id,
//               userId,
//             );
//             let changed = false;
//             queryClient.setQueryData<MessageReactionData>(
//               reactionKey,
//               (current) => {
//                 if (!current) return current;
//                 changed = isMessageReactionChangeNew(
//                   current,
//                   reaction,
//                   isDelete,
//                 );
//                 return changed
//                   ? applyMessageReactionChange(current, reaction, isDelete)
//                   : current;
//               },
//             );

//             if (reaction.user_id === userId && changed) {
//               void queryClient.invalidateQueries({
//                 queryKey: ["my-top-reactions", userId],
//                 exact: true,
//               });
//             }
//           },
//         );

//         newChannel = newChannel.on(
//           "postgres_changes",
//           {
//             event: "UPDATE",
//             schema: "public",
//             table: "conversations",
//             filter: `id=eq.${conversationId}`,
//           },
//           (payload) => {
//             const updated = payload.new as {
//               id?: string;
//               title?: string | null;
//               avatar_url?: string | null;
//             };
//             if (updated.id !== conversationId) return;

//             queryClient.setQueryData(
//               conversationKey,
//               (old: ChatConversation[] | undefined) =>
//                 old?.map((conversation) =>
//                   conversation.id !== conversationId
//                     ? conversation
//                     : {
//                         ...conversation,
//                         ...(typeof updated.title === "string"
//                           ? { name: updated.title }
//                           : {}),
//                         ...(updated.avatar_url !== undefined
//                           ? {
//                               avatar_url: updated.avatar_url,
//                               avatar: updated.avatar_url ?? "",
//                             }
//                           : {}),
//                       },
//                 ),
//             );
//           },
//         );
//       }
import { createClient } from "@/src/lib";
import { useEffect, useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { ChatConversation, ChatMessage } from "../types";
import { getSignedAttachmentUrl } from "@/src/utils/signedAttachmentUrls";
import {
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

      .subscribe((status) => console.log("Membership realtime status:", status));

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
      let newChannel = supabase.channel(
        `user-conversations:${userId}`,
      );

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
            ) continue;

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

          queryClient.setQueriesData<ChatConversation[]>(
            { queryKey: ["conversations"] },
            (conversations) =>
              conversations?.map((conversation) =>
                conversation.last_message_id === deletedMessageId
                  ? { ...conversation, is_deleted_for_me: isDeleted }
                  : conversation,
              ),
          );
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
            ) return;

            const message = {
              ...row,
              id: messageId,
              conversation_id: eventConversationId,
              sender_id: senderId,
              created_at: createdAt,
              content: typeof row.content === "string" ? row.content : "",
              message_type: (row.message_type ?? "text") as ChatMessage["message_type"],
              reply_to_id: typeof row.reply_to_id === "string" ? row.reply_to_id : null,
              read_at: typeof row.read_at === "string" ? row.read_at : null,
              delivered_at: typeof row.delivered_at === "string" ? row.delivered_at : null,
              direction: senderId === userId ? "outgoing" : "incoming",
              from_me: senderId === userId,
              is_own: senderId === userId,
              sender_profile: queryClient.getQueryData(["profile", senderId]) ?? null,
              attachment_url: null,
              reply_to_message: null,
              deleted_for_me: false,
              status: row.read_at ? "read" : row.delivered_at ? "delivered" : "sent",
            } as ChatMessage;

            // The active message query already contains sender/reply/deletion
            // metadata. Keep its cache current without refetching that page.
            const messagesKey = ["messages", eventConversationId] as const;
            const hasMessagesCache = !!queryClient.getQueryData(messagesKey);
            const hasActiveObserver =
              (queryClient.getQueryCache().find({
                queryKey: messagesKey,
                exact: true,
              })?.getObserversCount() ?? 0) > 0;

            if (hasMessagesCache) {
              if (message.reply_to_id) {
                const cachedPages = queryClient.getQueryData<{ pages?: ChatMessage[][] }>(messagesKey);
                message.reply_to_message = cachedPages?.pages?.flat().find((item) => item.id === message.reply_to_id) ?? null;
                if (!message.reply_to_message) {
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
                      const { data: deletion, error: deletionError } = await supabase
                        .from("message_deletions")
                        .select("message_id")
                        .eq("message_id", replyRow.id)
                        .eq("user_id", userId)
                        .maybeSingle();
                      if (deletionError) {
                        console.error("Realtime reply deletion lookup failed:", deletionError);
                      } else {
                        deletedForMe = !!deletion;
                        queryClient.setQueryData(
                          ["message-deletion", replyRow.id, userId],
                          deletedForMe,
                        );
                      }
                    }
                    let replyProfile = queryClient.getQueryData<ChatMessage["sender_profile"]>([
                      "profile",
                      replyRow.sender_id,
                    ]);
                    if (!replyProfile) {
                      const { data: profile, error: profileError } = await supabase
                        .from("profiles")
                        .select("id, full_name, username, avatar_url")
                        .eq("id", replyRow.sender_id)
                        .maybeSingle();
                      if (profileError) {
                        console.error("Realtime reply profile lookup failed:", profileError);
                      } else if (profile) {
                        replyProfile = profile;
                        queryClient.setQueryData(["profile", profile.id], profile);
                      }
                    }
                    let replyAttachmentUrl: string | null = null;
                    if (replyRow.attachment_path && hasActiveObserver && !deletedForMe && !replyRow.is_deleted_for_everyone) {
                      try {
                        replyAttachmentUrl = await getSignedAttachmentUrl(replyRow.attachment_path);
                      } catch (error) {
                        console.error("Realtime reply attachment URL failed:", error);
                      }
                    }
                    message.reply_to_message = {
                      ...replyRow,
                      direction: replyRow.sender_id === userId ? "outgoing" : "incoming",
                      from_me: replyRow.sender_id === userId,
                      is_own: replyRow.sender_id === userId,
                      sender_profile: replyProfile ?? null,
                      attachment_url: replyAttachmentUrl,
                      reply_to_message: null,
                      deleted_for_me: !!deletedForMe,
                    } as ChatMessage;
                  }
                }
              }
              if (message.attachment_path && hasActiveObserver) {
                try {
                  message.attachment_url = await getSignedAttachmentUrl(String(message.attachment_path));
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
              const existingRequest = pendingDeliveryRequests.get(eventConversationId);
              const deliveryRequest = existingRequest ?? (async () => {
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
                pendingDeliveryRequests.set(eventConversationId, deliveryRequest);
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

            patchCachedMessageStatus(queryClient, updated.conversation_id, updated);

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
                    last_message_delivered: updated.is_deleted_for_everyone
                      ? false
                      : !!updated.delivered_at,
                    last_message_read: updated.is_deleted_for_everyone
                      ? false
                      : !!updated.read_at,
                    last_message: updated.is_deleted_for_everyone
                      ? "This message was deleted"
                      : updated.content,
                    last_message_type: updated.is_deleted_for_everyone
                      ? "deleted"
                      : updated.message_type,
                    last_message_media_url: updated.is_deleted_for_everyone
                      ? null
                      : updated.sticker_url ?? null,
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
            const reaction = (isDelete ? payload.old : payload.new) as MessageReactionRow;
            if (!reaction.message_id || !reaction.user_id) return;
            ensureMessageReactionCache(queryClient, reaction.message_id, userId);
            const key = ["message-reactions", reaction.message_id, userId] as const;
            queryClient.setQueryData<MessageReactionData>(key, (current) => {
              if (!current || !isMessageReactionChangeNew(current, reaction, isDelete)) return current;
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
