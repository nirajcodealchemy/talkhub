import type { QueryClient } from "@tanstack/react-query";
import type { ChatConversation, ChatMessage } from "@/src/types";

type MessagePages = {
  pages: ChatMessage[][];
  pageParams: unknown[];
  [key: string]: unknown;
};

export const messageDeletionKey = (messageId: string, userId: string) =>
  ["message-deletion", messageId, userId] as const;

export function upsertCachedMessage(
  queryClient: QueryClient,
  conversationId: string,
  message: ChatMessage,
) {
  queryClient.setQueryData<MessagePages>(
    ["messages", conversationId],
    (old) => {
      if (!old?.pages?.length) {
        return { pages: [[message]], pageParams: [null] };
      }

      const exists = old.pages.some((page) =>
        page.some((cached) => cached.id === message.id),
      );
      if (exists) {
        return {
          ...old,
          pages: old.pages.map((page) =>
            page.map((cached) =>
              cached.id === message.id
                ? {
                    ...cached,
                    ...message,
                    sender_profile:
                      message.sender_profile ?? cached.sender_profile ?? null,
                    reply_to_message:
                      message.reply_to_message ??
                      cached.reply_to_message ??
                      null,
                    attachment_url:
                      message.attachment_url ?? cached.attachment_url ?? null,
                  }
                : cached,
            ),
          ),
        };
      }

      return {
        ...old,
        pages: old.pages.map((page, index) =>
          index === 0 ? [...page, message] : page,
        ),
      };
    },
  );
}

export function patchCachedMessage(
  queryClient: QueryClient,
  conversationId: string,
  messageId: string,
  update: Partial<ChatMessage>,
) {
  queryClient.setQueryData<MessagePages>(
    ["messages", conversationId],
    (old) => {
      if (!old?.pages) return old;
      return {
        ...old,
        pages: old.pages.map((page) =>
          page.map((message) => {
            const updatedMessage =
              message.id === messageId ? { ...message, ...update } : message;
            return message.reply_to_message?.id === messageId
              ? {
                  ...updatedMessage,
                  reply_to_message: {
                    ...message.reply_to_message,
                    ...update,
                  },
                }
              : updatedMessage;
          }),
        ),
      };
    },
  );
}

export function patchCachedMessageStatus(
  queryClient: QueryClient,
  conversationId: string,
  updatedMessage: ChatMessage,
) {
  if (process.env.NODE_ENV === "development") {
    const cached = queryClient.getQueryData<MessagePages>([
      "messages",
      conversationId,
    ]);
    console.debug("[read-receipt] message cache target", {
      messageId: updatedMessage.id,
      conversationId,
      queryFound: !!cached,
      messageFound: !!cached?.pages
        .flat()
        .some((message) => message.id === updatedMessage.id),
      readAt: updatedMessage.read_at,
    });
  }

  queryClient.setQueryData<MessagePages>(
    ["messages", conversationId],
    (old) => {
      if (!old?.pages) return old;

      const mergeStatus = (cachedMessage: ChatMessage) => {
        const readAt =
          updatedMessage.read_at !== undefined
            ? updatedMessage.read_at
            : (cachedMessage.read_at ?? null);

        const deliveredAt =
          updatedMessage.delivered_at !== undefined
            ? updatedMessage.delivered_at
            : (cachedMessage.delivered_at ?? null);

        return {
          ...cachedMessage,
          ...updatedMessage,
          read_at: readAt,
          delivered_at: deliveredAt,
          status: readAt ? "read" : deliveredAt ? "delivered" : "sent",
        } satisfies ChatMessage;
      };

      return {
        ...old,
        pages: old.pages.map((page) =>
          page.map((message) => {
            const updated =
              message.id === updatedMessage.id ? mergeStatus(message) : message;

            if (message.reply_to_message?.id === updatedMessage.id) {
              return {
                ...updated,
                reply_to_message: mergeStatus(message.reply_to_message),
              };
            }

            return updated;
          }),
        ),
      };
    },
  );
}

export function updateConversationPreview(
  queryClient: QueryClient,
  message: ChatMessage,
  currentUserId: string,
  incrementUnread = false,
) {
  queryClient.setQueriesData<ChatConversation[]>(
    { queryKey: ["conversations"] },
    (conversations) =>
      conversations?.map((conversation) => {
        if (conversation.id !== message.conversation_id) return conversation;

        const currentTimestamp = conversation.last_message_timestamp
          ? new Date(conversation.last_message_timestamp).getTime()
          : 0;
        const messageTimestamp = new Date(message.created_at).getTime();
        if (
          messageTimestamp < currentTimestamp ||
          (messageTimestamp === currentTimestamp &&
            !!conversation.last_message_id &&
            message.id <= conversation.last_message_id)
        ) {
          return incrementUnread && message.sender_id !== currentUserId
            ? { ...conversation, unread_count: conversation.unread_count + 1 }
            : conversation;
        }

        const mediaPreviewUrl =
          message.sticker_url ??
          ((message.message_type === "sticker" ||
            message.message_type === "gif") &&
          /^https?:\/\//i.test(message.content)
            ? message.content
            : null);

        return {
          ...conversation,
          last_message_id: message.id,
          last_message: message.content || "",
          last_message_type: message.message_type ?? "text",
          last_message_media_url: mediaPreviewUrl,
          last_message_timestamp: message.created_at,
          last_message_time: new Date(message.created_at).toLocaleTimeString(
            [],
            {
              hour: "numeric",
              minute: "2-digit",
            },
          ),
          last_message_sender: message.sender_id,
          last_message_is_mine: message.sender_id === currentUserId,
          last_message_delivered: !!message.delivered_at,
          last_message_read: !!message.read_at,
          unread_count:
            incrementUnread && message.sender_id !== currentUserId
              ? conversation.unread_count + 1
              : conversation.unread_count,
          is_deleted: false,
          is_deleted_for_me: false,
          is_deleted_for_everyone: false,
        };
      }),
  );
}
