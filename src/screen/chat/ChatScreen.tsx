"use client";
import ChatLayout from "./ChatLayout";
import { createClient } from "@/src/lib";
import { useTranslations } from "next-intl";
import { useQueryClient } from "@tanstack/react-query";
import { ChatSidebar, ChatWindow, MessageIcon } from "@/src/components";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChatConversation,
  ChatMessage,
  ChatScreenProps,
  ForwardRecipient,
} from "@/src/types";
import ForwardMessageModal from "@/src/components/modal/ForwardMessageModal";
import MediaUploadProgressModal from "@/src/components/modal/MediaUploadProgressModal";
import {
  useUsers,
  useMessages,
  useSendMessage,
  useConversations,
  useSendAttachment,
  useForwardMessage,
  useSendImageGroup,
  useCreateDirectConversation,
} from "@/src/hooks";

export default function ChatScreen({ currentUserId = "" }: ChatScreenProps) {
  const [mediaUpload, setMediaUpload] = useState<{
    file: File | null;
    uploaded: number;
    total: number;
    fileUploaded: number;
    error: string | null;
    kind?: "video" | "audio" | "image" | "file";
    replyToId?: string | null;
    retry?: () => Promise<void>;
  } | null>(null);
  const mediaUploadLock = useRef(false);
  const uploadBatchRef = useRef(false);
  const uploadBatchFailedRef = useRef(false);
  const forwardSubmissionLock = useRef(false);
  const clearComposerRef = useRef<(() => void) | null>(null);
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [messageToForward, setMessageToForward] = useState<ChatMessage | null>(
    null,
  );
  const [groupMessagesToForward, setGroupMessagesToForward] = useState<
    ChatMessage[] | null
  >(null);

  const t = useTranslations("screen.chat.ChatScreen");
  const queryClient = useQueryClient();
  const supabase = useMemo(() => createClient(), []);

  const {
    data: dbConversations,
    isLoading,
    isError: conversationsFailed,
  } = useConversations(currentUserId);

  const conversations = (dbConversations ?? []) as ChatConversation[];
  const {
    data: users = [],
    isLoading: areUsersLoading,
    isError: usersFailed,
  } = useUsers(currentUserId);

  const { mutateAsync: sendMessage } = useSendMessage(currentUserId);
  const { mutateAsync: sendAttachment } = useSendAttachment();
  const { mutateAsync: sendImageGroup } = useSendImageGroup();
  const { mutateAsync: sendVideoGroup } = useSendImageGroup("video");
  const { mutateAsync: sendMixedMediaGroup } = useSendImageGroup("mixed");

  const { mutateAsync: createDirectConversation } =
    useCreateDirectConversation();
  const { mutateAsync: forwardMessage, isPending: isForwarding } =
    useForwardMessage();

  const [selectedId, setSelectedId] = useState<string>("");
  const [isViewingLatest, setIsViewingLatest] = useState(false);
  const [typingMembers, setTypingMembers] = useState<{
    conversationId: string;
    names: string[];
  } | null>(null);

  const previousUserId = useRef(currentUserId);
  const readRequestsRef = useRef(new Set<string>());
  const failedReadRequestsRef = useRef(new Set<string>());
  const messageInputRef = useRef<HTMLTextAreaElement>(null);
  const handleClearComposerReady = useCallback((clear: (() => void) | null) => {
    clearComposerRef.current = clear;
  }, []);
  const handleUploadBatchChange = useCallback((active: boolean) => {
    uploadBatchRef.current = active;
    if (active) {
      uploadBatchFailedRef.current = false;
      return;
    }
    if (!uploadBatchFailedRef.current) setMediaUpload(null);
  }, []);

  useEffect(() => {
    if (previousUserId.current === currentUserId) return;

    const previousUser = previousUserId.current;

    // Reset the selected conversation when the account changes.
    setSelectedId("");
    setIsViewingLatest(false);
    setTypingMembers(null);

    // Remove the previous user's conversation cache.
    if (previousUser) {
      queryClient.removeQueries({
        queryKey: ["conversations", previousUser],
        exact: true,
      });
    }

    failedReadRequestsRef.current.clear();

    // Clear cached message queries to prevent old messages appearing.
    queryClient.removeQueries({
      queryKey: ["messages"],
    });

    previousUserId.current = currentUserId;
  }, [currentUserId, queryClient]);
  // const { data: dbMessages } = useMessages(selectedId);
  const {
    data: messagesData,
    isLoading: isMessagesLoading,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useMessages(selectedId, currentUserId);

  const dbMessages = useMemo(
    () => messagesData?.pages.slice().reverse().flat() ?? [],
    [messagesData],
  );

  const markConversationRead = useCallback(
    async (conversationId: string) => {
      if (
        !conversationId ||
        !currentUserId ||
        readRequestsRef.current.has(conversationId) ||
        failedReadRequestsRef.current.has(conversationId)
      ) {
        return;
      }

      const conversationKey = ["conversations", currentUserId] as const;
      const messagesKey = ["messages", conversationId] as const;
      const cachedConversations =
        queryClient.getQueryData<ChatConversation[]>(conversationKey);
      const cachedMessages = queryClient.getQueryData<{
        pages: ChatMessage[][];
        pageParams: unknown[];
      }>(messagesKey);
      const conversationHasUnread =
        (cachedConversations?.find((item) => item.id === conversationId)
          ?.unread_count ?? 0) > 0;
      const messagesHaveUnread =
        cachedMessages?.pages.some((page) =>
          page.some(
            (message) =>
              message.sender_id !== currentUserId && !message.read_at,
          ),
        ) ?? false;

      if (!conversationHasUnread && !messagesHaveUnread) return;

      readRequestsRef.current.add(conversationId);
      const readAt = new Date().toISOString();

      // Update the sidebar and any cached message page immediately. The RPC
      // runs independently of the selected conversation, so switching chats
      // cannot cancel this conversation's read receipt.
      queryClient.setQueryData(
        conversationKey,
        (oldData: ChatConversation[] | undefined) =>
          oldData?.map((conversation) =>
            conversation.id === conversationId
              ? {
                  ...conversation,
                  unread_count: 0,
                  last_message_read:
                    conversation.last_message_sender !== currentUserId
                      ? true
                      : conversation.last_message_read,
                }
              : conversation,
          ),
      );
      queryClient.setQueryData(
        messagesKey,
        (
          oldData:
            | { pages: ChatMessage[][]; pageParams: unknown[] }
            | undefined,
        ) =>
          oldData
            ? {
                ...oldData,
                pages: oldData.pages.map((page) =>
                  page.map((message) =>
                    message.sender_id !== currentUserId && !message.read_at
                      ? { ...message, read_at: readAt, status: "read" }
                      : message,
                  ),
                ),
              }
            : oldData,
      );

      try {
        const { error } = await supabase.rpc(
          "mark_conversation_messages_read",
          { p_conversation_id: conversationId },
        );

        if (error) throw error;
      } catch (error) {
        console.error("Read receipt error:", error);
        failedReadRequestsRef.current.add(conversationId);

        await Promise.all([
          queryClient.invalidateQueries({ queryKey: conversationKey }),
          queryClient.invalidateQueries({ queryKey: messagesKey }),
        ]);
      } finally {
        readRequestsRef.current.delete(conversationId);
      }
    },
    [currentUserId, queryClient, supabase],
  );

  // Mark messages read only while the latest messages are in view. A live
  // insert while the user reads older messages must remain unread.
  useEffect(() => {
    if (!isViewingLatest) return;
    void markConversationRead(selectedId);
  }, [selectedId, dbMessages, isViewingLatest, markConversationRead]);

  // SELECTED CONVERSATION DATA

  const selectedConversation = conversations.find(
    (conversation) => conversation.id === selectedId,
  );

  const conversationWithMessages = selectedConversation
    ? {
        ...selectedConversation,
        messages: dbMessages,
      }
    : null;

  // SELECT CONVERSATION

  function handleSelect(id: string) {
    if (id === selectedId) return;

    setTypingMembers(null);
    failedReadRequestsRef.current.delete(id);
    setIsViewingLatest(false);
    setSelectedId(id);
  }

  const handleTypingMembersChange = useCallback(
    (conversationId: string, names: string[]) => {
      setTypingMembers((current) => {
        if (
          current?.conversationId === conversationId &&
          current.names.length === names.length &&
          current.names.every((name, index) => name === names[index])
        ) {
          return current;
        }

        return { conversationId, names };
      });
    },
    [],
  );

  // START DIRECT CONVERSATION

  async function handleStartChat(userId: string) {
    try {
      if (!userId || userId === currentUserId) return;

      const conversationId = await createDirectConversation(userId);

      setTypingMembers(null);
      failedReadRequestsRef.current.delete(conversationId);
      setIsViewingLatest(false);
      setSelectedId(conversationId);
    } catch (error) {
      console.error("Failed to start conversation:", error);
    }
  }

  // SEND TEXT MESSAGE
  async function handleSendFromInput(
    content: string,
    replyToId?: string | null,
    stickerUrl?: string | null,
    messageType: "text" | "sticker" | "gif" = "text",
  ) {
    const hasMediaUrl =
      (messageType === "sticker" || messageType === "gif") && !!stickerUrl;

    if (!selectedId || (!content.trim() && !hasMediaUrl)) {
      return;
    }

    try {
      await sendMessage({
        conversationId: selectedId,
        content: content.trim(),
        messageType,
        stickerUrl,
        replyToId: replyToId ?? null,
      });

      setReplyTo(null);
    } catch (error) {
      console.error("Message sending failed:", error);
      console.error("Error details:", JSON.stringify(error, null, 2));
    }
  }

  // Send one non-image attachment.
  async function handleAttachment(file: File, replyToId?: string | null) {
    if (!selectedId || !file) return;

    const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
    const isVideo =
      file.type.startsWith("video/") ||
      ["mp4", "m4v", "mov", "webm", "ogv"].includes(ext);
    const isAudio =
      file.type.startsWith("audio/") ||
      ["mp3", "m4a", "aac", "wav", "ogg", "oga", "flac"].includes(ext);
    const showUploadModal = isVideo || isAudio || uploadBatchRef.current;
    const kind = isVideo ? "video" : isAudio ? "audio" : "file";
    if (mediaUploadLock.current) return;
    mediaUploadLock.current = true;
    let uploadedBytes = 0;
    if (showUploadModal)
      setMediaUpload({
        file,
        uploaded: 0,
        total: file.size,
        fileUploaded: 0,
        error: null,
        kind,
        replyToId,
      });

    try {
      await sendAttachment({
        conversationId: selectedId,
        file,
        replyToId,
        onProgress: (uploaded, total) => {
          uploadedBytes = uploaded;
          if (showUploadModal) {
            setMediaUpload({
              file,
              uploaded,
              total,
              fileUploaded: uploaded,
              error: null,
              kind,
              replyToId,
            });
          }
        },
      });
      uploadedBytes = file.size;
      if (showUploadModal) {
        setMediaUpload({
          file,
          uploaded: file.size,
          total: file.size,
          fileUploaded: file.size,
          error: null,
          kind,
          replyToId,
        });
        if (!uploadBatchRef.current) setMediaUpload(null);
      }
    } catch (error) {
      console.error("Attachment upload failed:", error);
      if (showUploadModal) {
        uploadBatchFailedRef.current = true;
        setMediaUpload({
          file,
          uploaded: uploadedBytes,
          total: file.size,
          fileUploaded: uploadedBytes,
          error:
            error instanceof Error
              ? error.message
              : "Upload failed. Please try again.",
          kind,
          replyToId,
        });
      }
      throw error;
    } finally {
      mediaUploadLock.current = false;
    }
  }

  // Send multiple images as one group.
  async function handleAttachments(
    files: File[],
    caption?: string,
    replyToId?: string | null,
  ) {
    if (!selectedId || files.length === 0 || mediaUploadLock.current) return;
    mediaUploadLock.current = true;
    const showUploadModal = files.length > 1 || uploadBatchRef.current;
    const total = files.reduce((sum, file) => sum + file.size, 0);
    let uploaded = 0;
    let activeFile: File | null = files[0];
    let activeFileUploaded = 0;
    if (showUploadModal)
      setMediaUpload({
        file: files[0],
        uploaded: 0,
        total,
        fileUploaded: 0,
        error: null,
        kind: "image",
        replyToId,
      });

    try {
      await sendImageGroup({
        conversationId: selectedId,
        files,
        caption,
        replyToId,
        onProgress: (loaded, allBytes, currentFile, currentFileUploaded) => {
          uploaded = loaded;
          activeFile = currentFile;
          activeFileUploaded = currentFileUploaded;
          if (showUploadModal)
            setMediaUpload({
              file: currentFile,
              uploaded: loaded,
              total: allBytes,
              fileUploaded: currentFileUploaded,
              error: null,
              kind: "image",
              replyToId,
            });
        },
      });
      if (showUploadModal && !uploadBatchRef.current) setMediaUpload(null);
    } catch (error) {
      console.error("Image group upload failed:", error);
      if (!showUploadModal) throw error;
      uploadBatchFailedRef.current = true;
      const failedFile =
        error && typeof error === "object" && "file" in error &&
        error.file instanceof File
          ? error.file
          : activeFile ?? files[0];
      setMediaUpload({
        file: failedFile,
        uploaded,
        total,
        fileUploaded: failedFile === activeFile ? activeFileUploaded : 0,
        error:
          error instanceof Error
            ? error.message
            : "Image upload failed. Please try again.",
        kind: "image",
        replyToId,
        retry: () => handleAttachments(files, caption, replyToId),
      });
      throw error;
    } finally {
      mediaUploadLock.current = false;
    }
  }

  async function handleVideoAttachments(
    files: File[],
    caption?: string,
    replyToId?: string | null,
  ) {
    if (!selectedId || files.length < 2) return;
    if (mediaUploadLock.current) return;
    mediaUploadLock.current = true;
    const total = files.reduce((sum, file) => sum + file.size, 0);
    let uploaded = 0;
    let activeFile: File | null = files[0];
    let activeFileUploaded = 0;
    setMediaUpload({
      file: files[0],
      uploaded: 0,
      total,
      fileUploaded: 0,
      error: null,
      kind: "video",
      replyToId,
    });

    try {
      await sendVideoGroup({
        conversationId: selectedId,
        files,
        caption,
        replyToId,
        onProgress: (loaded, allBytes, currentFile, currentFileUploaded) => {
          uploaded = loaded;
          activeFile = currentFile;
          activeFileUploaded = currentFileUploaded;
          setMediaUpload({
            file: currentFile,
            uploaded: loaded,
            total: allBytes,
            fileUploaded: currentFileUploaded,
            error: null,
            kind: "video",
            replyToId,
          });
        },
      });
      if (!uploadBatchRef.current) setMediaUpload(null);
    } catch (error) {
      console.error("Video group upload failed:", error);
      uploadBatchFailedRef.current = true;
      const failedFile =
        error && typeof error === "object" && "file" in error &&
        error.file instanceof File
          ? error.file
          : activeFile ?? files[0];
      setMediaUpload({
        file: failedFile,
        uploaded,
        total,
        fileUploaded: failedFile === activeFile ? activeFileUploaded : 0,
        error:
          error instanceof Error
            ? error.message
            : "Video upload failed. Please try again.",
        kind: "video",
        replyToId,
        retry: () => handleVideoAttachments(files, caption, replyToId),
      });
      throw error;
    } finally {
      mediaUploadLock.current = false;
    }
  }

  async function handleMixedMediaAttachments(
    files: File[],
    caption?: string,
    replyToId?: string | null,
  ) {
    if (!selectedId || files.length < 2 || mediaUploadLock.current) return;
    mediaUploadLock.current = true;
    const total = files.reduce((sum, file) => sum + file.size, 0);
    let uploaded = 0;
    let activeFile: File | null = files[0];
    let activeFileUploaded = 0;
    setMediaUpload({
      file: files[0],
      uploaded: 0,
      total,
      fileUploaded: 0,
      error: null,
      kind: "video",
      replyToId,
    });

    try {
      await sendMixedMediaGroup({
        conversationId: selectedId,
        files,
        caption,
        replyToId,
        onProgress: (loaded, allBytes, currentFile, currentFileUploaded) => {
          uploaded = loaded;
          activeFile = currentFile;
          activeFileUploaded = currentFileUploaded;
          const currentFileExtension =
            currentFile?.name.split(".").pop()?.toLowerCase() ?? "";
          const isVideo =
            currentFile?.type.startsWith("video/") ||
            ["mp4", "m4v", "mov", "webm", "ogv"].includes(
              currentFileExtension,
            );
          setMediaUpload({
            file: currentFile,
            uploaded: loaded,
            total: allBytes,
            fileUploaded: currentFileUploaded,
            error: null,
            kind: currentFile ? (isVideo ? "video" : "image") : "file",
            replyToId,
          });
        },
      });
      if (!uploadBatchRef.current) setMediaUpload(null);
    } catch (error) {
      console.error("Mixed media group upload failed:", error);
      uploadBatchFailedRef.current = true;
      const failedFile =
        error && typeof error === "object" && "file" in error &&
        error.file instanceof File
          ? error.file
          : activeFile ?? files[0];
      setMediaUpload({
        file: failedFile,
        uploaded,
        total,
        fileUploaded: failedFile === activeFile ? activeFileUploaded : 0,
        error:
          error instanceof Error
            ? error.message
            : "Media upload failed. Please try again.",
        kind:
          failedFile.type.startsWith("video/")
            ? "video"
            : failedFile.type.startsWith("image/")
              ? "image"
              : "file",
        replyToId,
        retry: () => handleMixedMediaAttachments(files, caption, replyToId),
      });
      throw error;
    } finally {
      mediaUploadLock.current = false;
    }
  }

  // LOADING
  if (isLoading) {
    return (
      <ChatLayout>
        <div className="flex h-full w-full items-center justify-center">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-chart-4 border-t-transparent" />
        </div>
      </ChatLayout>
    );
  }

  // UI
  const handleReply = (message: ChatMessage | null) => {
    setReplyTo(message);
    requestAnimationFrame(() => {
      messageInputRef.current?.focus();
    });
  };

  const handleForwardMessage = async (
    recipients: ForwardRecipient[],
    message: ChatMessage,
  ) => {
    if (forwardSubmissionLock.current) return;
    forwardSubmissionLock.current = true;

    try {
      const uniqueRecipients = [
        ...new Map(
          recipients.map((recipient) => [
            recipient.conversationId
              ? `conversation:${recipient.conversationId}`
              : `user:${recipient.userId ?? ""}`,
            recipient,
          ]),
        ).values(),
      ];
      const targetConversationIds = await Promise.all(
        uniqueRecipients.map((recipient) => {
          if (recipient.conversationId) return recipient.conversationId;
          if (recipient.kind === "user" && recipient.userId) {
            return createDirectConversation(recipient.userId);
          }
          throw new Error("The selected recipient is unavailable.");
        }),
      );

      await forwardMessage({
        targetConversationIds,
        originalMessage: message,
        originalMessages: groupMessagesToForward ?? [message],
      });

      if (uniqueRecipients.length === 1) {
        handleSelect(targetConversationIds[0]);
      }

      setMessageToForward(null);
      setGroupMessagesToForward(null);
    } catch (error) {
      console.error("Message forwarding failed:", error);
    } finally {
      forwardSubmissionLock.current = false;
    }
  };

  return (
    <ChatLayout>
      <div
        className={`h-full w-full shrink-0 md:block md:w-[29.1%] md:min-w-[320px] md:max-w-[420px] ${
          selectedId ? "hidden" : "block"
        }`}
      >
        <ChatSidebar
          selectedId={selectedId}
          onSelect={handleSelect}
          conversations={conversations}
          users={users}
          areUsersLoading={areUsersLoading}
          usersFailed={usersFailed}
          currentUserId={currentUserId}
          onStartChat={handleStartChat}
          typingMembers={typingMembers}
        />
      </div>

      <div
        className={`h-full min-h-0 min-w-0 flex-1 ${
          selectedId ? "flex" : "hidden"
        } md:flex`}
      >
        {conversationWithMessages ? (
          <ChatWindow
            onAtLatestChange={setIsViewingLatest}
            replyTo={replyTo}
            onReply={handleReply}
            onSend={handleSendFromInput}
            currentUserId={currentUserId}
            onAttachment={handleAttachment}
            hasMoreMessages={!!hasNextPage}
            isLoadingMessages={isMessagesLoading}
            onBack={() => {
              setIsViewingLatest(false);
              setTypingMembers(null);
              setSelectedId("");
            }}
            onAttachments={handleAttachments}
            onVideoAttachments={handleVideoAttachments}
            onMixedMediaAttachments={handleMixedMediaAttachments}
            onUploadBatchChange={handleUploadBatchChange}
            onClearComposerReady={handleClearComposerReady}
            onLoadOlder={() => fetchNextPage()}
            isLoadingOlder={isFetchingNextPage}
            conversation={conversationWithMessages}
            onTypingMembersChange={handleTypingMembersChange}
            onForward={(message, groupMessages) => {
              setMessageToForward(message);
              setGroupMessagesToForward(groupMessages ?? null);
            }}
          />
        ) : (
          <div className="hidden flex-1 flex-col items-center justify-center bg-muted px-6 text-center md:flex">
            <div className="mb-6 flex h-24 w-24 items-center justify-center opacity-75">
              <MessageIcon />
            </div>

            <h2 className="text-[17px] font-bold text-foreground">
              {t("welcomeTitle")}
            </h2>

            <p className="mt-2 max-w-[320px] text-[13px] leading-relaxed text-muted-foreground">
              {t("welcomeDescription")}
            </p>
          </div>
        )}
      </div>
      <ForwardMessageModal
        message={messageToForward}
        groupMessages={groupMessagesToForward}
        conversations={conversations}
        users={users}
        currentUserId={currentUserId}
        isLoadingRecipients={isLoading || areUsersLoading}
        recipientsFailed={conversationsFailed || usersFailed}
        isForwarding={isForwarding}
        onClose={() => {
          setMessageToForward(null);
          setGroupMessagesToForward(null);
        }}
        onForward={handleForwardMessage}
      />
      <MediaUploadProgressModal
        upload={mediaUpload}
        onRetry={() => {
          if (!mediaUpload) return;
          if (!mediaUpload.retry && !mediaUpload.file) return;
          const retry = mediaUpload.retry
            ? mediaUpload.retry()
            : handleAttachment(mediaUpload.file!, mediaUpload.replyToId);
          void retry.then(() => clearComposerRef.current?.()).catch(() => {});
        }}
        onClose={() => setMediaUpload(null)}
      />
    </ChatLayout>
  );
}
