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
};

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

      const previousData = queryClient.getQueryData<MessageReactionData>(
        queryKey,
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

      return { previousData };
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

      // Reconcile against persisted data after rolling back the local change.
      void queryClient.invalidateQueries({ queryKey, exact: true });
    },
    onSuccess: (result, variables, context) => {
      // If the user reacted before the initial reaction query finished, the
      // optimistic cache started empty. Fetch the other users' existing rows
      // once after this first write; warm-cache reactions need no refetch.
      if (!context?.previousData || !result.changed) {
        void queryClient.invalidateQueries({
          queryKey: [
            "message-reactions",
            variables.messageId,
            currentUserId,
          ],
          exact: true,
        });
      }
    },
  });
}

export function useMessageReactions(messageId: string, currentUserId: string) {
  const supabase = createClient();

  return useQuery({
    queryKey: ["message-reactions", messageId, currentUserId],
    enabled: !!messageId && !!currentUserId,
    queryFn: async () => {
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

const DEFAULT_REACTIONS = ["👍", "❤️", "😂", "😮", "🙏", "🔥"];

export function useMyTopReactions() {
  const supabase = createClient();
  return useQuery({
    queryKey: ["my-top-reactions"],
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
