"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, Loader2, Search, Send, Users, X } from "lucide-react";
import type {
  ChatConversation,
  ChatMessage,
  ChatUser,
  ForwardRecipient,
} from "@/src/types";
import Image from "next/image";

type ForwardMessageModalProps = {
  message: ChatMessage | null;
  groupMessages?: ChatMessage[] | null;
  conversations: ChatConversation[];
  users: ChatUser[];
  currentUserId: string;
  isLoadingRecipients: boolean;
  recipientsFailed: boolean;
  isForwarding: boolean;
  onClose: () => void;
  onForward: (
    recipients: ForwardRecipient[],
    message: ChatMessage,
  ) => Promise<void>;
};

export default function ForwardMessageModal({
  message,
  groupMessages,
  conversations,
  users,
  currentUserId,
  isLoadingRecipients,
  recipientsFailed,
  isForwarding,
  onClose,
  onForward,
}: ForwardMessageModalProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedConversationIds, setSelectedConversationIds] = useState<
    string[]
  >([]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSearchQuery("");
    setSelectedConversationIds([]);
  }, [message?.id]);

  const recipientOptions = useMemo(() => {
    const directConversationByUserId = new Map<string, ChatConversation>();
    for (const conversation of conversations) {
      if (
        !conversation.is_group &&
        conversation.other_user_id &&
        !directConversationByUserId.has(conversation.other_user_id)
      ) {
        directConversationByUserId.set(
          conversation.other_user_id,
          conversation,
        );
      }
    }

    const uniqueGroups = new Map<string, ChatConversation>();
    conversations.forEach((conversation) => {
      if (conversation.is_group && !uniqueGroups.has(conversation.id)) {
        uniqueGroups.set(conversation.id, conversation);
      }
    });

    const groupRecipients: (ForwardRecipient & {
      timestamp: number;
      searchText: string;
    })[] =
      Array.from(uniqueGroups.values())
        .map((conversation) => ({
          id: `conversation:${conversation.id}`,
          kind: "group",
          conversationId: conversation.id,
          name: conversation.name || "Group",
          avatarUrl: conversation.avatar_url ?? null,
          searchText: (conversation.name || "Group").toLowerCase(),
          timestamp: conversation.last_message_timestamp
            ? new Date(conversation.last_message_timestamp).getTime()
            : 0,
        }));

    const uniqueUsers = new Map<string, ChatUser>();
    users.forEach((user) => {
      if (user.id !== currentUserId && !uniqueUsers.has(user.id)) {
        uniqueUsers.set(user.id, user);
      }
    });

    const userRecipients: (ForwardRecipient & {
      timestamp: number;
      searchText: string;
    })[] = Array.from(uniqueUsers.values()).map((user) => {
      const directConversation = directConversationByUserId.get(user.id);
      return {
        id: `user:${user.id}`,
        kind: "user",
        userId: user.id,
        conversationId: directConversation?.id,
        name: user.full_name?.trim() || user.username || "User",
        avatarUrl: user.avatar_url,
        searchText: `${user.full_name ?? ""} ${user.username ?? ""}`.toLowerCase(),
        timestamp: directConversation?.last_message_timestamp
          ? new Date(directConversation.last_message_timestamp).getTime()
          : 0,
      };
    });

    return [...groupRecipients, ...userRecipients].sort(
      (first, second) => second.timestamp - first.timestamp,
    );
  }, [conversations, currentUserId, users]);

  const filteredRecipients = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return recipientOptions.filter(
      (recipient) => !query || recipient.searchText.includes(query),
    );
  }, [recipientOptions, searchQuery]);

  if (!message) return null;

  const toggleConversation = (conversationId: string) => {
    setSelectedConversationIds((current) =>
      current.includes(conversationId)
        ? current.filter((id) => id !== conversationId)
        : [...current, conversationId],
    );
  };

  const handleForward = async () => {
    if (selectedConversationIds.length === 0 || isForwarding) return;

    const selectedRecipients = recipientOptions.filter((recipient) =>
      selectedConversationIds.includes(recipient.id),
    );
    await onForward(selectedRecipients, message);
  };

  const handleCancel = () => {
    setSearchQuery("");
    setSelectedConversationIds([]);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4">
      <div className="w-full max-w-md rounded-xl bg-background shadow-xl">
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-border p-4">
          <div className="flex items-center gap-2">
            <Users className="h-5 w-5 text-chart-4" />

            <h2 className="text-lg font-semibold text-foreground">
              Forward message
            </h2>
          </div>

          <button
            onClick={handleCancel}
            type="button"
            aria-label="Close forward dialog"
            className="cursor-pointer rounded-full p-1 text-muted-foreground transition-colors hover:bg-accent"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 p-4">
          {/* Message Preview */}
          <div className="rounded-lg border border-border bg-muted/40 p-3">
            <p className="mb-1 text-xs font-medium text-muted-foreground">
              Message preview
            </p>

            {groupMessages && groupMessages.length > 1 ? (
              <>
                <p className="mb-2 text-sm font-medium text-foreground">
                  {groupMessages.length} media items
                </p>
                <div className="chat-scrollbar max-h-36 space-y-1 overflow-y-auto">
                  {groupMessages.map((item, index) => {
                    const mimeType = item.attachment_type?.split(";")[0] ?? "";
                    const isVideo = item.message_type === "video" || mimeType.startsWith("video/");
                    const label = isVideo ? "Video" : item.message_type === "image" || mimeType.startsWith("image/") ? "Image" : "Attachment";
                    return (
                      <div key={item.id} className="flex min-w-0 items-center gap-2 rounded-md bg-background/70 px-2 py-1.5">
                        <span className="w-10 shrink-0 text-xs font-medium text-muted-foreground">{index + 1}. {label}</span>
                        <span className="truncate text-xs text-foreground">{item.attachment_name || item.content || label}</span>
                      </div>
                    );
                  })}
                </div>
              </>
            ) : (
              <p className="line-clamp-3 whitespace-pre-wrap break-words text-sm text-foreground">
                {message.content || "Attachment"}
              </p>
            )}
          </div>

          {/* Search Conversations */}
          <div>
            <label
              htmlFor="forward-search"
              className="mb-1.5 block text-sm font-medium text-foreground"
            >
              Select conversations
            </label>

            <div className="relative">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />

              <input
                id="forward-search"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Search conversations"
                className="w-full rounded-lg border border-input bg-background py-2 pl-9 pr-3 text-sm text-foreground outline-none focus:border-chart-4 focus:ring-1 focus:ring-chart-4"
              />
            </div>

            {/* Conversation Results */}
            {isLoadingRecipients && recipientOptions.length > 0 && (
              <p className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Loading more recipients...
              </p>
            )}
            {recipientsFailed && recipientOptions.length > 0 && (
              <p role="alert" className="mt-2 text-xs text-destructive">
                Some recipients could not be loaded.
              </p>
            )}
            <div className="chat-scrollbar mt-2 max-h-60 overflow-y-auto overscroll-contain rounded-lg border border-border">
              {isLoadingRecipients && recipientOptions.length === 0 ? (
                <div className="flex items-center justify-center gap-2 p-4 text-xs text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Loading recipients...
                </div>
              ) : recipientsFailed && recipientOptions.length === 0 ? (
                <p role="alert" className="p-4 text-center text-xs text-destructive">
                  Unable to load recipients. Please try again.
                </p>
              ) : filteredRecipients.length === 0 ? (
                <p className="p-4 text-center text-xs text-muted-foreground">
                  {recipientOptions.length > 0 || searchQuery.trim()
                    ? "No recipients found"
                    : "No users or groups available"}
                </p>
              ) : (
                filteredRecipients.map((recipient) => {
                  const isSelected = selectedConversationIds.includes(
                    recipient.id,
                  );

                  return (
                    <div
                      key={recipient.id}
                      role="checkbox"
                      aria-checked={isSelected}
                      tabIndex={0}
                      onClick={() => toggleConversation(recipient.id)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          toggleConversation(recipient.id);
                        }
                      }}
                      className="flex cursor-pointer items-center gap-3 border-b border-border p-3 last:border-0 hover:bg-accent"
                    >
                      {recipient.avatarUrl ? (
                        <Image
                          src={recipient.avatarUrl}
                          alt=""
                          className="flex h-9 w-9 rounded-full"
                          width={36}
                          height={36}
                        />
                      ) : (
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-chart-4/10 text-sm font-semibold text-chart-4">
                          {recipient.name.trim().charAt(0).toUpperCase() ||
                            "?"}
                        </div>
                      )}

                      <p className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
                        {recipient.name}
                      </p>

                      <div
                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border transition-colors ${
                          isSelected
                            ? "border-chart-4 bg-chart-4 text-white"
                            : "border-input bg-background text-transparent hover:border-chart-4"
                        }`}
                      >
                        {isSelected && <Check className="h-3.5 w-3.5" />}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <p className="mt-2 text-xs text-muted-foreground">
              {selectedConversationIds.length} selected
            </p>
          </div>

          {/* Footer Buttons */}
          <div className="flex h-10 gap-2">
            <button
              onClick={handleCancel}
              type="button"
              className="h-full flex-1 cursor-pointer rounded-lg border border-border text-sm text-foreground transition-colors hover:bg-accent"
            >
              Cancel
            </button>

            <button
              onClick={handleForward}
              type="button"
              disabled={selectedConversationIds.length === 0 || isForwarding}
              className="flex h-full flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg bg-chart-4 text-sm text-white transition-colors hover:bg-chart-5 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Send className="h-4 w-4" />
              {isForwarding ? "Forwarding..." : "Forward"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
