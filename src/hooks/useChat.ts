"use client";

import { createClient } from "@/src/lib";
import { ChatMessage, ChatUser } from "../types";
import type { ChatConversation } from "../types/chat";
import { Upload } from "tus-js-client";
import {
  useQuery,
  useMutation,
  useQueryClient,
  useInfiniteQuery,
} from "@tanstack/react-query";
import {
  messageDeletionKey,
  updateConversationPreview,
  upsertCachedMessage,
} from "./messageCache";
import {
  getSignedAttachmentUrl,
  getSignedAttachmentUrls,
} from "@/src/utils/signedAttachmentUrls";
import { buildMediaGroupReplyPreview } from "@/src/utils/mediaGroupReplyPreview";

export function useCreateDirectConversation() {
  const supabase = createClient();

  return useMutation({
    mutationKey: ["createDirectConversation"],
    mutationFn: async (otherUserId: string) => {
      const { data, error } = await supabase.rpc("create_direct_conversation", {
        p_other_user_id: otherUserId,
      });

      if (error) throw error;
      return data as string;
    },
  });
}

export function useSearchUsers(query: string, enabled = true) {
  const supabase = createClient();

  return useInfiniteQuery({
    queryKey: ["searchUsers", query],
    enabled,

    initialPageParam: 0,

    queryFn: async ({ pageParam }) => {
      const { data, error } = await supabase.rpc("search_chat_users", {
        p_query: query.trim(),
        p_limit: 10,
        p_offset: pageParam,
      });

      if (error) throw error;

      return (data ?? []) as ChatUser[];
    },

    getNextPageParam: (lastPage, allPages) => {
      if (lastPage.length < 10) return undefined;

      return allPages.reduce((total, page) => total + page.length, 0);
    },
  });
}

export function useMessages(conversationId: string, currentUserId?: string) {
  const supabase = createClient();
  const queryClient = useQueryClient();

  const PAGE_SIZE = 15;

  return useInfiniteQuery({
    queryKey: ["messages", conversationId],
    initialPageParam: null as string | null,

    queryFn: async ({ pageParam }) => {
      let userId = currentUserId;

      if (!userId) {
        const {
          data: { user },
          error: authError,
        } = await supabase.auth.getUser();

        if (authError || !user) {
          throw new Error("You must be logged in.");
        }

        userId = user.id;
      }

      const messageRequestStartedAt = Date.now();
      let request = supabase
        .from("messages")
        // message_deletions has a real FK to messages.message_id. Its RLS
        // policy limits this embedded collection to the current user's rows.
        .select("*, message_deletions(message_id)")

        .eq("conversation_id", conversationId)
        .order("created_at", { ascending: false })

        .limit(PAGE_SIZE);

      if (pageParam) {
        request = request.lt("created_at", pageParam);
      }

      const { data, error } = await request;

      if (error) throw error;

      type MessageWithDeletion = ChatMessage & {
        message_deletions?: { message_id: string }[] | null;
      };
      const fetchedMessages = [
        ...((data ?? []) as MessageWithDeletion[]),
      ].reverse();
      const replyIds = [
        ...new Set(
          fetchedMessages
            .map((message) => message.reply_to_id)
            .filter((id): id is string => Boolean(id)),
        ),
      ];
      let repliedMessages: MessageWithDeletion[] = [];
      if (replyIds.length) {
        const { data: replyRows, error: replyError } = await supabase
          .from("messages")
          .select("*, message_deletions(message_id)")
          .in("id", replyIds);
        if (replyError) throw replyError;
        repliedMessages = (replyRows ?? []) as MessageWithDeletion[];
      }

      // Replies and visible page messages may point at media groups. Reuse a
      // cached full group where available, then fetch all missing groups in
      // one request instead of querying once per reply.
      const relatedMessages = [...fetchedMessages, ...repliedMessages];
      const mediaGroupIds = [
        ...new Set(
          relatedMessages
            .map((message) => message.media_group_id)
            .filter((id): id is string => !!id),
        ),
      ];
      const mediaGroupRowsById = new Map<string, MessageWithDeletion[]>();
      const missingMediaGroupIds: string[] = [];
      for (const groupId of mediaGroupIds) {
        const cachedGroup = queryClient.getQueryData<MessageWithDeletion[]>([
          "media-group-reply",
          conversationId,
          groupId,
        ]);
        if (cachedGroup) mediaGroupRowsById.set(groupId, cachedGroup);
        else missingMediaGroupIds.push(groupId);
      }

      if (missingMediaGroupIds.length > 0) {
        const { data: groupRows, error: groupError } = await supabase
          .from("messages")
          .select("*, message_deletions(message_id)")
          .eq("conversation_id", conversationId)
          .in("media_group_id", missingMediaGroupIds)
          .order("media_group_order", { ascending: true, nullsFirst: false })
          .order("created_at", { ascending: true });
        if (groupError) throw groupError;

        for (const groupId of missingMediaGroupIds) {
          const rowsForGroup = ((groupRows ?? []) as MessageWithDeletion[]).filter(
            (row) => row.media_group_id === groupId,
          );
          mediaGroupRowsById.set(groupId, rowsForGroup);
          queryClient.setQueryData(
            ["media-group-reply", conversationId, groupId],
            rowsForGroup,
          );
        }
      }

      const relatedDeletionRows = [
        ...relatedMessages,
        ...[...mediaGroupRowsById.values()].flat(),
      ];
      const relatedMessagesById = new Map(
        relatedDeletionRows.map((message) => [message.id, message]),
      );

      // Record both positive and negative deletion results. Realtime deletion
      // events and delete mutations write to this same per-message cache key.
      const hiddenIds = new Set<string>();
      for (const message of relatedMessagesById.values()) {
        const key = messageDeletionKey(message.id, userId);
        const cachedDeletion = queryClient.getQueryState<boolean>(key);
        if (
          !cachedDeletion ||
          cachedDeletion.dataUpdatedAt < messageRequestStartedAt
        ) {
          const deletedForMe = (message.message_deletions ?? []).some(
            (deletion) => deletion.message_id === message.id,
          );
          queryClient.setQueryData(key, deletedForMe);
        }
        if (queryClient.getQueryData<boolean>(key) === true) {
          hiddenIds.add(message.id);
        }
      }

      const groupPreviewWithoutUrls = new Map(
        [...mediaGroupRowsById].map(([groupId, rows]) => [
          groupId,
          buildMediaGroupReplyPreview(rows, hiddenIds, new Map()),
        ]),
      );

      // Prefer the shared profile cache, then current conversation member
      // metadata. Only query profiles that cannot be resolved from either.
      const profileIds = [
        ...new Set(relatedMessages.map((message) => message.sender_id)),
      ];
      const conversation = queryClient
        .getQueryData<ChatConversation[]>(["conversations", userId])
        ?.find((item) => item.id === conversationId);
      const senderMap = new Map<
        string,
        NonNullable<ChatMessage["sender_profile"]>
      >();
      const missingProfileIds: string[] = [];

      for (const id of profileIds) {
        const profileKey = ["profile", id] as const;
        const profileState = queryClient.getQueryState<NonNullable<
          ChatMessage["sender_profile"]
        > | null>(profileKey);
        const cachedProfile = profileState?.data;
        const groupMember = conversation?.group_members?.find(
          (member) => member.id === id,
        );
        const memberProfile = groupMember
          ? {
              id,
              full_name: groupMember.full_name,
              username: groupMember.username,
              avatar_url: groupMember.avatar_url,
            }
          : conversation?.other_user_id === id
            ? {
                id,
                full_name: conversation.name,
                username: conversation.other_user_username,
                avatar_url: conversation.other_user_avatar,
              }
            : null;
        const profile = cachedProfile ?? memberProfile;
        if (profile) senderMap.set(id, profile);
        else if (!profileState || profileState.data === undefined) {
          missingProfileIds.push(id);
        }
      }

      if (missingProfileIds.length) {
        const { data: missingProfiles, error: profileError } = await supabase
          .from("profiles")
          .select("id, full_name, username, avatar_url")
          .in("id", missingProfileIds);
        if (profileError) throw profileError;
        for (const profile of missingProfiles ?? []) {
          senderMap.set(profile.id, profile);
          queryClient.setQueryData(["profile", profile.id], profile);
        }
        const foundProfileIds = new Set(
          (missingProfiles ?? []).map((profile) => profile.id),
        );
        for (const id of missingProfileIds) {
          if (!foundProfileIds.has(id)) {
            queryClient.setQueryData(["profile", id], null);
          }
        }
      }

      const messages = fetchedMessages.map((message) => {
        const cleaned = { ...message };
        delete cleaned.message_deletions;
        return cleaned;
      });
      const cleanedReplies = repliedMessages.map((message) => {
        const cleaned = { ...message };
        delete cleaned.message_deletions;
        return cleaned;
      });
      const attachmentPaths = [
        ...new Set(
          [
            ...[...messages, ...cleanedReplies]
              .filter(
                (message) =>
                  message.attachment_path &&
                  !message.is_deleted_for_everyone &&
                  !hiddenIds.has(message.id),
              )
              .map((message) => message.attachment_path as string),
            ...[...groupPreviewWithoutUrls.values()]
              .map((preview) => preview?.thumbnailPath)
              .filter((path): path is string => !!path),
          ],
        ),
      ];
      const attachmentUrls = await getSignedAttachmentUrls(
        attachmentPaths,
      ).catch((error) => {
        console.error("Message attachment URL signing failed:", error);
        return new Map<string, string>();
      });

      const replyMessageMap = new Map(
        cleanedReplies.map((message) => [
          message.id,
          {
            ...message,
            deleted_for_me: hiddenIds.has(message.id),
            attachment_url:
              message.attachment_path &&
              !message.is_deleted_for_everyone &&
              !hiddenIds.has(message.id)
                ? (attachmentUrls.get(message.attachment_path) ?? null)
                : null,
            sender_profile: senderMap.get(message.sender_id) ?? null,
            media_group_reply_preview: message.media_group_id
              ? buildMediaGroupReplyPreview(
                  mediaGroupRowsById.get(message.media_group_id) ?? [],
                  hiddenIds,
                  attachmentUrls,
                )
              : null,
          },
        ]),
      );

      return messages.map((message) => ({
        ...message,
        sender_profile: senderMap.get(message.sender_id) ?? null,
        deleted_for_me: hiddenIds.has(message.id),
        attachment_url:
          message.attachment_path &&
          !message.is_deleted_for_everyone &&
          !hiddenIds.has(message.id)
            ? (attachmentUrls.get(message.attachment_path) ?? null)
            : null,
        reply_to_message: message.reply_to_id
          ? (replyMessageMap.get(message.reply_to_id) ?? null)
          : null,
        media_group_reply_preview: message.media_group_id
          ? buildMediaGroupReplyPreview(
              mediaGroupRowsById.get(message.media_group_id) ?? [],
              hiddenIds,
              attachmentUrls,
            )
          : null,
      }));
    },

    getNextPageParam: (lastPage) => {
      if (lastPage.length < PAGE_SIZE) return undefined;

      return lastPage[0]?.created_at;
    },

    enabled: !!conversationId,
    staleTime: 60_000,
    gcTime: 15 * 60 * 1000,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
  });
}

function generateTempId() {
  return `temp-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function useSendMessage(currentUserId: string) {
  const supabase = createClient();
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: ["sendMessage"],

    mutationFn: async (message: {
      conversationId: string;
      content: string;
      messageType?: "text" | "image" | "file" | "sticker" | "gif";
      replyToId?: string | null;
      stickerUrl?: string | null;
    }) => {
      const {
        data: { user },
        error: authError,
      } = await supabase.auth.getUser();

      if (authError || !user) {
        throw new Error("You must be logged in to send messages.");
      }

      const { data, error } = await supabase
        .from("messages")
        .insert({
          conversation_id: message.conversationId,
          sender_id: user.id,
          content: message.content,
          message_type: message.messageType || "text",
          reply_to_id: message.replyToId ?? null,
          sticker_url: message.stickerUrl ?? null,
        })
        .select()
        .single();

      if (error) throw error;

      return data;
    },

    onMutate: async (variables) => {
      const queryKey = ["messages", variables.conversationId];

      await queryClient.cancelQueries({ queryKey });

      const cachedMessages = queryClient.getQueryData<{
        pages: ChatMessage[][];
        pageParams: unknown[];
      }>(queryKey);
      const replyToMessage = variables.replyToId
        ? (cachedMessages?.pages
            .flat()
            .find((message) => message.id === variables.replyToId) ?? null)
        : null;

      const tempId = generateTempId();

      const optimisticMessage = {
        id: tempId,
        read_at: null,
        reactions: [],
        reply_count: 0,
        status: "sending",
        delivered_at: null,
        attachment_url: null,
        attachment_path: null,
        attachment_name: null,
        sticker_url: variables.stickerUrl ?? null,
        sender_id: currentUserId,
        content: variables.content,
        created_at: new Date().toISOString(),
        reply_to_id: variables.replyToId ?? null,
        conversation_id: variables.conversationId,
        message_type: variables.messageType || "text",
        reply_to_message: replyToMessage,
      };

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      queryClient.setQueryData(queryKey, (old: any) => {
        // Initialize the infinite-query cache if it doesn't exist.
        if (!old?.pages?.length) {
          return {
            pages: [[optimisticMessage]],
            pageParams: [null],
          };
        }

        return {
          ...old,
          pages: [
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            ...old.pages.map((page: any[], index: number) =>
              index === 0 ? [...page, optimisticMessage] : page,
            ),
          ],
        };
      });

      return { tempId, queryKey, replyToMessage };
    },

    onSuccess: (data, variables, context) => {
      if (!context) return;

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      queryClient.setQueryData(context.queryKey, (old: any) => {
        if (!old?.pages?.length) {
          return {
            pages: [
              [
                {
                  ...data,
                  attachment_url: null,
                  reply_to_message: context.replyToMessage,
                },
              ],
            ],
            pageParams: [null],
          };
        }

        const oldPages = old.pages as Array<Array<{ id: string }>>;
        const serverMessageAlreadyExists = oldPages.some((page) =>
          page.some((message) => message.id === data.id),
        );
        let replaced = false;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const pages = old.pages.map((page: any[]) => {
          if (serverMessageAlreadyExists) {
            return page.filter((message) => {
              if (message.id !== context.tempId) return true;
              replaced = true;
              return false;
            });
          }

          return page.map((message) => {
            if (message.id !== context.tempId) return message;
            replaced = true;
            return {
              ...message,
              ...data,
              attachment_url: message.attachment_url ?? null,
              reply_to_message:
                message.reply_to_message ?? context.replyToMessage,
            };
          });
        });

        if (!replaced && !serverMessageAlreadyExists) {
          pages[0] = [
            ...pages[0],
            {
              ...data,
              attachment_url: null,
              reply_to_message: context.replyToMessage,
            },
          ];
        }

        return { ...old, pages };
      });

      // Realtime may have received this same insert already. The cache helper
      // makes this update idempotent, so the sidebar stays current without a
      // get_user_conversations refetch or duplicate unread increment.
      updateConversationPreview(
        queryClient,
        data as ChatMessage,
        currentUserId,
      );
    },

    onError: (error, variables, context) => {
      console.error("Message sending failed:", error);
      console.error("Error details:", JSON.stringify(error, null, 2));

      if (!context) return;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      queryClient.setQueryData(context.queryKey, (old: any) => {
        if (!old?.pages?.length) return old;

        return {
          ...old,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          pages: old.pages.map((page: any[]) =>
            page.filter((message) => message.id !== context.tempId),
          ),
        };
      });
    },
  });
}

export function useSendAttachment() {
  const supabase = createClient();
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: ["sendAttachment"],

    mutationFn: async ({
      conversationId,
      file,
      caption = "",
      replyToId = null,
      onProgress,
    }: {
      conversationId: string;
      file: File;
      caption?: string;
      replyToId?: string | null;
      onProgress?: (uploadedBytes: number, totalBytes: number) => void;
    }) => {
      const {
        data: { user },
        error: userError,
      } = await supabase.auth.getUser();

      if (userError || !user) {
        throw new Error("You must be logged in to send attachments.");
      }

      const safeFileName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");

      const randomId = Array.from(
        crypto.getRandomValues(new Uint8Array(16)),
        (byte) => byte.toString(16).padStart(2, "0"),
      ).join("");

      const filePath = `${conversationId}/${user.id}/${randomId}-${safeFileName}`;

      const isImage = file.type.startsWith("image/");
      const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
      const isVideo =
        file.type.startsWith("video/") ||
        ["mp4", "m4v", "mov", "webm", "ogv"].includes(extension);
      const isAudio =
        file.type.startsWith("audio/") ||
        ["mp3", "m4a", "aac", "wav", "ogg", "oga", "flac"].includes(extension);
      const messageType = isImage
        ? "image"
        : isVideo
          ? "video"
          : isAudio
            ? "audio"
            : "file";

      if (isVideo || isAudio) {
        const {
          data: { session },
          error: sessionError,
        } = await supabase.auth.getSession();
        if (sessionError || !session)
          throw (
            sessionError ??
            new Error("Your session has expired. Please sign in again.")
          );

        const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
        if (!supabaseUrl) throw new Error("Supabase is not configured.");

        await new Promise<void>((resolve, reject) => {
          const upload = new Upload(file, {
            endpoint: `${supabaseUrl}/storage/v1/upload/resumable`,
            headers: {
              authorization: `Bearer ${session.access_token}`,
              apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
            },

            metadata: {
              bucketName: "chat-attachments",
              objectName: filePath,
              contentType: file.type || "application/octet-stream",
              cacheControl: "3600",
            },
            chunkSize: 6 * 1024 * 1024,
            retryDelays: [0, 1000, 3000, 5000],
            onProgress: (uploadedBytes, totalBytes) =>
              onProgress?.(uploadedBytes, totalBytes),

            onError: reject,
            onSuccess: () => resolve(),
          });
          upload.start();
        });
      } else {
        const { error: uploadError } = await supabase.storage
          .from("chat-attachments")
          .upload(filePath, file, {
            cacheControl: "3600",
            upsert: false,
            contentType: file.type || "application/octet-stream",
          });
        if (uploadError) throw uploadError;
      }

      const { data, error: insertError } = await supabase
        .from("messages")
        .insert({
          conversation_id: conversationId,
          sender_id: user.id,
          content: isImage ? caption.trim() : file.name,
          message_type: messageType,
          reply_to_id: replyToId,
          attachment_path: filePath,
          attachment_name: file.name,
          attachment_type: file.type,
          attachment_size: file.size,
        })
        .select()
        .single();

      if (insertError) {
        await supabase.storage.from("chat-attachments").remove([filePath]);

        throw insertError;
      }

      return data;
    },
    onSuccess: async (data, variables) => {
      const message = data as unknown as ChatMessage;
      const cachedMessages = queryClient.getQueryData<{
        pages?: ChatMessage[][];
      }>(["messages", variables.conversationId]);
      const replyToMessage = variables.replyToId
        ? (cachedMessages?.pages
            ?.flat()
            .find((item) => item.id === variables.replyToId) ?? null)
        : null;

      const cachedProfile = queryClient.getQueryData<
        ChatMessage["sender_profile"]
      >(["profile", message.sender_id]);
      let attachmentUrl: string | null = null;
      if (message.attachment_path) {
        try {
          attachmentUrl = await getSignedAttachmentUrl(message.attachment_path);
        } catch (error) {
          console.error("Sent attachment URL failed:", error);
        }
      }

      const enrichedMessage: ChatMessage = {
        ...message,
        direction: "outgoing",
        from_me: true,
        is_own: true,
        attachment_url: attachmentUrl,
        sender_profile: cachedProfile ?? null,
        reply_to_message: replyToMessage,
        read_at: message.read_at ?? null,
        delivered_at: message.delivered_at ?? null,
        status: message.read_at
          ? "read"
          : message.delivered_at
            ? "delivered"
            : "sent",
      };

      upsertCachedMessage(
        queryClient,
        variables.conversationId,
        enrichedMessage,
      );
      updateConversationPreview(
        queryClient,
        enrichedMessage,
        message.sender_id,
      );
    },
  });
}

function generateGroupId(): string {
  return crypto.randomUUID();
}

type GroupMediaType = "image" | "video" | "mixed";
type MediaGroupInsert = {
  conversation_id: string;
  sender_id: string;
  content: string;
  message_type: "image" | "video";
  reply_to_id: string | null;
  attachment_path: string;
  attachment_name: string;
  attachment_type: string;
  attachment_size: number;
  media_group_id: string;
  media_group_order: number;
};

function inferGroupedMediaType(file: File): "image" | "video" {
  const mimeType = file.type.toLowerCase();
  if (mimeType.startsWith("image/")) return "image";
  if (mimeType.startsWith("video/")) return "video";
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  if (["mp4", "m4v", "mov", "webm", "ogv"].includes(extension)) return "video";
  if (
    ["jpg", "jpeg", "png", "gif", "webp", "heic", "heif", "avif"].includes(
      extension,
    )
  )
    return "image";

  throw new Error(`Unsupported media type for ${file.name}.`);
}

export function useSendImageGroup(mediaType: GroupMediaType = "image") {
  const supabase = createClient();
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: ["sendMediaGroup", mediaType],

    mutationFn: async ({
      conversationId,
      files,
      caption = "",
      replyToId = null,
      onProgress,
    }: {
      conversationId: string;
      files: File[];
      caption?: string;
      replyToId?: string | null;
      onProgress?: (
        uploadedBytes: number,
        totalBytes: number,
        currentFile: File | null,
        currentFileUploadedBytes: number,
      ) => void;
    }) => {
      const {
        data: { session },
        error: authError,
      } = await supabase.auth.getSession();
      const user = session?.user;

      if (authError || !user) {
        throw new Error(
          `You must be logged in to send ${mediaType === "image" ? "images" : "media"}.`,
        );
      }

      if (files.length === 0) {
        throw new Error(
          `Select at least one ${mediaType === "image" ? "image" : "media file"}.`,
        );
      }

      const mediaGroupId = generateGroupId();

      const uploadedPaths: string[] = [];
      const fileProgress = files.map(() => 0);
      const totalSize = files.reduce((total, file) => total + file.size, 0);
      const reportProgress = (currentFile: File | null, fileBytes = 0) => {
        onProgress?.(
          fileProgress.reduce((sum, value) => sum + value, 0),
          totalSize,
          currentFile,
          fileBytes,
        );
      };

      const hasVideoUploads =
        mediaType === "video" ||
        (mediaType === "mixed" &&
          files.some((file) => inferGroupedMediaType(file) === "video"));
      if (hasVideoUploads && !session) {
        throw new Error("Your session has expired. Please sign in again.");
      }

      try {
        const rows: MediaGroupInsert[] = [];
        const failedUploads: { file: File; reason: unknown }[] = [];

        for (const [index, file] of files.entries()) {
          // The UI switches to this file before its storage request starts.
          reportProgress(file, fileProgress[index]);

          try {
            const fileMediaType =
              mediaType === "mixed" ? inferGroupedMediaType(file) : mediaType;
            const safeFileName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
            const randomId = Array.from(
              crypto.getRandomValues(new Uint8Array(16)),
              (byte) => byte.toString(16).padStart(2, "0"),
            ).join("");
            const filePath = `${conversationId}/${user.id}/${randomId}-${safeFileName}`;

            if (fileMediaType === "video") {
              const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
              if (!supabaseUrl || !session)
                throw new Error("Supabase is not configured.");

              await new Promise<void>((resolve, reject) => {
                const upload = new Upload(file, {
                  endpoint: `${supabaseUrl}/storage/v1/upload/resumable`,
                  headers: {
                    authorization: `Bearer ${session.access_token}`,
                    apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
                  },
                  metadata: {
                    bucketName: "chat-attachments",
                    objectName: filePath,
                    contentType: file.type || "application/octet-stream",
                    cacheControl: "3600",
                  },
                  chunkSize: 6 * 1024 * 1024,
                  retryDelays: [0, 1000, 3000, 5000],
                  onProgress: (uploadedBytes) => {
                    fileProgress[index] = uploadedBytes;
                    reportProgress(file, uploadedBytes);
                  },
                  onError: reject,
                  onSuccess: () => resolve(),
                });
                upload.start();
              });
            } else {
              const { error: uploadError } = await supabase.storage
                .from("chat-attachments")
                .upload(filePath, file, {
                  cacheControl: "3600",
                  upsert: false,
                  contentType: file.type || "application/octet-stream",
                });
              if (uploadError) throw uploadError;
            }

            fileProgress[index] = file.size;
            uploadedPaths.push(filePath);
            rows.push({
              conversation_id: conversationId,
              sender_id: user.id,
              content: index === 0 ? caption.trim() : "",
              message_type: fileMediaType,
              reply_to_id: index === 0 ? replyToId : null,
              attachment_path: filePath,
              attachment_name: file.name,
              attachment_type: file.type,
              attachment_size: file.size,
              media_group_id: mediaGroupId,
              media_group_order: index,
            });
          } catch (reason) {
            failedUploads.push({ file, reason });
          }
        }

        if (failedUploads.length > 0) {
          const { file, reason } = failedUploads[0];
          const message = reason instanceof Error ? reason.message : "Upload failed.";
          throw Object.assign(new Error(`${file.name}: ${message}`, { cause: reason }), {
            file,
          });
        }

        // All files have transferred; stop presenting the last completed file
        // as active while the grouped message rows are being inserted.
        reportProgress(null);

        const { data, error } = await supabase
          .from("messages")
          .insert(rows)
          .select();

        if (error) throw error;

        return data;
      } catch (error) {
        if (uploadedPaths.length > 0) {
          await supabase.storage.from("chat-attachments").remove(uploadedPaths);
        }

        throw error;
      }
    },

    onSuccess: async (data) => {
      const orderedRows = [...((data ?? []) as ChatMessage[])].sort(
        (left, right) =>
          (left.media_group_order ?? 0) - (right.media_group_order ?? 0),
      );
      if (!orderedRows.length) return;

      const senderId = orderedRows[0].sender_id;
      const conversationId = orderedRows[0].conversation_id;
      const cachedMessages = queryClient.getQueryData<{
        pages?: ChatMessage[][];
      }>(["messages", conversationId]);
      const cachedProfile = queryClient.getQueryData<
        ChatMessage["sender_profile"]
      >(["profile", senderId]);
      const replyToMessage = orderedRows[0].reply_to_id
        ? (cachedMessages?.pages
            ?.flat()
            .find((message) => message.id === orderedRows[0].reply_to_id) ??
          null)
        : null;
      const attachmentPaths = orderedRows.flatMap((message) =>
        message.attachment_path ? [message.attachment_path] : [],
      );
      const attachmentUrls = await getSignedAttachmentUrls(attachmentPaths).catch(
        (error) => {
          console.error("Sent media URL signing failed:", error);
          return new Map<string, string>();
        },
      );
      const mediaGroupReplyPreview = buildMediaGroupReplyPreview(
        orderedRows,
        new Set(),
        attachmentUrls,
      );

      for (const [index, row] of orderedRows.entries()) {
        const message: ChatMessage = {
          ...row,
          direction: "outgoing",
          from_me: true,
          is_own: true,
          sender_profile: cachedProfile ?? null,
          attachment_url: row.attachment_path
            ? (attachmentUrls.get(row.attachment_path) ?? null)
            : null,
          reply_to_message: index === 0 ? replyToMessage : null,
          media_group_reply_preview: mediaGroupReplyPreview,
          deleted_for_me: false,
          read_at: row.read_at ?? null,
          delivered_at: row.delivered_at ?? null,
          status: row.read_at
            ? "read"
            : row.delivered_at
              ? "delivered"
              : "sent",
        };
        upsertCachedMessage(queryClient, conversationId, message);
      }

      const latestMessage = orderedRows.reduce((latest, message) =>
        message.created_at > latest.created_at ? message : latest,
      );
      updateConversationPreview(
        queryClient,
        latestMessage,
        senderId,
      );
    },
  });
}

export function useCreateGroupConversation(currentUserId?: string) {
  const supabase = createClient();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      title,
      memberIds,
    }: {
      title: string;
      memberIds: string[];
    }) => {
      const { data, error } = await supabase.rpc("create_group_conversation", {
        p_title: title,
        p_member_ids: memberIds,
      });

      if (error) throw error;

      return data as string;
    },

    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: currentUserId
          ? ["conversations", currentUserId]
          : ["conversations"],
        exact: !!currentUserId,
      });
    },
  });
}

export function useUpdateGroupName(currentUserId?: string) {
  const supabase = createClient();
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: ["update-group-name", currentUserId],
    mutationFn: async ({
      conversationId,
      name,
    }: {
      conversationId: string;
      name: string;
    }) => {
      const { data, error } = await supabase.rpc("update_group_name", {
        p_conversation_id: conversationId,
        p_title: name,
      });

      if (error) throw error;
      return data as string;
    },
    onSuccess: async (name, { conversationId }) => {
      queryClient.setQueriesData<ChatConversation[]>(
        { queryKey: ["conversations"] },
        (conversations) =>
          conversations?.map((conversation) =>
            conversation.id === conversationId
              ? { ...conversation, name }
              : conversation,
          ),
      );

      await queryClient.invalidateQueries({
        queryKey: ["messages", conversationId],
        exact: true,
      });
    },
  });
}

export function useLeaveGroupConversation() {
  const supabase = createClient();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (conversationId: string) => {
      const { data, error } = await supabase.rpc("leave_group_conversation", {
        p_conversation_id: conversationId,
      });

      if (error) throw error;
      return data;
    },

    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: ["conversations"],
      });
    },
  });
}

export function useDeleteGroupConversation() {
  const supabase = createClient();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (conversationId: string) => {
      const { data, error } = await supabase.rpc("delete_group_conversation", {
        p_conversation_id: conversationId,
      });

      if (error) throw error;
      return data;
    },

    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: ["conversations"],
      });
    },
  });
}

export function useAddGroupMembers() {
  const supabase = createClient();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      conversationId,
      memberIds,
    }: {
      conversationId: string;
      memberIds: string[];
    }) => {
      const { data, error } = await supabase.rpc("add_group_members", {
        p_conversation_id: conversationId,
        p_member_ids: memberIds,
      });

      if (error) throw error;

      return data;
    },

    onSuccess: async (_, variables) => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ["conversations"],
        }),
        queryClient.invalidateQueries({
          queryKey: ["messages", variables.conversationId],
        }),
      ]);
    },
  });
}

export function usePromoteGroupMember() {
  const supabase = createClient();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      conversationId,
      memberId,
    }: {
      conversationId: string;
      memberId: string;
    }) => {
      const { data, error } = await supabase.rpc("promote_group_member", {
        p_conversation_id: conversationId,
        p_member_id: memberId,
      });

      if (error) throw error;
      return data;
    },

    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: ["conversations"],
      });
    },
  });
}

export function useDemoteGroupMember() {
  const supabase = createClient();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      conversationId,
      memberId,
    }: {
      conversationId: string;
      memberId: string;
    }) => {
      const { data, error } = await supabase.rpc("demote_group_member", {
        p_conversation_id: conversationId,
        p_member_id: memberId,
      });

      if (error) throw error;
      return data;
    },

    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: ["conversations"],
      });
    },
  });
}

export function useBanGroupMember() {
  const supabase = createClient();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      conversationId,
      memberId,
    }: {
      conversationId: string;
      memberId: string;
    }) => {
      const { data, error } = await supabase.rpc("ban_group_member", {
        p_conversation_id: conversationId,
        p_member_id: memberId,
      });

      if (error) throw error;
      return data;
    },

    onSuccess: async (_, variables) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["conversations"] }),
        queryClient.invalidateQueries({
          queryKey: ["bannedGroupMembers", variables.conversationId],
        }),
        queryClient.invalidateQueries({
          queryKey: ["messages", variables.conversationId],
        }),
      ]);
    },
  });
}

export function useUnbanGroupMember() {
  const supabase = createClient();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      conversationId,
      memberId,
    }: {
      conversationId: string;
      memberId: string;
    }) => {
      const { data, error } = await supabase.rpc("unban_group_member", {
        p_conversation_id: conversationId,
        p_member_id: memberId,
      });

      if (error) throw error;
      return data;
    },

    onSuccess: async (_, variables) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["conversations"] }),
        queryClient.invalidateQueries({
          queryKey: ["bannedGroupMembers", variables.conversationId],
        }),
        queryClient.invalidateQueries({
          queryKey: ["messages", variables.conversationId],
        }),
      ]);
    },
  });
}

export function useBannedGroupMembers(conversationId: string, enabled = true) {
  const supabase = createClient();

  return useQuery({
    queryKey: ["bannedGroupMembers", conversationId],

    queryFn: async () => {
      const { data: bannedRows, error: bannedError } = await supabase
        .from("conversation_members")
        .select("user_id")
        .eq("conversation_id", conversationId)
        .eq("is_banned", true);

      if (bannedError) throw bannedError;

      const bannedIds = (bannedRows ?? []).map((row) => row.user_id);

      if (bannedIds.length === 0) return [];

      const { data: profiles, error: profilesError } = await supabase
        .from("profiles")
        .select("id, username, full_name, avatar_url")
        .in("id", bannedIds);

      if (profilesError) throw profilesError;

      return profiles ?? [];
    },

    enabled: enabled && !!conversationId,
    staleTime: 30_000,
  });
}

export function useForwardMessage() {
  const supabase = createClient();
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: ["forwardMessage"],

    mutationFn: async ({
      targetConversationIds,
      originalMessage,
      originalMessages,
    }: {
      targetConversationIds: string[];
      originalMessage: ChatMessage;
      originalMessages?: ChatMessage[];
    }) => {
      const uniqueConversationIds = [...new Set(targetConversationIds)];
      let forwardedMessages = [
        ...new Map(
          (originalMessages?.length ? originalMessages : [originalMessage]).map(
            (message) => [message.id, message],
          ),
        ).values(),
      ];
      if (uniqueConversationIds.length === 0) {
        throw new Error("Select at least one conversation to forward to.");
      }
      // Read the already authenticated local session to avoid a redundant
      // /auth/v1/user request. Storage and database RLS remain authoritative.
      const {
        data: { session },
        error: authError,
      } = await supabase.auth.getSession();
      const user = session?.user;

      if (authError || !user) {
        throw new Error("You must be logged in to forward messages.");
      }

      if (originalMessage.media_group_id && forwardedMessages.length < 2) {
        const { data: groupRows, error: groupError } = await supabase
          .from("messages")
          .select("*")
          .eq("conversation_id", originalMessage.conversation_id)
          .eq("media_group_id", originalMessage.media_group_id)
          .order("media_group_order", { ascending: true, nullsFirst: false })
          .order("created_at", { ascending: true });

        if (groupError) throw groupError;
        if (groupRows?.length) forwardedMessages = groupRows as ChatMessage[];
      }

      forwardedMessages.sort(
        (first, second) =>
          (first.media_group_order ?? Number.MAX_SAFE_INTEGER) -
            (second.media_group_order ?? Number.MAX_SAFE_INTEGER) ||
          new Date(first.created_at).getTime() -
            new Date(second.created_at).getTime(),
      );

      const isForwardableMedia = (message: ChatMessage) => {
        const mimeType = message.attachment_type?.split(";")[0]?.toLowerCase();
        return (
          message.message_type === "image" ||
          message.message_type === "video" ||
          mimeType?.startsWith("image/") === true ||
          mimeType?.startsWith("video/") === true
        );
      };
      const isMediaGroup =
        forwardedMessages.length > 1 &&
        forwardedMessages.every(isForwardableMedia);
      if (forwardedMessages.length > 1 && !isMediaGroup) {
        throw new Error(
          "Only image and video groups can be forwarded together.",
        );
      }

      const copiedPaths: string[] = [];
      let insertedMessages: ChatMessage[] = [];

      try {
        const targetRowsResults = await Promise.allSettled(
          uniqueConversationIds.map(async (targetConversationId) => {
            const mediaGroupId = isMediaGroup ? crypto.randomUUID() : null;
            const imageRows = await Promise.allSettled(
              forwardedMessages.map(async (message, index) => {
                let attachmentPath = message.attachment_path;

                if (attachmentPath) {
                  const sourcePath = attachmentPath;
                  if (!sourcePath) {
                    throw new Error(
                      `The original file for ${message.attachment_name || "an image"} is unavailable.`,
                    );
                  }

                  const safeFileName = (
                    message.attachment_name || "attachment"
                  ).replace(/[^a-zA-Z0-9._-]/g, "_");

                  attachmentPath = `${targetConversationId}/${user.id}/${crypto.randomUUID()}-${safeFileName}`;

                  const { error: copyError } = await supabase.storage
                    .from("chat-attachments")
                    .copy(sourcePath, attachmentPath);

                  if (copyError) throw copyError;
                  copiedPaths.push(attachmentPath);
                }

                return {
                  conversation_id: targetConversationId,
                  sender_id: user.id,
                  content: message.content,
                  message_type: message.message_type ?? "text",
                  sticker_url: message.sticker_url ?? null,
                  forwarded_from_id: message.id,
                  attachment_path: attachmentPath,
                  attachment_name: message.attachment_name,
                  attachment_type: message.attachment_type,
                  attachment_size: message.attachment_size,
                  ...(isMediaGroup
                    ? {
                        media_group_id: mediaGroupId,
                        media_group_order: index,
                      }
                    : {}),
                };
              }),
            );

            const failedCopy = imageRows.find(
              (result) => result.status === "rejected",
            );
            if (failedCopy?.status === "rejected") throw failedCopy.reason;

            return imageRows.map((result) =>
              result.status === "fulfilled" ? result.value : null,
            );
          }),
        );

        const failedTarget = targetRowsResults.find(
          (result) => result.status === "rejected",
        );
        if (failedTarget?.status === "rejected") throw failedTarget.reason;

        const rows = targetRowsResults.flatMap((result) =>
          result.status === "fulfilled"
            ? result.value.filter((row) => row !== null)
            : [],
        );
        const { data: insertedRows, error } = await supabase
          .from("messages")
          .insert(rows)
          .select("*");

        if (error) throw error;

        insertedMessages = (insertedRows ?? []) as ChatMessage[];
      } catch (error) {
        if (copiedPaths.length > 0) {
          const { error: cleanupError } = await supabase.storage
            .from("chat-attachments")
            .remove(copiedPaths);
          if (cleanupError) {
            console.error("Forwarded image cleanup failed:", cleanupError);
          }
        }
        throw error;
      }

      return {
        messages: insertedMessages,
      };
    },

    onSuccess: async ({ messages }) => {
      // The insert response contains the new rows, so update cached message
      // pages and conversation previews directly instead of refetching them.
      // Realtime INSERT handling remains enabled and upserts idempotently.
      const attachmentPaths = [
        ...new Set(
          messages
            .map((message) => message.attachment_path)
            .filter((path): path is string => !!path),
        ),
      ];
      const urls = await getSignedAttachmentUrls(attachmentPaths).catch(
        (error) => {
          console.error("Forwarded attachment URL signing failed:", error);
          return new Map<string, string>();
        },
      );

      const mediaGroupPreviews = new Map<string, ReturnType<typeof buildMediaGroupReplyPreview>>();
      const messagesByMediaGroup = new Map<string, ChatMessage[]>();
      for (const message of messages) {
        if (!message.media_group_id) continue;
        const key = `${message.conversation_id}:${message.media_group_id}`;
        const group = messagesByMediaGroup.get(key) ?? [];
        group.push(message);
        messagesByMediaGroup.set(key, group);
      }
      for (const [key, group] of messagesByMediaGroup) {
        mediaGroupPreviews.set(
          key,
          buildMediaGroupReplyPreview(group, new Set(), urls),
        );
      }

      const enrichedMessages = messages.map((row) => {
        const mediaGroupKey = row.media_group_id
          ? `${row.conversation_id}:${row.media_group_id}`
          : null;
        return {
          ...row,
          direction: "outgoing",
          from_me: true,
          is_own: true,
          sender_profile:
            queryClient.getQueryData<ChatMessage["sender_profile"]>([
              "profile",
              row.sender_id,
            ]) ?? null,
          attachment_url: row.attachment_path
            ? (urls.get(row.attachment_path) ?? null)
            : null,
          reply_to_message: null,
          media_group_reply_preview: mediaGroupKey
            ? (mediaGroupPreviews.get(mediaGroupKey) ?? null)
            : null,
          deleted_for_me: false,
          status: row.read_at ? "read" : row.delivered_at ? "delivered" : "sent",
        } satisfies ChatMessage;
      });

      for (const message of enrichedMessages) {
        upsertCachedMessage(queryClient, message.conversation_id, message);
      }

      const latestByConversation = new Map<string, ChatMessage>();
      for (const message of enrichedMessages) {
        const latest = latestByConversation.get(message.conversation_id);
        if (
          !latest ||
          new Date(message.created_at).getTime() >
            new Date(latest.created_at).getTime()
        ) {
          latestByConversation.set(message.conversation_id, message);
        }
      }
      const senderId = enrichedMessages[0]?.sender_id;
      if (senderId) {
        for (const message of latestByConversation.values()) {
          updateConversationPreview(queryClient, message, senderId);
        }
      }
    },
  });
}
