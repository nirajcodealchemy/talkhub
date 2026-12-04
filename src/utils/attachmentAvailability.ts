"use client";

import { useSyncExternalStore } from "react";
import type { ChatMessage } from "@/src/types";

const unavailableAttachments = new Set<string>();
const listeners = new Set<() => void>();
let snapshot = new Set<string>();

function emit() {
  snapshot = new Set(unavailableAttachments);
  listeners.forEach((listener) => listener());
}

export function markAttachmentUnavailable(key: string) {
  if (!key || unavailableAttachments.has(key)) return;
  unavailableAttachments.add(key);
  emit();
}

export function clearAttachmentUnavailable(key: string) {
  if (!unavailableAttachments.delete(key)) return;
  emit();
}

export function isAttachmentUnavailable(key: string) {
  return unavailableAttachments.has(key);
}

export function getAttachmentAvailabilityKey(message: ChatMessage) {
  return message.attachment_path || message.id;
}

export function useUnavailableAttachments(keys: string[]) {
  void keys;
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => snapshot,
    () => emptySet,
  );
}

const emptySet = new Set<string>();
