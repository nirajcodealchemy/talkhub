import type { ReactNode } from "react";

export type MessageType =
  | "gif"
  | "text"
  | "file"
  | "image"
  | "video"
  | "audio"
  | "sticker"
  | undefined;

export type MediaGroupReplyPreview = {
  photoCount: number;
  videoCount: number;
  thumbnailType: "image" | "video";
  thumbnailUrl: string | null;
  thumbnailPath?: string | null;
};

export type ChatMessage = {
  direction: string;
  from_me: boolean;
  is_own: boolean;
  id: string;
  content: string;
  sender_id: string;
  created_at: string;
  is_system?: boolean;
  reactions?: string[];
  reply_count?: number;
  conversation_id: string;
  read_at?: string | null;
  deleted_for_me?: boolean;
  message_type: MessageType;
  edited_at?: string | null;
  reply_to_id: string | null;
  deleted_at?: string | null;
  delivered_at?: string | null;
  sticker_url?: string | null;
  attachment_url?: string | null;
  media_group_id?: string | null;
  media_group_order?: number | null;
  media_group_deleted?: boolean;
  attachment_path?: string | null;
  attachment_name?: string | null;
  attachment_type?: string | null;
  attachment_size?: number | null;
  forwarded_from_id?: string | null;
  is_deleted_for_everyone?: boolean;
  reply_to_message?: ChatMessage | null;
  media_group_reply_preview?: MediaGroupReplyPreview | null;
  status?: "sent" | "delivered" | "read";
  sender_profile?: MessageSenderProfile | null;
};

export type ChatConversation = {
  id: string;
  name: string;
  avatar: string;
  created_by?: string | null;
  created_at?: string | null;
  group_creator_name?: string | null;
  online: boolean;
  is_group?: boolean;
  last_message: string;
  unread_count: number;
  messages: ChatMessage[];
  other_user_phone?: string | null;
  other_user_avatar: string;
  last_message_time: string;
  avatar_url?: string | null;
  is_deleted_for_me: boolean;
  other_user_username: string;
  group_member_count?: number;
  last_message_read?: boolean;
  last_message_sender?: string;
  group_members?: GroupMember[];
  other_user_id?: string | null;
  last_message_timestamp?: string;
  last_message_type?: MessageType | "deleted" | "system";
  last_message_media_url?: string | null;
  is_deleted_for_everyone: boolean;
  last_message_delivered?: boolean;
  last_message_id?: string | null;
};

type Info = {
  name: string;
  other_user_id?: string | null;
  other_user_phone?: string | null;
  other_user_avatar: string;
};

export type ConversationModalProps = {
  userId: Info;
  isOpen: boolean;
  onClose: () => void;
};
export type AIAction = "reply" | "summary";

export type HeaderProps = {
  onBack: () => void;
  currentUserId?: string;
  onOpenGroupInfo?: () => void;
  conversation: ChatConversation;
  onAIAction?: (action: AIAction) => void;
};

export type ChatListProps = {
  selectedId: string;
  onSelect: (id: string) => void;
  conversations: ChatConversation[];
};

export type ChatListItemProps = {
  selected: boolean;
  onClick: () => void;
  conversation: ChatConversation;
};

export type MessageImageGalleryProps = {
  isMine: boolean;
  message: ChatMessage;
  groupMessages?: ChatMessage[];
  onRequestDeleteImage?: (imageId: string) => void;
};

export type MessageTextContentProps = {
  isMine: boolean;
  message: ChatMessage;
};

export type ChatAttachmentProps = {
  isMine: boolean;
  message: ChatMessage;
};

export type ChatSideBarProps = {
  selectedId: string;
  currentUserId?: string;
  onSelect: (id: string) => void;
  conversations: ChatConversation[];
  users: ChatUser[];
  areUsersLoading: boolean;
  usersFailed: boolean;
  onStartChat?: (userId: string) => void | Promise<void>;
  typingMembers?: { conversationId: string; names: string[] } | null;
};

export type ChatWindowProps = {
  onBack?: () => void;
  currentUserId: string;
  onAtLatestChange: (isAtLatest: boolean) => void;
  onLoadOlder: () => void;
  isLoadingOlder: boolean;
  isLoadingMessages: boolean;
  hasMoreMessages: boolean;
  replyTo: ChatMessage | null;
  conversation: ChatConversation;
  onAttachment?: (
    file: File,
    replyToId?: string | null,
  ) => void | Promise<void>;
  onForward: (message: ChatMessage, groupMessages?: ChatMessage[]) => void;
  onReply: (message: ChatMessage | null) => void;
  onAttachments?: (
    files: File[],
    caption?: string,
    replyToId?: string | null,
  ) => void | Promise<void>;
  onVideoAttachments?: (
    files: File[],
    caption?: string,
    replyToId?: string | null,
    onProgress?: (uploadedBytes: number, totalBytes: number) => void,
  ) => void | Promise<void>;
  onMixedMediaAttachments?: (
    files: File[],
    caption?: string,
    replyToId?: string | null,
  ) => void | Promise<void>;
  onUploadBatchChange?: (active: boolean) => void;
  onClearComposerReady?: (clear: (() => void) | null) => void;
  onSend: (
    message: string,
    replyToId?: string | null,
    stickerUrl?: string | null,
    messageType?: "text" | "sticker" | "gif",
  ) => void | Promise<void>;
  onTypingMembersChange?: (
    conversationId: string,
    memberNames: string[],
  ) => void;
};

export type MessageSenderProfile = {
  id: string;
  username: string | null;
  full_name: string | null;
  avatar_url: string | null;
};

export type GroupMember = {
  id: string;
  role: string;
  is_banned?: boolean;
  username: string | null;
  full_name: string | null;
  avatar_url: string | null;
};

export type GroupModalProps = {
  isOpen: boolean;
  onClose: () => void;
  currentUserId: string;
  onCreated?: (conversationId: string) => void;
};

export type MessageInputProps = {
  isBanned?: boolean;
  isEditing: boolean;
  currentUserId: string;
  onTyping?: () => void;
  onCancelEdit: () => void;
  onStopTyping?: () => void;
  onCancelReply?: () => void;
  replyTo?: ChatMessage | null;
  conversationId: string | null;
  suggestedReply?: string | null;
  onSuggestionApplied?: () => void;
  editingMessage: ChatMessage | null;
  onEditSubmit: (content: string) => Promise<void>;
  onAttachment?: (
    file: File,
    replyToId?: string | null,
  ) => void | Promise<void>;
  onAttachments?: (
    files: File[],
    caption?: string,
    replyToId?: string | null,
  ) => void | Promise<void>;
  onVideoAttachments?: (
    files: File[],
    caption?: string,
    replyToId?: string | null,
    onProgress?: (uploadedBytes: number, totalBytes: number) => void,
  ) => void | Promise<void>;
  onMixedMediaAttachments?: (
    files: File[],
    caption?: string,
    replyToId?: string | null,
  ) => void | Promise<void>;
  onUploadBatchChange?: (active: boolean) => void;
  onClearComposerReady?: (clear: (() => void) | null) => void;
  onSend: (
    content: string,
    replyToId?: string | null,
    stickerUrl?: string | null,
    messageType?: "text" | "sticker" | "gif",
  ) => void | Promise<void>;
};

export type MessageItemProps = {
  isMine: boolean;
  isGroup?: boolean;
  message: ChatMessage;
  currentUserId: string;
  quickReactions?: string[];
  groupMessages?: ChatMessage[];
  onReply: (message: ChatMessage) => void;
  onForward: (message: ChatMessage, groupMessages?: ChatMessage[]) => void;
  onEditRequest: (message: ChatMessage) => void;
  onVideoFullscreenStart: () => void;
};

export type MessageListProps = {
  conversationId: string;
  isGroup?: boolean;
  groupMembers?: GroupMember[];
  currentUserId: string;
  messages: ChatMessage[];
  isLoadingOlder: boolean;
  onLoadOlder: () => void;
  hasMoreMessages: boolean;
  isLoadingMessages?: boolean;
  isOtherUserTyping?: boolean;
  typingMemberNames?: string[];
  onAtLatestChange?: (isAtLatest: boolean) => void;
  onReply: (message: ChatMessage) => void;
  onForward: (message: ChatMessage, groupMessages?: ChatMessage[]) => void;
  onEditMessage: (message: ChatMessage) => void;
};

export type UserListItemProps = {
  user: ChatUser;
  isOpening?: boolean;
  onClick: () => void;
  unreadCount?: number;
  isCurrentUser: boolean;
  currentUserId?: string;
  lastMessage?: string | null;
  lastMessageAt?: string | null;
  lastMessageReadAt?: string | null;
  isDeletedForMe: boolean | undefined;
  lastMessageSenderId?: string | null;
  lastMessageDeliveredAt?: string | null;
  isDeletedForEveryone: boolean | undefined;
  lastMessageType?: MessageType | "deleted" | "system" | null;
};

export type ChatUser = {
  id: string;
  email?: string | null;
  username: string | null;
  full_name: string | null;
  avatar_url: string | null;
};

export type ForwardRecipient = {
  id: string;
  name: string;
  avatarUrl: string | null;
  kind: "user" | "group";
  userId?: string;
  conversationId?: string;
};

export type AttachmentPreviewListProps = {
  files: File[];
  onRemove: (index: number) => void;
};

export type EmojiPickerPopoverProps = {
  onEmojiSelect: (emoji: string) => void;
};

export type RenderMessage = {
  key: string;
  message: ChatMessage;
  groupMessages?: ChatMessage[];
};

export type ConversationSummary = {
  is_group: boolean;
  title: string | null;
  conversation_id: string;
  created_by?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  avatar_url: string | null;
  last_message_at: string | null;
  last_message_type: string | null;
  last_message_content: string | null;
  last_message_read_at: string | null;
  unread_count: number | string | null;
  last_message_sender_id: string | null;
  last_message_delivered_at: string | null;
  last_message_deleted_for_me: boolean | null;
  last_message_deleted_for_everyone: boolean | null;
  last_message_media_url: string | null;
  last_message_id: string | null;
};

export type ChatScreenProps = {
  currentUserId?: string;
};

export type AICacheData = {
  summary: string;
  suggestions: string[];
};

export type AvatarProps = {
  size: number;
  className?: string;
  src?: string | null;
  name?: string | null;
  fallback?: ReactNode;
};
