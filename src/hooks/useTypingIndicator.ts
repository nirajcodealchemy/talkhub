"use client";

import { createClient } from "@/src/lib";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export function useTypingIndicator(
  conversationId: string,
  currentUserId: string,
) {
  const [isOtherUserTyping, setIsOtherUserTyping] = useState(false);
  const [typingUsers, setTypingUsers] = useState<{
    conversationId: string;
    ids: string[];
  }>({ conversationId, ids: [] });

  const channelRef = useRef<RealtimeChannel | null>(null);
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const receiverTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const memberTimeoutsRef = useRef(
    new Map<string, ReturnType<typeof setTimeout>>(),
  );
  const isSubscribedRef = useRef(false);

  const supabase = useMemo(() => createClient(), []);

  const clearTypingTimeout = useCallback(() => {
    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = null;
    }
  }, []);

  const clearReceiverTimeout = useCallback(() => {
    if (receiverTimeoutRef.current) {
      clearTimeout(receiverTimeoutRef.current);
      receiverTimeoutRef.current = null;
    }
  }, []);

  const sendTypingEvent = useCallback(
    async (isTyping: boolean) => {
      const channel = channelRef.current;

      if (!channel || !isSubscribedRef.current) return;

      const status = await channel.send({
        type: "broadcast",
        event: "typing",
        payload: {
          user_id: currentUserId,
          is_typing: isTyping,
        },
      });

      if (status !== "ok") {
        console.error("Typing broadcast error:", status);
      }
    },
    [currentUserId],
  );

  const notifyTyping = useCallback(() => {
    void sendTypingEvent(true);

    clearTypingTimeout();

    typingTimeoutRef.current = setTimeout(() => {
      typingTimeoutRef.current = null;
      void sendTypingEvent(false);
    }, 1200);
  }, [sendTypingEvent, clearTypingTimeout]);

  const stopTyping = useCallback(() => {
    clearTypingTimeout();
    void sendTypingEvent(false);
  }, [sendTypingEvent, clearTypingTimeout]);

  useEffect(() => {
    if (!conversationId || !currentUserId) return;

    const memberTimeouts = memberTimeoutsRef.current;
    const channel = supabase.channel(`talkhub-typing:${conversationId}`);

    channelRef.current = channel;

    channel
      .on("broadcast", { event: "typing" }, ({ payload }) => {
        if (payload?.user_id === currentUserId) return;

        const typingUserId = payload?.user_id;
        if (typeof typingUserId === "string") {
          const existingTimeout = memberTimeouts.get(typingUserId);
          if (existingTimeout) clearTimeout(existingTimeout);
          memberTimeouts.delete(typingUserId);

          if (payload?.is_typing) {
            setTypingUsers((current) => {
              const ids =
                current.conversationId === conversationId ? current.ids : [];
              return {
                conversationId,
                ids: ids.includes(typingUserId) ? ids : [...ids, typingUserId],
              };
            });
            memberTimeouts.set(
              typingUserId,
              setTimeout(() => {
                memberTimeouts.delete(typingUserId);
                setTypingUsers((current) =>
                  current.conversationId === conversationId
                    ? {
                        conversationId,
                        ids: current.ids.filter((id) => id !== typingUserId),
                      }
                    : current,
                );
              }, 2500),
            );
          } else {
            setTypingUsers((current) =>
              current.conversationId === conversationId
                ? {
                    conversationId,
                    ids: current.ids.filter((id) => id !== typingUserId),
                  }
                : current,
            );
          }
        }

        clearReceiverTimeout();

        const isTyping = Boolean(payload?.is_typing);

        setIsOtherUserTyping(isTyping);

        if (isTyping) {
          receiverTimeoutRef.current = setTimeout(() => {
            receiverTimeoutRef.current = null;
            setIsOtherUserTyping(false);
          }, 2500);
        }
      })
      .subscribe((status) => {
        isSubscribedRef.current = status === "SUBSCRIBED";
      });

    return () => {
      clearTypingTimeout();
      clearReceiverTimeout();
      memberTimeouts.forEach((timeout) => clearTimeout(timeout));
      memberTimeouts.clear();

      isSubscribedRef.current = false;

      if (channelRef.current === channel) {
        channelRef.current = null;
      }

      setIsOtherUserTyping(false);
      setTypingUsers({ conversationId, ids: [] });

      void supabase.removeChannel(channel);
    };
  }, [
    conversationId,
    currentUserId,
    supabase,
    clearTypingTimeout,
    clearReceiverTimeout,
  ]);

  return {
    isOtherUserTyping,
    typingUserIds:
      typingUsers.conversationId === conversationId ? typingUsers.ids : [],
    notifyTyping,
    stopTyping,
  };
}
