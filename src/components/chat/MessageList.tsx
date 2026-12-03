"use client";

import MessageItem from "./MessageItem";
import { useTranslations } from "next-intl";
import { ArrowDown, Loader2 } from "lucide-react";
import { ChatMessage, GroupMember, MessageListProps, RenderMessage } from "@/src/types";
import { useLayoutEffect, useMemo, useRef, useEffect, useState } from "react";
import {
  useConversationMessageReactions,
  useMyTopReactions,
} from "@/src/hooks/useMessageReaction";

function getDateKey(dateString: string) {
  const date = new Date(dateString);

  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function getGroupedMediaType(message: ChatMessage): "image" | "video" | null {
  const mimeType = message.attachment_type?.split(";")[0]?.trim().toLowerCase();
  if (mimeType?.startsWith("video/")) return "video";
  if (mimeType?.startsWith("image/")) return "image";
  if (message.message_type === "video" || message.message_type === "image") {
    return message.message_type;
  }
  return null;
}

function getDateLabel(
  dateString: string,
  t: ReturnType<typeof useTranslations>,
) {
  const date = new Date(dateString);
  const today = new Date();

  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);

  if (getDateKey(dateString) === getDateKey(today.toISOString())) {
    return t("today");
  }

  if (getDateKey(dateString) === getDateKey(yesterday.toISOString())) {
    return t("yesterday");
  }

  return date.toLocaleDateString(undefined, {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

export default function MessageList({
  conversationId,
  isGroup,
  groupMembers = [],
  onReply,
  messages,
  isLoadingMessages = false,
  onForward,
  onLoadOlder,
  currentUserId,
  onEditMessage,
  isLoadingOlder,
  hasMoreMessages,
  isOtherUserTyping,
  typingMemberNames = [],
  onAtLatestChange,
}: MessageListProps) {
  const messageIds = useMemo(() => messages.map((message) => message.id), [messages]);
  useConversationMessageReactions(conversationId, currentUserId, messageIds);
  const { data: quickReactions = ["👍", "❤️", "😂", "😮", "🙏", "🔥"] } =
    useMyTopReactions(currentUserId);
  const initialScrollDone = useRef(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const previousLastMessageId = useRef<string | null>(null);
  const scrollAnchorRef = useRef<{
    messageId: string;
    offsetTop: number;
  } | null>(null);
  // Keep track of whether the user is viewing the latest messages.
  const shouldStickToBottomRef = useRef(true);
  const firstUnreadMessageIdRef = useRef<string | null>(null);
  const previousMessageIdsRef = useRef<Set<string>>(new Set());
  const savedScrollTopRef = useRef(0);
  const fullscreenActiveRef = useRef(false);

  const [newMessageCount, setNewMessageCount] = useState(0);
  const [showScrollToLatest, setShowScrollToLatest] = useState(false);

  const t = useTranslations("screen.MessageList");
  const groupTypingLabel =
    typingMemberNames.length === 1
      ? t("oneMemberTyping", { name: typingMemberNames[0] })
      : typingMemberNames.length === 2
        ? t("twoMembersTyping", {
            first: typingMemberNames[0],
            second: typingMemberNames[1],
          })
        : typingMemberNames.length > 2
          ? t("severalMembersTyping")
          : null;

  useEffect(() => {
    const handleFullscreenChange = () => {
      const container = scrollRef.current;

      if (document.fullscreenElement) {
        fullscreenActiveRef.current = true;
        return;
      }

      // Fullscreen has closed. Restore the previous chat position.
      if (!fullscreenActiveRef.current || !container) return;

      requestAnimationFrame(() => {
        const currentContainer = scrollRef.current;
        if (!currentContainer) return;

        currentContainer.scrollTop = savedScrollTopRef.current;

        // Allow normal scroll behavior again after restoring the position.
        requestAnimationFrame(() => {
          fullscreenActiveRef.current = false;
        });
      });
    };

    document.addEventListener("fullscreenchange", handleFullscreenChange);

    return () => {
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
    };
  }, []);
  // Combine image and video rows that share a media group ID.
  const renderedMessages = useMemo(() => {
    const result: RenderMessage[] = [];
    const processedGroups = new Set<string>();

    messages.forEach((message) => {
      const isDeleted =
        message.is_deleted_for_everyone || message.deleted_for_me;

      // Delete-for-me removes a grouped attachment from this user's gallery.
      if (
        getGroupedMediaType(message) !== null &&
        message.deleted_for_me &&
        message.media_group_id
      ) {
        return;
      }

      if (getGroupedMediaType(message) !== null && message.is_deleted_for_everyone) {
        const deletedGroupId = message.media_group_id;
        if (deletedGroupId) {
          if (processedGroups.has(deletedGroupId)) return;

          const deletedGroup = messages.filter(
            (item) => item.media_group_id === deletedGroupId,
          );
          const wholeGroupDeleted =
            deletedGroup.length > 0 &&
            deletedGroup.every(
              (item) =>
                item.is_deleted_for_everyone && item.media_group_deleted,
            );

          if (wholeGroupDeleted) {
            processedGroups.add(deletedGroupId);
            result.push({
              key: deletedGroupId,
              message,
              groupMessages: deletedGroup,
            });
          }
          return;
        }

        result.push({ key: message.id, message });
        return;
      }

      // Keep the existing tombstone for non-image and ungrouped messages.
      if (isDeleted) {
        result.push({ key: message.id, message });
        return;
      }

      const groupId =
        getGroupedMediaType(message)
          ? message.media_group_id
          : null;

      if (!groupId) {
        result.push({
          key: message.id,
          message,
        });
        return;
      }

      if (processedGroups.has(groupId)) return;

      processedGroups.add(groupId);

      const groupMessages = messages.filter(
        (item) =>
          item.media_group_id === groupId &&
          getGroupedMediaType(item) !== null &&
          !item.is_deleted_for_everyone &&
          !item.deleted_for_me,
      );
      if (groupMessages.some((item) => item.media_group_order != null)) {
        groupMessages.sort(
          (first, second) =>
            (first.media_group_order ?? Number.MAX_SAFE_INTEGER) -
              (second.media_group_order ?? Number.MAX_SAFE_INTEGER) ||
            messages.indexOf(first) - messages.indexOf(second),
        );
      }

      result.push({
        key: groupId,
        message: groupMessages[0] ?? message,
        groupMessages,
      });
    });

    return result;
  }, [messages]);

  // Scroll to the latest message.
  const scrollToBottom = (behavior: ScrollBehavior = "auto") => {
    const container = scrollRef.current;

    if (!container) return;

    container.scrollTo({
      top: container.scrollHeight,
      behavior,
    });
  };

  useLayoutEffect(() => {
    const container = scrollRef.current;

    if (!container || messages.length === 0) return;

    const latestMessage = messages[messages.length - 1];

    const currentMessageIds = new Set(messages.map((message) => message.id));

    // Initial chat opening: scroll to latest message.
    if (!initialScrollDone.current) {
      scrollToBottom();

      shouldStickToBottomRef.current = true;
      onAtLatestChange?.(true);
      previousMessageIdsRef.current = currentMessageIds;
      previousLastMessageId.current = latestMessage.id;

      initialScrollDone.current = true;
      return;
    }

    const newMessages = messages.filter(
      (message) => !previousMessageIdsRef.current.has(message.id),
    );
    const previousLastMessage = messages.find(
      (message) => message.id === previousLastMessageId.current,
    );
    const newOwnMessages = newMessages.filter(
      (message) =>
        message.sender_id === currentUserId &&
        !message.id.startsWith("temp-") &&
        (!previousLastMessage ||
          message.created_at > previousLastMessage.created_at),
    );

    // Keep the same rendered message at the same viewport position while an
    // older page is prepended. A message anchor is stable across image loads
    // and other content reflows, unlike compensating by total scroll height.
    if (scrollAnchorRef.current) {
      const anchor = scrollAnchorRef.current;
      const anchorElement = document.getElementById(
        `message-${anchor.messageId}`,
      );

      if (newOwnMessages.length > 0) {
        scrollToBottom("smooth");
        shouldStickToBottomRef.current = true;
        setNewMessageCount(0);
        firstUnreadMessageIdRef.current = null;
        scrollAnchorRef.current = null;
      } else if (anchorElement) {
        const containerRect = container.getBoundingClientRect();
        const anchorRect = anchorElement.getBoundingClientRect();
        container.scrollTop +=
          anchorRect.top - containerRect.top - anchor.offsetTop;
      }

      const previousLastMessageTime = previousLastMessage
        ? new Date(previousLastMessage.created_at).getTime()
        : null;
      const arrivingMessages = newMessages.filter(
        (message) =>
          message.sender_id !== currentUserId &&
          (previousLastMessageTime === null ||
            new Date(message.created_at).getTime() > previousLastMessageTime),
      );

      if (!shouldStickToBottomRef.current && arrivingMessages.length > 0) {
        if (!firstUnreadMessageIdRef.current) {
          firstUnreadMessageIdRef.current = arrivingMessages[0].id;
        }
        setNewMessageCount((count) => count + arrivingMessages.length);
      }

      if (!isLoadingOlder) scrollAnchorRef.current = null;
      previousMessageIdsRef.current = currentMessageIds;
      previousLastMessageId.current = latestMessage.id;

      return;
    }

    if (newMessages.length > 0) {
      const incomingMessages = newMessages.filter(
        (message) => message.sender_id !== currentUserId,
      );

      // A successful local send always brings the sender to the new message.
      if (newOwnMessages.length > 0) {
        scrollToBottom("smooth");

        shouldStickToBottomRef.current = true;
        setNewMessageCount(0);
        firstUnreadMessageIdRef.current = null;
      }
      // Receiver is already near the bottom: keep following latest messages.
      else if (shouldStickToBottomRef.current) {
        scrollToBottom("smooth");
      }
      // Receiver is reading older messages: don't move the scroll.
      else if (incomingMessages.length > 0) {
        if (!firstUnreadMessageIdRef.current) {
          firstUnreadMessageIdRef.current = incomingMessages[0].id;
        }

        setNewMessageCount((count) => count + incomingMessages.length);
      }
    }

    previousMessageIdsRef.current = currentMessageIds;
    previousLastMessageId.current = latestMessage.id;
  }, [messages, currentUserId, isLoadingOlder, onAtLatestChange]);

  // Detect changes in content height, including asynchronously loaded images.
  useEffect(() => {
    const content = contentRef.current;

    if (!content) return;

    // const resizeObserver = new ResizeObserver(() => {
    //   if (shouldStickToBottomRef.current) {
    //     scrollToBottom();
    //   }
    // });
    const resizeObserver = new ResizeObserver(() => {
      if (shouldStickToBottomRef.current && !fullscreenActiveRef.current) {
        scrollToBottom();
      }
    });

    resizeObserver.observe(content);

    return () => {
      resizeObserver.disconnect();
    };
  }, []);

  function handleScroll() {
    const container = scrollRef.current;

    if (!container) return;

    const distanceFromBottom =
      container.scrollHeight - container.scrollTop - container.clientHeight;

    const isAtLatest = distanceFromBottom <= 150;
    shouldStickToBottomRef.current = isAtLatest;
    setShowScrollToLatest(!isAtLatest);
    onAtLatestChange?.(isAtLatest);

    // Check whether the first unread message is visible.
    const unreadId = firstUnreadMessageIdRef.current;

    if (unreadId) {
      const unreadElement = document.getElementById(`message-${unreadId}`);

      if (unreadElement) {
        const containerRect = container.getBoundingClientRect();
        const unreadRect = unreadElement.getBoundingClientRect();

        const reachedUnreadMessage =
          unreadRect.top < containerRect.bottom &&
          unreadRect.bottom > containerRect.top;

        if (reachedUnreadMessage) {
          setNewMessageCount(0);
          firstUnreadMessageIdRef.current = null;
        }
      }
    }

    if (isLoadingOlder || !hasMoreMessages) return;

    if (container.scrollTop <= 80 && !scrollAnchorRef.current) {
      const containerRect = container.getBoundingClientRect();
      const visibleMessage = Array.from(
        container.querySelectorAll<HTMLElement>('[id^="message-"]'),
      ).find((element) => {
        const rect = element.getBoundingClientRect();
        return rect.bottom > containerRect.top;
      });

      if (visibleMessage) {
        scrollAnchorRef.current = {
          messageId: visibleMessage.id.slice("message-".length),
          offsetTop:
            visibleMessage.getBoundingClientRect().top - containerRect.top,
        };
      }

      onLoadOlder();
    }
  }

  function handleScrollToLatest() {
    scrollToBottom("smooth");
    shouldStickToBottomRef.current = true;
    setShowScrollToLatest(false);
    setNewMessageCount(0);
    firstUnreadMessageIdRef.current = null;
  }

  function handleScrollToUnread() {
    const messageId = firstUnreadMessageIdRef.current;

    if (!messageId) return;

    const container = scrollRef.current;
    const target = document.getElementById(`message-${messageId}`);

    if (!container || !target) return;

    const containerRect = container.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();

    const targetTop = targetRect.top - containerRect.top + container.scrollTop;

    container.scrollTo({
      top: targetTop,
      behavior: "smooth",
    });

    setNewMessageCount(0);
    firstUnreadMessageIdRef.current = null;

    shouldStickToBottomRef.current = false;
  }
  const saveScrollPositionBeforeFullscreen = () => {
    const container = scrollRef.current;
    if (!container) return;

    savedScrollTopRef.current = container.scrollTop;
  };

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className={`h-full min-h-0 overflow-y-clip chat-scrollbar bg-muted px-5 py-5 sm:px-3`}
      >
        <div
          ref={contentRef}
          className="mx-auto flex min-h-full flex-col justify-end gap-5"
        >
          {isLoadingOlder && (
            <div className="flex justify-center py-2">
              <Loader2 className="animate-spin text-chart-4" size={22} />
            </div>
          )}

          {messages.length === 0 && isLoadingMessages ? (
            <div className="flex flex-1 items-center justify-center">
              <Loader2 className="animate-spin text-chart-4" size={24} />
            </div>
          ) : messages.length === 0 ? (
            <div className="flex flex-1 items-center justify-center text-center">
              <span className="rounded-full bg-grey-100 px-4 py-1.5 text-xs text-muted-foreground">
                No messages yet. Send a message to start the conversation!
              </span>
            </div>
          ) : (
            <>
              {renderedMessages.map((item, index) => {
                const currentDateKey = getDateKey(item.message.created_at);

                const previousDateKey =
                  index > 0
                    ? getDateKey(renderedMessages[index - 1].message.created_at)
                    : null;

                const showDateSeparator = currentDateKey !== previousDateKey;
                return (
                  <div
                    key={item.key}
                    id={`message-${item.message.id}`}
                    className="flex flex-col gap-5"
                  >
                    {showDateSeparator && (
                      <div className="flex justify-center pb-1">
                        <span className="rounded-md border border-border bg-background px-3 py-1 text-[12px] text-foreground shadow-xs">
                          {getDateLabel(item.message.created_at, t)}
                        </span>
                      </div>
                    )}

                    <MessageItem
                      key={item.key}
                      message={{
                        ...item.message,
                        sender_profile:
                          item.message.sender_profile ??
                          groupMembers.find(
                            (member: GroupMember) =>
                              member.id === item.message.sender_id,
                          ) ??
                          null,
                      }}
                      currentUserId={currentUserId}
                      quickReactions={quickReactions}
                      groupMessages={item.groupMessages}
                      isMine={item.message.sender_id === currentUserId}
                      isGroup={isGroup}
                      onEditRequest={onEditMessage}
                      onReply={onReply}
                      onForward={onForward}
                      onVideoFullscreenStart={
                        saveScrollPositionBeforeFullscreen
                      }
                    />
                  </div>
                );
              })}
            </>
          )}

          {/* Other user's typing indicator */}
          {((isGroup && Boolean(groupTypingLabel)) ||
            (!isGroup && isOtherUserTyping)) && (
            <div className="flex justify-start px-2">
              <div className="flex items-center gap-1 rounded-full bg-conversation-item-bg px-4 py-3">
                {isGroup && groupTypingLabel && (
                  <span className="ml-1 text-xs text-muted-foreground">
                    {groupTypingLabel}
                  </span>
                )}
                {!isGroup && (
                  <>
                    <span className="h-2 w-2 animate-bounce rounded-full bg-muted-foreground [animation-delay:-0.3s]" />
                    <span className="h-2 w-2 animate-bounce rounded-full bg-muted-foreground [animation-delay:-0.15s]" />
                    <span className="h-2 w-2 animate-bounce rounded-full bg-muted-foreground" />
                  </>
                )}
              </div>
            </div>
          )}
          <div ref={bottomRef} />
        </div>
      </div>
      {(newMessageCount > 0 || showScrollToLatest) && (
        <button
          type="button"
          onClick={() => {
            handleScrollToUnread();
            handleScrollToLatest();
          }}
          className="absolute bottom-0 right-4 z-20 flex h-11 cursor-pointer items-center gap-2 rounded-full border border-border bg-background px-4 text-sm font-semibold text-foreground shadow-lg transition-colors hover:bg-accent sm:right-6"
          aria-label={t("scrollToNewMessages", { count: newMessageCount })}
        >
          <ArrowDown size={18} />
          {newMessageCount > 0 ? <span>{newMessageCount}</span> : ""}
        </button>
      )}
    </div>
  );
}
