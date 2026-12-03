"use client";

import { Toast } from "@base-ui/react/toast";

export const toastManager = Toast.createToastManager();

type ToastType = "success" | "error" | "warning" | "info";

function notify(message: string, type: ToastType) {
  return toastManager.add({
    title: message,
    type,
    priority: type === "error" ? "high" : "low",
  });
}

export const toast = {
  success: (message: string) => notify(message, "success"),
  error: (message: string) => notify(message, "error"),
  warning: (message: string) => notify(message, "warning"),
  info: (message: string) => notify(message, "info"),
};
