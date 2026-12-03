"use client";

import { Toast } from "@base-ui/react/toast";
import { AlertCircle, CheckCircle2, Info, TriangleAlert, X } from "lucide-react";
import { toastManager } from "@/src/lib/toast";

function ToastList() {
  const { toasts } = Toast.useToastManager();

  return toasts.map((item) => {
    const Icon =
      item.type === "success"
        ? CheckCircle2
        : item.type === "warning"
          ? TriangleAlert
          : item.type === "info"
            ? Info
            : AlertCircle;

    return (
      <Toast.Root
        key={item.id}
        toast={item}
        className="flex items-start gap-3 rounded-xl border border-border bg-background px-4 py-3 text-foreground shadow-lg data-[type=error]:border-destructive/40 data-[type=success]:border-emerald-600/30 data-[type=warning]:border-amber-500/40"
      >
        <Icon
          size={18}
          aria-hidden="true"
          className={
            item.type === "success"
              ? "mt-0.5 shrink-0 text-emerald-600"
              : item.type === "warning"
                ? "mt-0.5 shrink-0 text-amber-600"
                : item.type === "info"
                  ? "mt-0.5 shrink-0 text-chart-4"
                  : "mt-0.5 shrink-0 text-destructive"
          }
        />
        <Toast.Content className="flex min-w-0 flex-1 items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <Toast.Title className="break-words text-sm font-medium" />
            {item.description && (
              <Toast.Description className="mt-1 break-words text-xs text-muted-foreground" />
            )}
          </div>
          <Toast.Close
            aria-label="Dismiss notification"
            className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <X size={15} />
          </Toast.Close>
        </Toast.Content>
      </Toast.Root>
    );
  });
}

export default function AppToastProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <Toast.Provider toastManager={toastManager} limit={4} timeout={5000}>
      {children}
      <Toast.Portal>
        <Toast.Viewport className="fixed right-4 top-4 z-[200] flex w-[calc(100vw-2rem)] max-w-sm flex-col gap-2 outline-none">
          <ToastList />
        </Toast.Viewport>
      </Toast.Portal>
    </Toast.Provider>
  );
}
