import { useEffect, useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createClient } from "../lib";

export type MessageReactionRow = {
  message_id: string;
  conversation_id: string;
  user_id: string;
  emoji: string;
};

export type MessageReactionData = {
  counts: Record<string, number>;
  myEmojis: string[];
  reactions: MessageReactionRow[];
  userId: string;
};

type SaveReactionInput = {
  messageId: string;
  conversationId: string;
  emoji: string;
  remove: boolean;
};

type ReactionMutationContext = {
  previousData: MessageReactionData | undefined;
  previousBatchData: [readonly unknown[], MessageReactionRow[] | undefined][];
};

const messageReactionKey = (messageId: string, userId: string) =>
  ["message-reactions", messageId, userId] as const;
const conversationReactionPrefix = (conversationId: string) =>
  ["conversation-message-reactions", conversationId] as const;
const topReactionKey = (userId: string) => ["my-top-reactions", userId] as const;

export function buildMessageReactionData(
  reactions: MessageReactionRow[],
  userId: string,
): MessageReactionData {
  const counts = reactions.reduce<Record<string, number>>((result, row) => {
    result[row.emoji] = (result[row.emoji] ?? 0) + 1;
    return result;
  }, {});

  return {
    counts,
    myEmojis: reactions
      .filter((row) => row.user_id === userId)
      .map((row) => row.emoji),
    reactions,
    userId,
  };
}

export function applyMessageReactionChange(
  current: MessageReactionData,
  reaction: MessageReactionRow,
  isDelete: boolean,
): MessageReactionData {
  const reactions = current.reactions.filter(
    (item) => item.user_id !== reaction.user_id,
  );

  if (!isDelete) reactions.push(reaction);

  return buildMessageReactionData(reactions, current.userId);
}

export function useSaveMessageReaction(
  currentUserId: string,
  messageId: string,
) {
  const queryClient = useQueryClient();
  const supabase = createClient();

  return useMutation<
    { changed: boolean },
    Error,
    SaveReactionInput,
    ReactionMutationContext
  >({
    mutationKey: ["save-message-reaction", currentUserId],
    scope: { id: `message-reaction:${messageId}` },
    mutationFn: async ({ messageId, conversationId, emoji, remove }) => {
      // The session is already local in the browser; RLS remains responsible
      // for authorizing the database write.
      const {
        data: { session },
        error: sessionError,
      } = await supabase.auth.getSession();

      if (sessionError) throw sessionError;
      if (!session?.user) throw new Error("You must be logged in to react.");

      if (remove) {
        const { data, error } = await supabase
          .from("message_reactions")
          .delete()
          .eq("message_id", messageId)
          .eq("user_id", session.user.id)
          .eq("emoji", emoji)
          .select("message_id")
          .maybeSingle();

        if (error) throw error;
        return { changed: !!data };
      }

      const { error } = await supabase
        .from("message_reactions")
        .upsert(
          {
            message_id: messageId,
            conversation_id: conversationId,
            user_id: session.user.id,
            emoji,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "message_id,user_id" },
        );

      if (error) throw error;
      return { changed: true };
    },

    onMutate: async (variables) => {
      const queryKey = [
        "message-reactions",
        variables.messageId,
        currentUserId,
      ] as const;
      await queryClient.cancelQueries({ queryKey, exact: true });
      const batchPrefix = conversationReactionPrefix(variables.conversationId);
      await queryClient.cancelQueries({ queryKey: batchPrefix });

      const previousData = queryClient.getQueryData<MessageReactionData>(
        queryKey,
      );
      const previousBatchData = queryClient
        .getQueriesData<MessageReactionRow[]>({ queryKey: batchPrefix })
        .filter(([key]) =>
          (key[2] as string[] | undefined)?.includes(variables.messageId),
        );

      queryClient.setQueryData<MessageReactionData>(queryKey, (current) => {
        const base =
          current ?? buildMessageReactionData([], currentUserId);
        const optimisticReaction: MessageReactionRow = {
          message_id: variables.messageId,
          conversation_id: variables.conversationId,
          user_id: currentUserId,
          emoji: variables.emoji,
        };

        return applyMessageReactionChange(
          base,
          optimisticReaction,
          variables.remove,
        );
      });

      for (const [batchKey] of previousBatchData) {
        queryClient.setQueryData<MessageReactionRow[]>(batchKey, (current) => {
          if (!current) return current;
          const forMessage = current.filter(
            (row) => row.message_id === variables.messageId,
          );
          const updated = applyMessageReactionChange(
            buildMessageReactionData(forMessage, currentUserId),
            {
              message_id: variables.messageId,
              conversation_id: variables.conversationId,
              user_id: currentUserId,
              emoji: variables.emoji,
            },
            variables.remove,
          ).reactions;
          return [
            ...current.filter((row) => row.message_id !== variables.messageId),
            ...updated,
          ];
        });
      }

      return { previousData, previousBatchData };
    },

    onError: (_error, variables, context) => {
      const queryKey = [
        "message-reactions",
        variables.messageId,
        currentUserId,
      ] as const;

      if (context?.previousData) {
        queryClient.setQueryData(queryKey, context.previousData);
      } else {
        queryClient.removeQueries({ queryKey, exact: true });
      }
      context?.previousBatchData.forEach(([batchKey, data]) => {
        queryClient.setQueryData(batchKey, data);
      });

    },
    onSuccess: (result) => {
      if (result.changed) {
        void queryClient.invalidateQueries({
          queryKey: topReactionKey(currentUserId),
          exact: true,
        });
      }
    },
  });
}

export function useMessageReactions(messageId: string, currentUserId: string) {
  return useQuery({
    queryKey: messageReactionKey(messageId, currentUserId),
    // MessageList primes these per-message caches with one conversation batch.
    enabled: false,
    queryFn: async () => {
      const supabase = createClient();
      const { data, error } = await supabase
        .from("message_reactions")
        .select("message_id, conversation_id, emoji, user_id")
        .eq("message_id", messageId);

      if (error) throw error;

      return buildMessageReactionData(
        (data ?? []) as MessageReactionRow[],
        currentUserId,
      );
    },
  });
}

/** Fetches reactions for all loaded messages in one request, then primes the
 * per-message cache keys observed by MessageItem. */
export function useConversationMessageReactions(
  conversationId: string,
  currentUserId: string,
  messageIds: string[],
) {
  const supabase = createClient();
  const ids = useMemo(() => [...new Set(messageIds)].sort(), [messageIds]);
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: [...conversationReactionPrefix(conversationId), ids],
    enabled: !!conversationId && !!currentUserId && ids.length > 0,
    staleTime: 60_000,
    gcTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("message_reactions")
        .select("message_id, conversation_id, emoji, user_id")
        .in("message_id", ids);

      if (error) throw error;

      return (data ?? []) as MessageReactionRow[];
    },
  });

  useEffect(() => {
    if (!query.data) return;
    const rowsByMessage = new Map<string, MessageReactionRow[]>();
    for (const id of ids) rowsByMessage.set(id, []);
    for (const row of query.data) rowsByMessage.get(row.message_id)?.push(row);
    for (const [id, messageRows] of rowsByMessage) {
      queryClient.setQueryData(
        messageReactionKey(id, currentUserId),
        buildMessageReactionData(messageRows, currentUserId),
      );
    }
  }, [currentUserId, ids, query.data, queryClient]);

  return query;
}

const DEFAULT_REACTIONS = ["👍", "❤️", "😂", "😮", "🙏", "🔥"];

export function useMyTopReactions(currentUserId: string) {
  const supabase = createClient();
  return useQuery({
    queryKey: topReactionKey(currentUserId),
    enabled: !!currentUserId,
    staleTime: 5 * 60_000,
    gcTime: 30 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_my_top_reactions");

      if (error) throw error;

      const topEmojis = (data ?? []).map((row: { emoji: string }) => row.emoji);
      return [...topEmojis, ...DEFAULT_REACTIONS]
        .filter((emoji, index, all) => all.indexOf(emoji) === index)
        .slice(0, 5);
    },
  });
}
