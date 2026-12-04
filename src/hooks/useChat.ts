// "use client";

// import { createClient } from "@/src/lib";
// import { ChatMessage, ChatUser } from "../types";
// import type { ChatConversation } from "../types/chat";
// import { Upload } from "tus-js-client";
// import {
//   useQuery,
//   useMutation,
//   useQueryClient,
//   useInfiniteQuery,
// } from "@tanstack/react-query";
// import { getSignedAttachmentUrls } from "@/src/utils/signedAttachmentUrls";
// // import {
// //   messageDeletionKey,
// //   upsertCachedMessage,
// //   updateConversationPreview,
// // } from "./messageCache";
// import {
//   buildMessageReactionData,
//   ensureMessageReactionCache,
//   messageReactionKey,
//   type MessageReactionRow,
// } from "./useMessageReaction";

// type MessagePageCursor = { created_at: string; id: string };
// type CachedMessageProfile = {
//   id: string;
//   full_name: string | null;
//   username: string | null;
//   avatar_url: string | null;
// };
// type MessageWithNestedState = ChatMessage & {
//   message_reactions?: MessageReactionRow[] | null;
//   message_deletions?: { message_id: string }[] | null;
// };
// export function useCreateDirectConversation() {
//   const supabase = createClient();
//   const queryClient = useQueryClient();

//   return useMutation({
//     mutationKey: ["createDirectConversation"],
//     mutationFn: async (otherUserId: string) => {
//       const { data, error } = await supabase.rpc("create_direct_conversation", {
//         p_other_user_id: otherUserId,
//       });

//       if (error) throw error;
//       return data as string;
//     },

//     onSuccess: () => {
//       queryClient.invalidateQueries({ queryKey: ["conversations"] });
//     },
//   });
// }

// export function useSearchUsers(query: string, enabled = true) {
//   const supabase = createClient();

//   return useInfiniteQuery({
//     queryKey: ["searchUsers", query],
//     enabled,

//     initialPageParam: 0,

//     queryFn: async ({ pageParam }) => {
//       const { data, error } = await supabase.rpc("search_chat_users", {
//         p_query: query.trim(),
//         p_limit: 10,
//         p_offset: pageParam,
//       });

//       if (error) throw error;

//       return (data ?? []) as ChatUser[];
//     },

//     getNextPageParam: (lastPage, allPages) => {
//       if (lastPage.length < 10) return undefined;

//       return allPages.reduce((total, page) => total + page.length, 0);
//     },
//   });
// }

// export function useMessages(conversationId: string, currentUserId?: string) {
//   const supabase = createClient();
//   const queryClient = useQueryClient();
//   const PAGE_SIZE = 15;

//   return useInfiniteQuery({
//     queryKey: ["messages", conversationId],
//     initialPageParam: null as MessagePageCursor | null,

//     queryFn: async ({ pageParam }) => {
//       let userId = currentUserId;

//       if (!userId) {
//         const {
//           data: { user },
//           error: authError,
//         } = await supabase.auth.getUser();

//         if (authError || !user) {
//           throw new Error("You must be logged in.");
//         }

//         userId = user.id;
//       }

//       const messageRequestStartedAt = Date.now();
//       let request = supabase
//         .from("messages")
//         .select(
//           `
//           *,
//           message_reactions!left(message_id, conversation_id, emoji, user_id),
//           message_deletions!left(message_id)
//         `,
//         )
//         .eq("conversation_id", conversationId)
//         .order("created_at", { ascending: false })
//         .order("id", { ascending: false })
//         .limit(PAGE_SIZE);

//       if (pageParam) {
//         request = request.or(
//           `created_at.lt.${pageParam.created_at},and(created_at.eq.${pageParam.created_at},id.lt.${pageParam.id})`,
//         );
//       }

//       const { data, error } = await request;

//       if (error) throw error;

//       const nestedMessages = [
//         ...((data ?? []) as MessageWithNestedState[]),
//       ].reverse();
//       const replyIds = [
//         ...new Set(
//           nestedMessages
//             .map((message) => message.reply_to_id)
//             .filter((id): id is string => Boolean(id)),
//         ),
//       ];
//       let nestedReplies: MessageWithNestedState[] = [];
//       if (replyIds.length) {
//         const { data: replies, error: repliesError } = await supabase
//           .from("messages")
//           .select("*, message_deletions!left(message_id)")
//           .in("id", replyIds);
//         if (repliesError) throw repliesError;
//         nestedReplies = (replies ?? []) as MessageWithNestedState[];
//       }
//       const relatedMessagesById = new Map(
//         [...nestedMessages, ...nestedReplies].map((message) => [
//           message.id,
//           message,
//         ]),
//       );

//       for (const message of nestedMessages) {
//         const reactionKey = messageReactionKey(message.id, userId);
//         const reactionState = queryClient.getQueryState(reactionKey);
//         if (
//           !reactionState ||
//           reactionState.dataUpdatedAt < messageRequestStartedAt
//         ) {
//           queryClient.setQueryData(
//             reactionKey,
//             buildMessageReactionData(message.message_reactions ?? [], userId),
//           );
//         }
//       }

//       for (const message of relatedMessagesById.values()) {
//         const deletionKey = messageDeletionKey(message.id, userId);
//         const deletionState = queryClient.getQueryState(deletionKey);
//         if (
//           !deletionState ||
//           deletionState.dataUpdatedAt < messageRequestStartedAt
//         ) {
//           queryClient.setQueryData(
//             deletionKey,
//             (message.message_deletions ?? []).some(
//               (deletion) => deletion.message_id === message.id,
//             ),
//           );
//         }
//       }

//       const hiddenIds = new Set(
//         [...relatedMessagesById.keys()].filter(
//           (id) =>
//             queryClient.getQueryData(messageDeletionKey(id, userId)) === true,
//         ),
//       );

//       const stripNestedRelations = (message: MessageWithNestedState) => {
//         const cleaned = { ...message };
//         delete cleaned.message_reactions;
//         delete cleaned.message_deletions;
//         return cleaned;
//       };
//       const messages = nestedMessages.map(stripNestedRelations);
//       const repliedMessages = nestedReplies.map(stripNestedRelations);

//       const senderIds = [
//         ...new Set([
//           ...messages.map((message) => message.sender_id),
//           ...repliedMessages.map((message) => message.sender_id),
//         ]),
//       ];
//       const cachedDirectoryProfiles = queryClient.getQueryData<
//         CachedMessageProfile[]
//       >(["chat-users", userId]);
//       const cachedConversation = queryClient
//         .getQueryData<ChatConversation[]>(["conversations", userId])
//         ?.find((conversation) => conversation.id === conversationId);
//       const attachmentPaths = [
//         ...new Set(
//           [...messages, ...repliedMessages]
//             .filter(
//               (message) =>
//                 message.attachment_path &&
//                 !message.is_deleted_for_everyone &&
//                 !hiddenIds.has(message.id),
//             )
//             .map((message) => message.attachment_path as string),
//         ),
//       ];

//       const attachmentUrls = await getSignedAttachmentUrls(
//         attachmentPaths,
//       ).catch((error) => {
//         console.error("Message attachment URL signing failed:", error);
//         return new Map<string, string>();
//       });
//       const replySenderMap = new Map<string, CachedMessageProfile>();
//       for (const id of senderIds) {
//         const cachedProfile = queryClient.getQueryData<CachedMessageProfile>([
//           "profile",
//           id,
//         ]);
//         const directoryProfile = cachedDirectoryProfiles?.find(
//           (profile) => profile.id === id,
//         );
//         const groupMember = cachedConversation?.group_members?.find(
//           (member) => member.id === id,
//         );
//         const conversationProfile = groupMember
//           ? {
//               id,
//               full_name: groupMember.full_name,
//               username: groupMember.username,
//               avatar_url: groupMember.avatar_url,
//             }
//           : cachedConversation && cachedConversation.other_user_id === id
//             ? {
//                 id,
//                 full_name: cachedConversation.name,
//                 username: cachedConversation.other_user_username,
//                 avatar_url: cachedConversation.other_user_avatar,
//               }
//             : null;
//         const profile =
//           cachedProfile ?? directoryProfile ?? conversationProfile;
//         if (profile) replySenderMap.set(id, profile);
//       }

//       const replyMessagesWithUrls = repliedMessages.map((message) => {
//         const deletedForMe = hiddenIds.has(message.id);
//         return {
//           ...message,
//           deleted_for_me: deletedForMe,
//           attachment_url:
//             message.attachment_path &&
//             !message.is_deleted_for_everyone &&
//             !deletedForMe
//               ? (attachmentUrls.get(message.attachment_path) ?? null)
//               : null,
//           sender_profile: replySenderMap.get(message.sender_id) ?? null,
//         };
//       });

//       const replyMessageMap = new Map(
//         replyMessagesWithUrls.map((message) => [message.id, message]),
//       );

//       return messages.map((message) => {
//         const deletedForMe = hiddenIds.has(message.id);

//         if (
//           !message.attachment_path ||
//           message.is_deleted_for_everyone ||
//           deletedForMe
//         ) {
//           return {
//             ...message,
//             sender_profile: replySenderMap.get(message.sender_id) ?? null,
//             deleted_for_me: deletedForMe,
//             attachment_url: null,
//             reply_to_message: message.reply_to_id
//               ? (replyMessageMap.get(message.reply_to_id) ?? null)
//               : null,
//           };
//         }

//         return {
//           ...message,
//           sender_profile: replySenderMap.get(message.sender_id) ?? null,
//           deleted_for_me: deletedForMe,
//           attachment_url: attachmentUrls.get(message.attachment_path) ?? null,
//           reply_to_message: message.reply_to_id
//             ? (replyMessageMap.get(message.reply_to_id) ?? null)
//             : null,
//         };
//       });
//     },

//     getNextPageParam: (lastPage) => {
//       if (lastPage.length < PAGE_SIZE) return undefined;

//       const firstMessage = lastPage[0];
//       return firstMessage
//         ? { created_at: firstMessage.created_at, id: firstMessage.id }
//         : undefined;
//     },

//     enabled: !!conversationId,
//     staleTime: 60_000,
//     gcTime: 15 * 60 * 1000,
//     refetchOnMount: true,
//     refetchOnWindowFocus: false,
//   });
// }

// function generateTempId() {
//   return `temp-${Date.now()}-${Math.random().toString(36).slice(2)}`;
// }

// async function cacheSentMessages(
//   queryClient: ReturnType<typeof useQueryClient>,
//   conversationId: string,
//   currentUserId: string,
//   rows: Record<string, unknown>[],
// ) {
//   const paths = rows
//     .map((row) => row.attachment_path)
//     .filter((path): path is string => typeof path === "string" && !!path);
//   const attachmentUrls = await getSignedAttachmentUrls(paths).catch((error) => {
//     console.error("Sent attachment URL signing failed:", error);
//     return new Map<string, string>();
//   });
//   const cachedMessages = queryClient.getQueryData<{
//     pages: ChatMessage[][];
//   }>(["messages", conversationId]);

//   for (const row of rows) {
//     const id = typeof row.id === "string" ? row.id : "";
//     if (!id) continue;
//     ensureMessageReactionCache(queryClient, id, currentUserId);
//     const cached = cachedMessages?.pages
//       .flat()
//       .find((message) => message.id === id);
//     const message = {
//       ...row,
//       id,
//       conversation_id: conversationId,
//       sender_id: currentUserId,
//       content: typeof row.content === "string" ? row.content : "",
//       attachment_url:
//         typeof row.attachment_path === "string"
//           ? (attachmentUrls.get(row.attachment_path) ??
//             cached?.attachment_url ??
//             null)
//           : null,
//       sender_profile: cached?.sender_profile ?? null,
//       reply_to_message: cached?.reply_to_message ?? null,
//       status: row.read_at ? "read" : row.delivered_at ? "delivered" : "sent",
//     } as ChatMessage;

//     upsertCachedMessage(queryClient, conversationId, message);
//     updateConversationPreview(queryClient, message, currentUserId);
//   }
// }

// export function useSendMessage(currentUserId: string) {
//   const supabase = createClient();
//   const queryClient = useQueryClient();

//   return useMutation({
//     mutationKey: ["sendMessage"],

//     mutationFn: async (message: {
//       conversationId: string;
//       content: string;
//       messageType?: "text" | "image" | "file" | "sticker" | "gif";
//       replyToId?: string | null;
//       stickerUrl?: string | null;
//     }) => {
//       const {
//         data: { session },
//         error: authError,
//       } = await supabase.auth.getSession();

//       if (authError || !session || session.user.id !== currentUserId) {
//         throw new Error("You must be logged in to send messages.");
//       }

//       const { data, error } = await supabase
//         .from("messages")
//         .insert({
//           conversation_id: message.conversationId,
//           sender_id: currentUserId,
//           content: message.content,
//           message_type: message.messageType || "text",
//           reply_to_id: message.replyToId ?? null,
//           sticker_url: message.stickerUrl ?? null,
//         })
//         .select()
//         .single();

//       if (error) throw error;

//       return data;
//     },

//     onMutate: async (variables) => {
//       const queryKey = ["messages", variables.conversationId];

//       await queryClient.cancelQueries({ queryKey });

//       const cachedMessages = queryClient.getQueryData<{
//         pages: ChatMessage[][];
//         pageParams: unknown[];
//       }>(queryKey);
//       const replyToMessage = variables.replyToId
//         ? (cachedMessages?.pages
//             .flat()
//             .find((message) => message.id === variables.replyToId) ?? null)
//         : null;

//       const tempId = generateTempId();

//       const optimisticMessage = {
//         id: tempId,
//         read_at: null,
//         reactions: [],
//         reply_count: 0,
//         status: "sending",
//         delivered_at: null,
//         attachment_url: null,
//         attachment_path: null,
//         attachment_name: null,
//         sticker_url: variables.stickerUrl ?? null,
//         sender_id: currentUserId,
//         content: variables.content,
//         created_at: new Date().toISOString(),
//         reply_to_id: variables.replyToId ?? null,
//         conversation_id: variables.conversationId,
//         message_type: variables.messageType || "text",
//         reply_to_message: replyToMessage,
//       };

//       // eslint-disable-next-line @typescript-eslint/no-explicit-any
//       queryClient.setQueryData(queryKey, (old: any) => {
//         // Initialize the infinite-query cache if it doesn't exist.
//         if (!old?.pages?.length) {
//           return {
//             pages: [[optimisticMessage]],
//             pageParams: [null],
//           };
//         }

//         return {
//           ...old,
//           pages: [
//             // eslint-disable-next-line @typescript-eslint/no-explicit-any
//             ...old.pages.map((page: any[], index: number) =>
//               index === 0 ? [...page, optimisticMessage] : page,
//             ),
//           ],
//         };
//       });

//       return { tempId, queryKey, replyToMessage };
//     },

//     onSuccess: (data, variables, context) => {
//       if (!context) return;

//       // eslint-disable-next-line @typescript-eslint/no-explicit-any
//       queryClient.setQueryData(context.queryKey, (old: any) => {
//         if (!old?.pages?.length) {
//           return {
//             pages: [
//               [
//                 {
//                   ...data,
//                   attachment_url: null,
//                   reply_to_message: context.replyToMessage,
//                 },
//               ],
//             ],
//             pageParams: [null],
//           };
//         }

//         let replaced = false;
//         // eslint-disable-next-line @typescript-eslint/no-explicit-any
//         const pages = old.pages.map((page: any[]) =>
//           page.map((message) => {
//             if (message.id === context.tempId) {
//               replaced = true;
//               return {
//                 ...message,
//                 ...data,
//                 attachment_url: message.attachment_url ?? null,
//                 reply_to_message:
//                   message.reply_to_message ?? context.replyToMessage,
//               };
//             }

//             return message;
//           }),
//         );

//         // Avoid duplicates if Realtime already inserted the server message.
//         // eslint-disable-next-line @typescript-eslint/no-explicit-any
//         const alreadyExists = pages.some((page: any[]) =>
//           page.some((message) => message.id === data.id),
//         );

//         if (!replaced && !alreadyExists) {
//           pages[0] = [
//             ...pages[0],
//             {
//               ...data,
//               attachment_url: null,
//               reply_to_message: context.replyToMessage,
//             },
//           ];
//         }

//         return { ...old, pages };
//       });

//       updateConversationPreview(
//         queryClient,
//         { ...data, conversation_id: variables.conversationId } as ChatMessage,
//         currentUserId,
//       );
//     },

//     onError: (error, variables, context) => {
//       console.error("Message sending failed:", error);
//       console.error("Error details:", JSON.stringify(error, null, 2));

//       if (!context) return;
//       // eslint-disable-next-line @typescript-eslint/no-explicit-any
//       queryClient.setQueryData(context.queryKey, (old: any) => {
//         if (!old?.pages?.length) return old;

//         return {
//           ...old,
//           // eslint-disable-next-line @typescript-eslint/no-explicit-any
//           pages: old.pages.map((page: any[]) =>
//             page.filter((message) => message.id !== context.tempId),
//           ),
//         };
//       });
//     },
//   });
// }

// export function useSendAttachment() {
//   const supabase = createClient();
//   const queryClient = useQueryClient();

//   return useMutation({
//     mutationKey: ["sendAttachment"],

//     mutationFn: async ({
//       conversationId,
//       file,
//       caption = "",
//       replyToId = null,
//       onProgress,
//     }: {
//       conversationId: string;
//       file: File;
//       caption?: string;
//       replyToId?: string | null;
//       onProgress?: (uploadedBytes: number, totalBytes: number) => void;
//     }) => {
//       const {
//         data: { session },
//         error: userError,
//       } = await supabase.auth.getSession();

//       if (userError || !session) {
//         throw new Error("You must be logged in to send attachments.");
//       }
//       const user = session.user;

//       const safeFileName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");

//       const randomId = Array.from(
//         crypto.getRandomValues(new Uint8Array(16)),
//         (byte) => byte.toString(16).padStart(2, "0"),
//       ).join("");

//       const filePath = `${conversationId}/${user.id}/${randomId}-${safeFileName}`;

//       const isImage = file.type.startsWith("image/");
//       const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
//       const isVideo =
//         file.type.startsWith("video/") ||
//         ["mp4", "m4v", "mov", "webm", "ogv"].includes(extension);
//       const isAudio =
//         file.type.startsWith("audio/") ||
//         ["mp3", "m4a", "aac", "wav", "ogg", "oga", "flac"].includes(extension);
//       const messageType = isImage
//         ? "image"
//         : isVideo
//           ? "video"
//           : isAudio
//             ? "audio"
//             : "file";

//       if (isVideo || isAudio) {
//         const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
//         if (!supabaseUrl) throw new Error("Supabase is not configured.");

//         await new Promise<void>((resolve, reject) => {
//           const upload = new Upload(file, {
//             endpoint: `${supabaseUrl}/storage/v1/upload/resumable`,
//             headers: {
//               authorization: `Bearer ${session.access_token}`,
//               apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
//             },
//             metadata: {
//               bucketName: "chat-attachments",
//               objectName: filePath,
//               contentType: file.type || "application/octet-stream",
//               cacheControl: "3600",
//             },
//             chunkSize: 6 * 1024 * 1024,
//             retryDelays: [0, 1000, 3000, 5000],
//             onProgress: (uploadedBytes, totalBytes) =>
//               onProgress?.(uploadedBytes, totalBytes),
//             onError: reject,
//             onSuccess: () => resolve(),
//           });
//           upload.start();
//         });
//       } else {
//         const { error: uploadError } = await supabase.storage
//           .from("chat-attachments")
//           .upload(filePath, file, {
//             cacheControl: "3600",
//             upsert: false,
//             contentType: file.type || "application/octet-stream",
//           });
//         if (uploadError) throw uploadError;
//       }

//       const { data, error: insertError } = await supabase
//         .from("messages")
//         .insert({
//           conversation_id: conversationId,
//           sender_id: user.id,
//           content: isImage ? caption.trim() : file.name,
//           message_type: messageType,
//           reply_to_id: replyToId,
//           attachment_path: filePath,
//           attachment_name: file.name,
//           attachment_type: file.type,
//           attachment_size: file.size,
//         })
//         .select()
//         .single();

//       if (insertError) {
//         await supabase.storage.from("chat-attachments").remove([filePath]);

//         throw insertError;
//       }

//       return data;
//     },
//     onSuccess: async (data, variables) => {
//       await cacheSentMessages(
//         queryClient,
//         variables.conversationId,
//         data.sender_id,
//         [data as Record<string, unknown>],
//       );
//     },
//   });
// }

// function generateGroupId(): string {
//   return crypto.randomUUID();
// }

// type GroupMediaType = "image" | "video" | "mixed";

// function inferGroupedMediaType(file: File): "image" | "video" {
//   const mimeType = file.type.toLowerCase();
//   if (mimeType.startsWith("image/")) return "image";
//   if (mimeType.startsWith("video/")) return "video";
//   const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
//   if (["mp4", "m4v", "mov", "webm", "ogv"].includes(extension)) return "video";
//   if (
//     ["jpg", "jpeg", "png", "gif", "webp", "heic", "heif", "avif"].includes(
//       extension,
//     )
//   )
//     return "image";
//   throw new Error(`Unsupported media type for ${file.name}.`);
// }

// export function useSendImageGroup(mediaType: GroupMediaType = "image") {
//   const supabase = createClient();
//   const queryClient = useQueryClient();

//   return useMutation({
//     mutationKey: ["sendMediaGroup", mediaType],

//     mutationFn: async ({
//       conversationId,
//       files,
//       caption = "",
//       replyToId = null,
//       onProgress,
//     }: {
//       conversationId: string;
//       files: File[];
//       caption?: string;
//       replyToId?: string | null;
//       onProgress?: (uploadedBytes: number, totalBytes: number) => void;
//     }) => {
//       const {
//         data: { session },
//         error: authError,
//       } = await supabase.auth.getSession();

//       if (authError || !session) {
//         throw new Error(
//           `You must be logged in to send ${mediaType === "image" ? "images" : "media"}.`,
//         );
//       }
//       const user = session.user;

//       if (files.length === 0) {
//         throw new Error(
//           `Select at least one ${mediaType === "image" ? "image" : "media file"}.`,
//         );
//       }

//       const mediaGroupId = generateGroupId();

//       const uploadedPaths: string[] = [];
//       const fileProgress = files.map(() => 0);
//       const totalSize =
//         mediaType === "mixed"
//           ? files.reduce(
//               (total, file) =>
//                 total +
//                 (inferGroupedMediaType(file) === "video" ? file.size : 0),
//               0,
//             )
//           : files.reduce((total, file) => total + file.size, 0);

//       const hasVideoUploads =
//         mediaType === "video" ||
//         (mediaType === "mixed" &&
//           files.some((file) => inferGroupedMediaType(file) === "video"));
//       if (hasVideoUploads && !session.access_token) {
//         throw new Error("Your session has expired. Please sign in again.");
//       }

//       try {
//         const uploadResults = await Promise.allSettled(
//           files.map(async (file, index) => {
//             const fileMediaType =
//               mediaType === "mixed" ? inferGroupedMediaType(file) : mediaType;
//             const safeFileName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");

//             const randomId = Array.from(
//               crypto.getRandomValues(new Uint8Array(16)),
//               (byte) => byte.toString(16).padStart(2, "0"),
//             ).join("");

//             const filePath = `${conversationId}/${user.id}/${randomId}-${safeFileName}`;

//             if (fileMediaType === "video") {
//               const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
//               if (!supabaseUrl || !session)
//                 throw new Error("Supabase is not configured.");
//               await new Promise<void>((resolve, reject) => {
//                 const upload = new Upload(file, {
//                   endpoint: `${supabaseUrl}/storage/v1/upload/resumable`,
//                   headers: {
//                     authorization: `Bearer ${session.access_token}`,
//                     apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
//                   },
//                   metadata: {
//                     bucketName: "chat-attachments",
//                     objectName: filePath,
//                     contentType: file.type || "application/octet-stream",
//                     cacheControl: "3600",
//                   },
//                   chunkSize: 6 * 1024 * 1024,
//                   retryDelays: [0, 1000, 3000, 5000],
//                   onProgress: (uploadedBytes) => {
//                     fileProgress[index] = uploadedBytes;
//                     onProgress?.(
//                       fileProgress.reduce((sum, value) => sum + value, 0),
//                       totalSize,
//                     );
//                   },
//                   onError: reject,
//                   onSuccess: () => resolve(),
//                 });
//                 upload.start();
//               });
//             } else {
//               const { error: uploadError } = await supabase.storage
//                 .from("chat-attachments")
//                 .upload(filePath, file, {
//                   cacheControl: "3600",
//                   upsert: false,
//                   contentType: file.type || "application/octet-stream",
//                 });
//               if (uploadError) throw uploadError;
//             }

//             uploadedPaths.push(filePath);

//             return {
//               conversation_id: conversationId,
//               sender_id: user.id,
//               content: index === 0 ? caption.trim() : "",
//               message_type: fileMediaType,
//               reply_to_id: index === 0 ? replyToId : null,
//               attachment_path: filePath,
//               attachment_name: file.name,
//               attachment_type: file.type,
//               attachment_size: file.size,
//               media_group_id: mediaGroupId,
//               media_group_order: index,
//             };
//           }),
//         );

//         const failedUpload = uploadResults.find(
//           (result): result is PromiseRejectedResult =>
//             result.status === "rejected",
//         );
//         if (failedUpload) throw failedUpload.reason;
//         const rows = uploadResults.flatMap((result) =>
//           result.status === "fulfilled" ? [result.value] : [],
//         );

//         const { data, error } = await supabase
//           .from("messages")
//           .insert(rows)
//           .select();

//         if (error) throw error;

//         return data;
//       } catch (error) {
//         if (uploadedPaths.length > 0) {
//           await supabase.storage.from("chat-attachments").remove(uploadedPaths);
//         }

//         throw error;
//       }
//     },

//     onSuccess: async (data, variables) => {
//       await cacheSentMessages(
//         queryClient,
//         variables.conversationId,
//         data[0]?.sender_id ?? "",
//         (data ?? []) as Record<string, unknown>[],
//       );
//     },
//   });
// }

// export function useCreateGroupConversation(currentUserId?: string) {
//   const supabase = createClient();
//   const queryClient = useQueryClient();

//   return useMutation({
//     mutationFn: async ({
//       title,
//       memberIds,
//     }: {
//       title: string;
//       memberIds: string[];
//     }) => {
//       const { data, error } = await supabase.rpc("create_group_conversation", {
//         p_title: title,
//         p_member_ids: memberIds,
//       });

//       if (error) throw error;

//       return data as string;
//     },

//     onSuccess: async () => {
//       await queryClient.invalidateQueries({
//         queryKey: currentUserId
//           ? ["conversations", currentUserId]
//           : ["conversations"],
//         exact: !!currentUserId,
//       });
//     },
//   });
// }

// export function useUpdateGroupName(currentUserId?: string) {
//   const supabase = createClient();
//   const queryClient = useQueryClient();

//   return useMutation({
//     mutationKey: ["update-group-name", currentUserId],
//     mutationFn: async ({
//       conversationId,
//       name,
//     }: {
//       conversationId: string;
//       name: string;
//     }) => {
//       const { data, error } = await supabase.rpc("update_group_name", {
//         p_conversation_id: conversationId,
//         p_title: name,
//       });

//       if (error) throw error;
//       return data as string;
//     },
//     onSuccess: async (name, { conversationId }) => {
//       queryClient.setQueriesData<ChatConversation[]>(
//         { queryKey: ["conversations"] },
//         (conversations) =>
//           conversations?.map((conversation) =>
//             conversation.id === conversationId
//               ? { ...conversation, name }
//               : conversation,
//           ),
//       );

//       await queryClient.invalidateQueries({
//         queryKey: ["messages", conversationId],
//         exact: true,
//       });
//     },
//   });
// }

// export function useLeaveGroupConversation() {
//   const supabase = createClient();
//   const queryClient = useQueryClient();

//   return useMutation({
//     mutationFn: async (conversationId: string) => {
//       const { data, error } = await supabase.rpc("leave_group_conversation", {
//         p_conversation_id: conversationId,
//       });

//       if (error) throw error;
//       return data;
//     },

//     onSuccess: async () => {
//       await queryClient.invalidateQueries({
//         queryKey: ["conversations"],
//       });
//     },
//   });
// }

// export function useDeleteGroupConversation() {
//   const supabase = createClient();
//   const queryClient = useQueryClient();

//   return useMutation({
//     mutationFn: async (conversationId: string) => {
//       const { data, error } = await supabase.rpc("delete_group_conversation", {
//         p_conversation_id: conversationId,
//       });

//       if (error) throw error;
//       return data;
//     },

//     onSuccess: async () => {
//       await queryClient.invalidateQueries({
//         queryKey: ["conversations"],
//       });
//     },
//   });
// }

// export function useAddGroupMembers() {
//   const supabase = createClient();
//   const queryClient = useQueryClient();

//   return useMutation({
//     mutationFn: async ({
//       conversationId,
//       memberIds,
//     }: {
//       conversationId: string;
//       memberIds: string[];
//     }) => {
//       const { data, error } = await supabase.rpc("add_group_members", {
//         p_conversation_id: conversationId,
//         p_member_ids: memberIds,
//       });

//       if (error) throw error;

//       return data;
//     },

//     onSuccess: async (_, variables) => {
//       await Promise.all([
//         queryClient.invalidateQueries({
//           queryKey: ["conversation-group-members", variables.conversationId],
//         }),
//       ]);
//     },
//   });
// }

// export function usePromoteGroupMember() {
//   const supabase = createClient();
//   const queryClient = useQueryClient();

//   return useMutation({
//     mutationFn: async ({
//       conversationId,
//       memberId,
//     }: {
//       conversationId: string;
//       memberId: string;
//     }) => {
//       const { data, error } = await supabase.rpc("promote_group_member", {
//         p_conversation_id: conversationId,
//         p_member_id: memberId,
//       });

//       if (error) throw error;
//       return data;
//     },

//     onSuccess: async (_, variables) => {
//       await queryClient.invalidateQueries({
//         queryKey: ["conversation-group-members", variables.conversationId],
//       });
//     },
//   });
// }

// export function useDemoteGroupMember() {
//   const supabase = createClient();
//   const queryClient = useQueryClient();

//   return useMutation({
//     mutationFn: async ({
//       conversationId,
//       memberId,
//     }: {
//       conversationId: string;
//       memberId: string;
//     }) => {
//       const { data, error } = await supabase.rpc("demote_group_member", {
//         p_conversation_id: conversationId,
//         p_member_id: memberId,
//       });

//       if (error) throw error;
//       return data;
//     },

//     onSuccess: async (_, variables) => {
//       await queryClient.invalidateQueries({
//         queryKey: ["conversation-group-members", variables.conversationId],
//       });
//     },
//   });
// }

// export function useBanGroupMember() {
//   const supabase = createClient();
//   const queryClient = useQueryClient();

//   return useMutation({
//     mutationFn: async ({
//       conversationId,
//       memberId,
//     }: {
//       conversationId: string;
//       memberId: string;
//     }) => {
//       const { data, error } = await supabase.rpc("ban_group_member", {
//         p_conversation_id: conversationId,
//         p_member_id: memberId,
//       });

//       if (error) throw error;
//       return data;
//     },

//     onSuccess: async (_, variables) => {
//       await Promise.all([
//         queryClient.invalidateQueries({
//           queryKey: ["conversation-group-members", variables.conversationId],
//         }),
//         queryClient.invalidateQueries({
//           queryKey: ["bannedGroupMembers", variables.conversationId],
//         }),
//       ]);
//     },
//   });
// }

// export function useUnbanGroupMember() {
//   const supabase = createClient();
//   const queryClient = useQueryClient();

//   return useMutation({
//     mutationFn: async ({
//       conversationId,
//       memberId,
//     }: {
//       conversationId: string;
//       memberId: string;
//     }) => {
//       const { data, error } = await supabase.rpc("unban_group_member", {
//         p_conversation_id: conversationId,
//         p_member_id: memberId,
//       });

//       if (error) throw error;
//       return data;
//     },

//     onSuccess: async (_, variables) => {
//       await Promise.all([
//         queryClient.invalidateQueries({
//           queryKey: ["conversation-group-members", variables.conversationId],
//         }),
//         queryClient.invalidateQueries({
//           queryKey: ["bannedGroupMembers", variables.conversationId],
//         }),
//       ]);
//     },
//   });
// }

// export function useBannedGroupMembers(conversationId: string, enabled = true) {
//   const supabase = createClient();

//   return useQuery({
//     queryKey: ["bannedGroupMembers", conversationId],

//     queryFn: async () => {
//       const { data: bannedRows, error: bannedError } = await supabase
//         .from("conversation_members")
//         .select("user_id")
//         .eq("conversation_id", conversationId)
//         .eq("is_banned", true);

//       if (bannedError) throw bannedError;

//       const bannedIds = (bannedRows ?? []).map((row) => row.user_id);

//       if (bannedIds.length === 0) return [];

//       const { data: profiles, error: profilesError } = await supabase
//         .from("profiles")
//         .select("id, username, full_name, avatar_url")
//         .in("id", bannedIds);

//       if (profilesError) throw profilesError;

//       return profiles ?? [];
//     },

//     enabled: enabled && !!conversationId,
//     staleTime: 30_000,
//   });
// }

// export function useConversationGroupMembers(
//   conversationId: string,
//   currentUserId: string,
//   enabled = true,
// ) {
//   const supabase = createClient();

//   return useQuery({
//     queryKey: ["conversation-group-members", conversationId, currentUserId],
//     enabled: enabled && !!conversationId && !!currentUserId,
//     staleTime: 30_000,
//     queryFn: async () => {
//       const { data: members, error: membersError } = await supabase
//         .from("conversation_members")
//         .select("user_id, role, is_banned")
//         .eq("conversation_id", conversationId);

//       if (membersError) throw membersError;

//       const memberRows = members ?? [];
//       const memberIds = [
//         ...new Set(memberRows.map((member) => member.user_id)),
//       ];
//       const { data: profiles, error: profilesError } = memberIds.length
//         ? await supabase
//             .from("profiles")
//             .select("id, username, full_name, avatar_url")
//             .in("id", memberIds)
//         : { data: [], error: null };

//       if (profilesError) throw profilesError;

//       const profilesById = new Map(
//         (profiles ?? []).map((profile) => [profile.id, profile]),
//       );

//       return memberRows.map((member) => {
//         const profile = profilesById.get(member.user_id);
//         return {
//           id: member.user_id,
//           role: member.role,
//           is_banned: member.is_banned,
//           username: profile?.username ?? null,
//           full_name: profile?.full_name ?? null,
//           avatar_url: profile?.avatar_url ?? null,
//         };
//       });
//     },
//   });
// }

// export function useForwardMessage() {
//   const supabase = createClient();
//   const queryClient = useQueryClient();

//   return useMutation({
//     mutationKey: ["forwardMessage"],

//     mutationFn: async ({
//       targetConversationIds,
//       originalMessage,
//       originalMessages,
//     }: {
//       targetConversationIds: string[];
//       originalMessage: ChatMessage;
//       originalMessages?: ChatMessage[];
//     }) => {
//       const uniqueConversationIds = [...new Set(targetConversationIds)];
//       let forwardedMessages = [
//         ...new Map(
//           (originalMessages?.length ? originalMessages : [originalMessage]).map(
//             (message) => [message.id, message],
//           ),
//         ).values(),
//       ];
//       if (uniqueConversationIds.length === 0) {
//         throw new Error("Select at least one conversation to forward to.");
//       }
//       const {
//         data: { user },
//         error: authError,
//       } = await supabase.auth.getUser();

//       if (authError || !user) {
//         throw new Error("You must be logged in to forward messages.");
//       }

//       if (originalMessage.media_group_id && forwardedMessages.length < 2) {
//         const { data: groupRows, error: groupError } = await supabase
//           .from("messages")
//           .select("*")
//           .eq("conversation_id", originalMessage.conversation_id)
//           .eq("media_group_id", originalMessage.media_group_id)
//           .order("media_group_order", { ascending: true, nullsFirst: false })
//           .order("created_at", { ascending: true });

//         if (groupError) throw groupError;
//         if (groupRows?.length) forwardedMessages = groupRows as ChatMessage[];
//       }

//       forwardedMessages.sort(
//         (first, second) =>
//           (first.media_group_order ?? Number.MAX_SAFE_INTEGER) -
//             (second.media_group_order ?? Number.MAX_SAFE_INTEGER) ||
//           new Date(first.created_at).getTime() -
//             new Date(second.created_at).getTime(),
//       );

//       const isForwardableMedia = (message: ChatMessage) => {
//         const mimeType = message.attachment_type?.split(";")[0]?.toLowerCase();
//         return (
//           message.message_type === "image" ||
//           message.message_type === "video" ||
//           mimeType?.startsWith("image/") === true ||
//           mimeType?.startsWith("video/") === true
//         );
//       };
//       const isMediaGroup =
//         forwardedMessages.length > 1 &&
//         forwardedMessages.every(isForwardableMedia);
//       if (forwardedMessages.length > 1 && !isMediaGroup) {
//         throw new Error(
//           "Only image and video groups can be forwarded together.",
//         );
//       }

//       const copiedPaths: string[] = [];

//       try {
//         const targetRowsResults = await Promise.allSettled(
//           uniqueConversationIds.map(async (targetConversationId) => {
//             const mediaGroupId = isMediaGroup ? crypto.randomUUID() : null;
//             const imageRows = await Promise.allSettled(
//               forwardedMessages.map(async (message, index) => {
//                 let attachmentPath = message.attachment_path;

//                 if (attachmentPath) {
//                   const sourcePath = attachmentPath;
//                   if (!sourcePath) {
//                     throw new Error(
//                       `The original file for ${message.attachment_name || "an image"} is unavailable.`,
//                     );
//                   }

//                   const safeFileName = (
//                     message.attachment_name || "attachment"
//                   ).replace(/[^a-zA-Z0-9._-]/g, "_");
//                   attachmentPath = `${targetConversationId}/${user.id}/${crypto.randomUUID()}-${safeFileName}`;

//                   const { error: copyError } = await supabase.storage
//                     .from("chat-attachments")
//                     .copy(sourcePath, attachmentPath);

//                   if (copyError) throw copyError;
//                   copiedPaths.push(attachmentPath);
//                 }

//                 return {
//                   conversation_id: targetConversationId,
//                   sender_id: user.id,
//                   content: message.content,
//                   message_type: message.message_type ?? "text",
//                   sticker_url: message.sticker_url ?? null,
//                   forwarded_from_id: message.id,
//                   attachment_path: attachmentPath,
//                   attachment_name: message.attachment_name,
//                   attachment_type: message.attachment_type,
//                   attachment_size: message.attachment_size,
//                   ...(isMediaGroup
//                     ? {
//                         media_group_id: mediaGroupId,
//                         media_group_order: index,
//                       }
//                     : {}),
//                 };
//               }),
//             );

//             const failedCopy = imageRows.find(
//               (result) => result.status === "rejected",
//             );
//             if (failedCopy?.status === "rejected") throw failedCopy.reason;

//             return imageRows.map((result) =>
//               result.status === "fulfilled" ? result.value : null,
//             );
//           }),
//         );

//         const failedTarget = targetRowsResults.find(
//           (result) => result.status === "rejected",
//         );
//         if (failedTarget?.status === "rejected") throw failedTarget.reason;

//         const rows = targetRowsResults.flatMap((result) =>
//           result.status === "fulfilled"
//             ? result.value.filter((row) => row !== null)
//             : [],
//         );
//         const { data: insertedRows, error } = await supabase
//           .from("messages")
//           .insert(rows)
//           .select();
//         if (error) throw error;
//         return insertedRows ?? [];
//       } catch (error) {
//         if (copiedPaths.length > 0) {
//           const { error: cleanupError } = await supabase.storage
//             .from("chat-attachments")
//             .remove(copiedPaths);
//           if (cleanupError) {
//             console.error("Forwarded image cleanup failed:", cleanupError);
//           }
//         }
//         throw error;
//       }
//     },

//     onSuccess: async (insertedRows) => {
//       const rowsByConversation = new Map<string, Record<string, unknown>[]>();
//       for (const row of insertedRows as Record<string, unknown>[]) {
//         const conversationId = row.conversation_id;
//         if (typeof conversationId !== "string") continue;
//         const rows = rowsByConversation.get(conversationId) ?? [];
//         rows.push(row);
//         rowsByConversation.set(conversationId, rows);
//       }

//       await Promise.all(
//         [...rowsByConversation].map(([conversationId, rows]) =>
//           cacheSentMessages(
//             queryClient,
//             conversationId,
//             String(rows[0]?.sender_id ?? ""),
//             rows,
//           ),
//         ),
//       );
//     },
//   });
// }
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
import { updateConversationPreview, upsertCachedMessage } from "./messageCache";
import { getSignedAttachmentUrl } from "@/src/utils/signedAttachmentUrls";

export function useCreateDirectConversation() {
  const supabase = createClient();
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: ["createDirectConversation"],
    mutationFn: async (otherUserId: string) => {
      const { data, error } = await supabase.rpc("create_direct_conversation", {
        p_other_user_id: otherUserId,
      });

      if (error) throw error;
      return data as string;
    },

    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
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

      let request = supabase
        .from("messages")
        .select("*")

        .eq("conversation_id", conversationId)
        .order("created_at", { ascending: false })

        .limit(PAGE_SIZE);

      if (pageParam) {
        request = request.lt("created_at", pageParam);
      }

      const { data, error } = await request;

      if (error) throw error;

      const messages = [...(data ?? [])].reverse();

      // Get unique sender IDs from the current message page.
      const senderIds = [
        ...new Set(messages.map((message) => message.sender_id)),
      ];
      const replyIds = [
        ...new Set(
          messages
            .map((message) => message.reply_to_id)
            .filter((id): id is string => Boolean(id)),
        ),
      ];

      const relevantMessageIds = [
        ...new Set([...messages.map((message) => message.id), ...replyIds]),
      ];

      // Fetch only relevant per-user deletions and load independent metadata
      // in parallel instead of serializing several database round trips.
      const [deletionsResult, senderProfilesResult, repliedMessagesResult] =
        await Promise.all([
          relevantMessageIds.length
            ? supabase
                .from("message_deletions")
                .select("message_id")
                .eq("user_id", userId)
                .in("message_id", relevantMessageIds)
            : Promise.resolve({ data: [], error: null }),
          senderIds.length
            ? supabase
                .from("profiles")
                .select("id, full_name, username, avatar_url")
                .in("id", senderIds)
            : Promise.resolve({ data: [], error: null }),
          replyIds.length
            ? supabase.from("messages").select("*").in("id", replyIds)
            : Promise.resolve({ data: [], error: null }),
        ]);

      if (deletionsResult.error) throw deletionsResult.error;
      if (senderProfilesResult.error) throw senderProfilesResult.error;
      if (repliedMessagesResult.error) throw repliedMessagesResult.error;

      const hiddenIds = new Set(
        (deletionsResult.data ?? []).map((deletion) => deletion.message_id),
      );
      const senderMap = new Map(
        (senderProfilesResult.data ?? []).map((profile) => [
          profile.id,
          profile,
        ]),
      );
      const repliedMessages = repliedMessagesResult.data ?? [];

      const replySenderIds = [
        ...new Set((repliedMessages ?? []).map((message) => message.sender_id)),
      ];

      const { data: replySenderProfiles, error: replySenderError } =
        replySenderIds.length
          ? await supabase
              .from("profiles")
              .select("id, full_name, username, avatar_url")
              .in("id", replySenderIds)
          : { data: [], error: null };

      if (replySenderError) throw replySenderError;

      const replySenderMap = new Map(
        (replySenderProfiles ?? []).map((profile) => [profile.id, profile]),
      );

      const replyMessagesWithUrls = await Promise.all(
        (repliedMessages ?? []).map(async (message) => {
          let attachmentUrl: string | null = null;

          if (
            message.attachment_path &&
            !message.is_deleted_for_everyone &&
            !hiddenIds.has(message.id)
          ) {
            const { data: signedData, error: signedError } =
              await supabase.storage
                .from("chat-attachments")
                .createSignedUrl(message.attachment_path, 3600);

            if (signedError) {
              console.error(
                "Replied attachment signed URL error:",
                signedError,
              );
            }

            attachmentUrl = signedData?.signedUrl ?? null;
          }

          return {
            ...message,
            attachment_url: attachmentUrl,
            sender_profile: replySenderMap.get(message.sender_id) ?? null,
          };
        }),
      );

      const replyMessageMap = new Map(
        replyMessagesWithUrls.map((message) => [message.id, message]),
      );

      return Promise.all(
        messages.map(async (message) => {
          const deletedForMe = hiddenIds.has(message.id);

          if (
            !message.attachment_path ||
            message.is_deleted_for_everyone ||
            deletedForMe
          ) {
            return {
              ...message,
              sender_profile: senderMap.get(message.sender_id) ?? null,
              deleted_for_me: deletedForMe,
              attachment_url: null,
              reply_to_message: message.reply_to_id
                ? (replyMessageMap.get(message.reply_to_id) ?? null)
                : null,
            };
          }

          const { data: signedData, error: signedError } =
            await supabase.storage
              .from("chat-attachments")
              .createSignedUrl(message.attachment_path, 3600);

          if (signedError) {
            console.error("Signed URL error:", signedError);
          }

          return {
            ...message,
            sender_profile: senderMap.get(message.sender_id) ?? null,
            deleted_for_me: deletedForMe,
            attachment_url: signedData?.signedUrl ?? null,
            reply_to_message: message.reply_to_id
              ? (replyMessageMap.get(message.reply_to_id) ?? null)
              : null,
          };
        }),
      );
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
        ? (cachedMessages?.pages?.flat().find((item) => item.id === variables.replyToId) ?? null)
        : null;

      const cachedProfile = queryClient.getQueryData<ChatMessage["sender_profile"]>([
        "profile",
        message.sender_id,
      ]);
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
        status: message.read_at ? "read" : message.delivered_at ? "delivered" : "sent",
      };

      upsertCachedMessage(queryClient, variables.conversationId, enrichedMessage);
      updateConversationPreview(queryClient, enrichedMessage, message.sender_id);
    },
  });
}

function generateGroupId(): string {
  return crypto.randomUUID();
}

type GroupMediaType = "image" | "video" | "mixed";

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
      onProgress?: (uploadedBytes: number, totalBytes: number) => void;
    }) => {
      const {
        data: { user },
        error: authError,
      } = await supabase.auth.getUser();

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
      const totalSize =
        mediaType === "mixed"
          ? files.reduce(
              (total, file) =>
                total +
                (inferGroupedMediaType(file) === "video" ? file.size : 0),
              0,
            )
          : files.reduce((total, file) => total + file.size, 0);

      const hasVideoUploads =
        mediaType === "video" ||
        (mediaType === "mixed" &&
          files.some((file) => inferGroupedMediaType(file) === "video"));
      const {
        data: { session },
        error: sessionError,
      } = hasVideoUploads
        ? await supabase.auth.getSession()
        : { data: { session: null }, error: null };
      if (hasVideoUploads && (sessionError || !session)) {
        throw (
          sessionError ??
          new Error("Your session has expired. Please sign in again.")
        );
      }

      try {
        const uploadResults = await Promise.allSettled(
          files.map(async (file, index) => {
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
                    onProgress?.(
                      fileProgress.reduce((sum, value) => sum + value, 0),
                      totalSize,
                    );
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

            uploadedPaths.push(filePath);

            return {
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
            };
          }),
        );

        const failedUpload = uploadResults.find(
          (result): result is PromiseRejectedResult =>
            result.status === "rejected",
        );
        if (failedUpload) throw failedUpload.reason;
        const rows = uploadResults.flatMap((result) =>
          result.status === "fulfilled" ? [result.value] : [],
        );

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

    onSuccess: (_data, variables) => {
      void queryClient.invalidateQueries({
        queryKey: ["messages", variables.conversationId],
        exact: true,
      });

      void queryClient.invalidateQueries({
        queryKey: ["conversations"],
      });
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
      const {
        data: { user },
        error: authError,
      } = await supabase.auth.getUser();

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
        const { error } = await supabase.from("messages").insert(rows);

        if (error) throw error;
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

      return uniqueConversationIds;
    },

    onSuccess: (targetConversationIds) => {
      const targetIds = new Set(targetConversationIds);
      void queryClient.invalidateQueries({
        predicate: (query) =>
          query.queryKey[0] === "messages" &&
          typeof query.queryKey[1] === "string" &&
          targetIds.has(query.queryKey[1]),
      });

      void queryClient.invalidateQueries({
        queryKey: ["conversations"],
      });
    },
  });
}
